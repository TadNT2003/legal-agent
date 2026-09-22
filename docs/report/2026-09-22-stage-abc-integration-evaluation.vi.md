# Báo cáo: Đánh giá tích hợp Stage A→B→C — 200 citation mới

**Thời điểm báo cáo: 22/09/2026, 15:00 UTC.**

> **Bản tiếng Anh:** [2026-09-22-stage-abc-integration-evaluation.md](2026-09-22-stage-abc-integration-evaluation.md). Bản tiếng Anh là bản chính thức — ưu tiên bản đó nếu có sai khác.

Báo cáo này thực hiện khuyến nghị #1 của [`2026-09-19-stage-abc-pipeline-overview.md`](2026-09-19-stage-abc-pipeline-overview.md): một đợt đánh giá tích hợp thật, theo mẫu, cho toàn bộ pipeline — Stage A (tìm+cào) → Stage B (OCR `document-processor`) → Stage C (trích reference bằng LLM) — chạy đầu-cuối trên 200 citation hoàn toàn mới với stack `test-legal-agent`, qua đúng đường `POST /crawl/citation/batch` thật (không phải shortcut replay từ dữ liệu đã lưu). Gồm: chọn mẫu, một lỗi tooling nghiêm trọng tìm thấy và sửa giữa chừng, quá trình chạy 2 ngày với 1 lần dừng có chủ đích, kết quả cuối cùng, và root-cause đầy đủ cho `metadata_only` (cả của đợt này lẫn backlog cũ trước đó).

---

## 1. Tổng quan nhanh

| Giai đoạn | Phạm vi | Kết quả | Phát hiện chính | Kết luận |
| --- | --- | --- | --- | --- |
| Chọn mẫu | Tier 2/3/5/6, `docs/legal-document-catalog.json`, loại trừ 399 document đã có sẵn | 200 citation, phân bổ tỷ lệ theo tier, mẫu ngẫu nhiên có seed cố định | 100% hoàn toàn mới với stack — mỗi citation buộc phải đi qua Stage A tìm thật + Stage B OCR thật, không phải replay | ✅ Xem [`stage-abc-eval-candidates-200.md`](../monitoring/stage-abc-eval-candidates-200.md) |
| Lỗi tooling tìm thấy giữa chừng | Script chia chunk của chính đợt đánh giá này | Tỷ lệ "not found" của 1 batch tăng vọt lên 60%, tập trung ở citation chứa "Đ" | Xác định nguyên nhân gốc: Git-Bash/Windows làm hỏng UTF-8 khi truyền qua command-line argument của `curl` (không phải lỗi server) — xác nhận bằng test có kiểm soát, tái lập được | ✅ Đã sửa (chuyển sang I/O qua file), batch bị ảnh hưởng chạy lại: 40%→83% thành công |
| Chạy toàn bộ, 5 chunk + 1 retry + 1 resume | 200 citation qua `POST /crawl/citation/batch` | **185/200 synced (92.5%)**, 15 not found (7.5%) | 0 lỗi pipeline thật trong suốt cả đợt | ✅ Hoàn tất |
| Gián đoạn | Dừng giữa chunk theo yêu cầu, tiếp tục lại ngày hôm sau | Dừng sạch đúng mốc dự đoán, tiếp tục lại đúng chỗ, không mất/trùng dữ liệu | Cùng cơ chế "dừng client ≠ hủy server" như các đợt đánh giá trước; job BullMQ đang active chỉ dừng được bằng cách dừng cả server | ✅ Không có vấn đề an toàn dữ liệu |
| Root-cause `metadata_only` — 80 của đợt này | 33 `.doc`/`.rtf` (vĩnh viễn, theo thiết kế) + 47 PDF | **100% của 47 đều trace được lý do cụ thể** — toàn bộ đều bị VLM từ chối vì dấu che nội dung, 0 timeout/lỗi hạ tầng | Không phải bug — đây là cơ chế an toàn có chủ đích của `document-processor` (bất kỳ trang nào tự báo `[[SEAL:CONTENT]]` sẽ từ chối cả document) | ✅ Giải thích trọn vẹn |
| Root-cause `metadata_only` — backlog 100 document cũ (câu hỏi mở từ [`2026-09-19-stage-c-backfill-evaluation.md`](2026-09-19-stage-c-backfill-evaluation.md) §3) | Cùng backlog PDF bị kẹt, giờ trace được nhờ tìm ra đường log đúng trong container | **93/100 (93%) cùng lý do dấu che nội dung**; còn lại: 3 lỗi render PDFium, 1 timeout chờ job, 1 lỗi trích xuất, 1 trường hợp biên định dạng | "Gap" gắn cờ từ 3 ngày trước chưa bao giờ thật sự bí ẩn — chỉ là chưa tìm đúng đường log (`/log/stage-a-events.jsonl` trong container, khác với thư mục `log/` mount ra host mà phiên trước kiểm tra) | ✅ Đã khép lại |

---

## 2. Vì sao có đợt đánh giá này

[`2026-09-19-stage-abc-pipeline-overview.md`](2026-09-19-stage-abc-pipeline-overview.md) phát hiện mọi đợt đánh giá tới thời điểm đó nhiều nhất chỉ kiểm chứng 2 luồng cùng lúc (A+B), hoặc 1 luồng riêng lẻ (backfill của Stage C chạy hoàn toàn từ text đã OCR sẵn trong Postgres, chưa từng chạm mạng) — chưa bao giờ là toàn bộ chuỗi đúng như traffic sản xuất sẽ chạy thật: 1 citation hoàn toàn mới, được tìm mới, OCR mới, rồi tự động trích reference ngay trong cùng 1 lần gọi sync. Khuyến nghị hàng đầu của báo cáo đó là chạy đúng như vậy, ở quy mô mẫu thật, để kiểm chứng hành vi tự động chain Stage C sau Stage B trong điều kiện thật.

---

## 3. Chọn mẫu

200 citation được lấy từ tier 2 (Luật/Nghị quyết Quốc hội), 3 (Pháp lệnh), 5 (Nghị định), và 6 (Quyết định của Thủ tướng Chính phủ), loại trừ mọi citation đã có sẵn trong `test-legal-agent-postgres` (399 tại thời điểm đó), phân bổ theo tỷ lệ kích thước pool còn lại của mỗi tier và chọn bằng xáo trộn ngẫu nhiên có seed cố định. Phương pháp đầy đủ, bảng phân bổ, và vị trí file: [`docs/monitoring/stage-abc-eval-candidates-200.md`](../monitoring/stage-abc-eval-candidates-200.md).

---

## 4. Lỗi tooling, không phải bug pipeline: UTF-8 bị hỏng khi truyền qua command-line argument

Giữa chừng đợt chạy, tỷ lệ "not found" của 1 batch tăng vọt từ 10% lên 60%, tập trung gần như tuyệt đối vào citation có chứa "Đ" (tức gần như toàn bộ citation Nghị định/Quyết định TTg). Log server cho thấy chính chuỗi citation và `issuingBody` đã bị hỏng khi tới server — ví dụ `"71/2011/N�-CP"` và `"Ch�nh ph?"` thay vì `"71/2011/NĐ-CP"` và `"Chính phủ"` — xác nhận đây là hỏng dữ liệu thật ở cấp byte (`0xEF 0xBF 0xBD`, ký tự thay thế UTF-8) qua hexdump thô, không phải lỗi hiển thị terminal.

**Điều tra:** các giả thuyết ban đầu (lỗi body-parser, lỗi serialize qua BullMQ/Redis, race condition giữa các request chồng chéo) đều lần lượt bị loại trừ bằng test trực tiếp — 1 request đơn lẻ, không qua queue (`POST /crawl/citation`) vẫn tái hiện y hệt lỗi này, và cấu hình locale/ICU của container đã xác nhận đúng (`LANG=C.UTF-8`, Node v24 full-ICU). Đã thêm log chẩn đoán tạm thời ngay tại điểm nhận request của controller (in hex các trường của DTO ngay sau khi qua body-parser/validation pipeline của Nest, trước khi chạm bất kỳ code nghiệp vụ nào) và rebuild container để test trực tiếp.

**Nguyên nhân gốc, đã xác nhận chắc chắn:** gửi đúng payload đó qua `curl --data-binary @file` (đọc trực tiếp từ file) tới controller với UTF-8 nguyên vẹn từng byte; gửi cùng payload đó qua biến shell được mở rộng vào command-line argument của `curl` (`curl -d "$BODY"`) thì bị hỏng, tái lập 100% mỗi lần. Đây là đặc thù của Git-Bash/MSYS2 trên Windows: ký tự UTF-8 nhiều byte bị làm hỏng khi 1 biến shell được mở rộng vào `argv[]` của 1 tiến trình Windows gốc. **Đây là lỗi trong chính script test của đợt đánh giá này, không phải lỗi server** — đã revert log chẩn đoán (xác nhận 0 diff so với git history) và rebuild container sạch.

**Cách sửa và tác động:** viết lại script chia chunk (`sync-batch-chunk.sh`) để mọi request body/response đều đọc/ghi qua file, không bao giờ qua biến shell truyền dưới dạng argument. 30 citation bị lỗi trong batch bị ảnh hưởng được chạy lại bằng script đã sửa: **25/30 (83%) thành công**, tăng từ 20/30 (40%) ở lần chạy bị hỏng — xác nhận phần lớn citation bị hỏng thực ra vẫn tồn tại và tìm được từ đầu.

---

## 5. Thực thi — 5 chunk, 1 lần retry, 1 lần gián đoạn qua ngày mới

Chạy qua `POST /crawl/citation/batch` (Stage A tìm thật qua cả 3 nguồn, Stage B OCR `document-processor` thật cho bất kỳ full text nào tìm được, tự động chain Stage C khi thành công), chia chunk theo đúng kỷ luật đã thiết lập của dự án:

| Chunk | Citation | Kết quả |
| --- | --- | --- |
| 1 (kiểm tra ổn định) | 20 | 18/20 synced — không bị ảnh hưởng bởi lỗi §4 (citation tier-2 không chứa "Đ") |
| 2 | 50 | 20/50 synced trực tiếp; lỗi §4 được phát hiện ở đây |
| 2 retry (script đã sửa) | 30 (các citation lỗi của chunk 2) | 25/30 synced |
| 3 | 50 | Dừng giữa chunk theo yêu cầu (40/50) |
| — gián đoạn — | — | Dự đoán trước 15 phút chính xác sẽ xử lý được bao nhiêu document nữa (tính cả thời gian document đang xử lý dở); server dừng sạch ngay khi đạt đúng số dự đoán, không cắt ngang document nào. Tiếp tục lại vào ngày lịch tiếp theo. |
| 3 tail (resume) | 9 (phần còn lại chưa chạm của chunk 3) | 9/9 synced |
| 4 | 50 | 48/50 synced |
| 5 | 30 | 25/30 synced |

**Về lần gián đoạn:** dừng giữa chunk cần dừng cứng container, không dùng được BullMQ cancel — 1 job BullMQ đã ở trạng thái `active` không hủy được qua API (chỉ job `waiting` mới hủy được), cùng giới hạn đã ghi nhận ở đợt đánh giá tier-5/tier-6 trước đây. Một dự đoán ngắn hạn (dựa trên tốc độ xử lý quan sát được của chính chunk đó, tính rõ cả thời gian đã đổ vào document đang xử lý dở) được dùng để chọn mốc dừng sạch; điểm dừng thực tế rơi trong vòng 14 phút so với dự đoán 15 phút. Tiếp tục lại ngày hôm sau chỉ cần đối chiếu lại danh sách candidate với Postgres để tìm phần chưa chạm (10 citation: 1 miss thật đã thử + 9 chưa từng thử) — không citation nào bị xử lý trùng hay bỏ sót.

---

## 6. Kết quả cuối cùng

**185/200 synced (92.5%), 15 not found (7.5%).** Phân bổ 15 not-found theo tier: 2 tier-2 (Luật/NQ), 4 tier-3 (Pháp lệnh/UBTVQH), 4 tier-5 (Nghị định), 5 tier-6 (Quyết định TTg — toàn bộ từ 2010–2011, đúng pattern "khoảng trống archive văn bản cũ trên congbao/vanban.chinhphu.vn" đã gắn cờ ở báo cáo tier-5/tier-6 trước đây). **0 lỗi pipeline thật** (crash, exception không xử lý) trong suốt cả đợt 200 citation — mọi kết quả không phải "synced" đều có nguyên nhân cụ thể, đã hiểu rõ.

**Trạng thái corpus, trước → sau:**

| Chỉ số | Trước (399 doc) | Sau (584 doc) | Chênh lệch |
| --- | --- | --- | --- |
| Tổng document | 399 | 584 | +185 |
| `index_scope: 'full'` (qua được Stage B) | 239 | 344 | **+105** |
| `index_scope: 'metadata_only'` | 160 | 240 | +80 (xem §7) |
| Document có node `can_cu` | 239 (100% của `full`) | 344 (100% của `full`) | +105 |
| Dòng `document_reference` | 4.629 | 6.476 | **+1.847** |
| Reference dangling | 2.214 (47.8%) | 3.017 (46.6%) | +803, tỷ lệ % gần như không đổi |

**105 document đã đi trọn vẹn một lượt Stage A→B→C thật** chỉ riêng trong đợt đánh giá này — tăng từ con số 1 document duy nhất (`47/2014/QH13`) từng làm được điều đó trước khi đợt đánh giá này bắt đầu, theo đúng phát hiện chính của báo cáo tổng quan trước. Đây là đợt đánh giá đầu tiên kiểm chứng hành vi tự động chain Stage C sau Stage B ở quy mô có ý nghĩa trong điều kiện thật, không chỉ là 1 lần sửa tay đơn lẻ.

---

## 7. Root-cause `metadata_only` — cả 80 của đợt này lẫn backlog 100 document cũ

**80 document `metadata_only` mới của đợt này:** 33 có file đính kèm `.doc`/`.rtf` (vĩnh viễn ngoài phạm vi PDF-only của `document-processor`, theo thiết kế). 47 còn lại có file đính kèm PDF; **cả 47 đều trace được kết quả log cụ thể, không có ngoại lệ nào**: mọi trường hợp đều hiện `"outcome":"rejected","reason":"Trang N có dấu che nội dung"` (tự báo cáo của VLM về dấu che nội dung) trong event log riêng của `document-processor`. Đây là hành vi an toàn có chủ đích được mô tả trong kiến trúc `document-processor` (bất kỳ trang nào resolve ra `[[SEAL:CONTENT]]` sẽ từ chối cả document) — không phải bug, không phải timeout, không phải lỗi hạ tầng.

**Điều này cũng khép lại một câu hỏi còn bỏ ngỏ trước đó.** [`2026-09-19-stage-c-backfill-evaluation.md`](2026-09-19-stage-c-backfill-evaluation.md) §3 đã gắn cờ 100 document PDF có sẵn từ trước bị kẹt ở `metadata_only` với ghi chú "chưa xác định được nguyên nhân gốc — không tìm thấy pipeline-event log khả dụng trên máy này." Event log đó thực ra vẫn tồn tại — tại `/log/stage-a-events.jsonl` bên trong container, khác đường dẫn với thư mục `log/` mount ra host đã kiểm tra lúc đó, và nó lưu lịch sử từ tận 04/09/2026. Trace lại cả 100 citation đó với file log này:

| Nguyên nhân | Số lượng |
| --- | --- |
| Từ chối vì dấu che nội dung | 93 |
| Lỗi render PDFium (`PdfiumError: Failed to l...`) | 3 |
| Timeout chờ job (trích xuất không xong trong ngân sách thời gian) | 1 |
| Lỗi trích xuất sau 3 vòng retry (1 doc: 3 trang; 1 doc: 29 trang) | 2 |
| Trường hợp biên từ chối định dạng (1 file đính kèm không phải PDF trên document vốn được phân loại PDF) | 1 |

**93% cùng đúng 1 cơ chế từ chối vì dấu che nội dung** như 47 document của chính đợt đánh giá này — backlog đó chưa bao giờ thật sự bí ẩn, chỉ là chưa tìm đúng đường log. 7% còn lại (7 document) chia thành vài loại vấn đề thật nhưng hiếm gặp: vài lỗi render PDFium (cùng lớp bug đã từng sửa 1 lần cho trường hợp truy cập *đồng thời*, theo báo cáo tier-1/tier-2 — 3 trường hợp này có thể là 1 biểu hiện khác, đáng xem lại riêng nếu muốn theo đuổi), 1 timeout thật, và 2 lỗi trích xuất thật sau khi retry hết.

---

## 8. Khuyến nghị

1. **Không cần sửa gì trong pipeline từ đợt đánh giá này.** Cả 2 nhóm `metadata_only` (của đợt này và backlog cũ) đều đã được giải thích trọn vẹn bằng hành vi thiết kế (phạm vi định dạng, an toàn dấu che nội dung) cộng với 1 phần đuôi nhỏ, đã có giới hạn rõ ràng, các vấn đề hạ tầng (7 document trên tổng 180 PDF `metadata_only` đã trace) — không phải gap mang tính hệ thống.
2. **Nếu muốn theo đuổi phần đuôi 7 document ở §7**, 3 lỗi render PDFium là đầu mối đáng chú ý nhất — nên kiểm tra xem đây có phải 1 biểu hiện mới của bug truy cập đồng thời đã biết, hay là 1 lỗi render thật sự khác, trước khi coi đó là các trường hợp đơn lẻ.
3. **Cập nhật quy ước tooling của dự án**: bất kỳ script bash/curl tạm thời nào trong tương lai gửi text có dấu tiếng Việt tới API này từ môi trường Windows/Git-Bash đều phải dùng I/O qua file của `curl` (`--data-binary @file`, `-o file`), không bao giờ dùng biến shell mở rộng vào command-line argument — xem §4. Đáng ghi 1 dòng lưu ý vào `CLAUDE.md` hoặc runbook scrape-pass nếu kiểu script tạm này còn lặp lại.
4. **Chạy `PATCH /sync/refs/all`** để heal các reference trong số 3.017 dangling nay có thể resolve được — chưa chạy như một phần của đợt đánh giá này, cùng khuyến nghị thường trực như báo cáo Stage C trước.
5. **Đợt đánh giá này vẫn chỉ mới kiểm chứng 2 nhánh fallback congbao.chinhphu.vn/vanban.chinhphu.vn** (vbpl.vn, nguồn chính, vẫn bị WAF chặn từ môi trường này trên toàn bộ 200 citation — xác nhận qua pattern `locator.check: Timeout 30000ms exceeded` nhất quán ở mọi lần trace log cho báo cáo này). Hành vi cào+OCR+trích xuất của chính nguồn chính vẫn chưa được kiểm chứng từ môi trường này.

---

## Tệp liên quan

- [`2026-09-19-stage-abc-pipeline-overview.md`](2026-09-19-stage-abc-pipeline-overview.md) — báo cáo mà khuyến nghị #1 của nó được đợt đánh giá này hoàn thành
- [`2026-09-19-stage-c-backfill-evaluation.md`](2026-09-19-stage-c-backfill-evaluation.md) — câu hỏi mở ở §3 về backlog 100 document, đã khép lại ở §7 trên
- [`docs/monitoring/stage-abc-eval-candidates-200.md`](../monitoring/stage-abc-eval-candidates-200.md), `.csv`, `.json` — phương pháp chọn mẫu và dữ liệu
- `server/src/crawl/document-sync-cascade.service.ts` — bộ điều phối Stage A→B→C thật mà đợt đánh giá này kiểm chứng
- `server/src/pipeline-log/pipeline-log.service.ts` — event log dạng file (`/log/stage-a-events.jsonl` trong container) giúp trace được root-cause ở §7
- Session memory `project_document_processor_vlm_nondeterminism` — 1 phát hiện liên quan khác của `document-processor`, tìm thấy riêng ở đợt đánh giá trước
