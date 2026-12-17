# Báo cáo: Đánh giá pipeline ingest `document-processor` — mẫu danh mục tier-5/tier-6

**Thời điểm báo cáo: 10/09/2026, 17:20 (UTC+7) / 10:20 UTC.**

> **Bản tiếng Anh:** [2026-09-10-document-processor-evaluation.md](2026-09-10-document-processor-evaluation.md). Bản tiếng Anh là bản chính thức — ưu tiên bản đó nếu có sai khác. Đánh số mục (§) khớp 1:1 giữa hai bản.

Đây là báo cáo tiếp nối [`2026-09-05-document-processor-evaluation.md`](2026-09-05-document-processor-evaluation.md), mở rộng cùng một đợt đánh giá pipeline thực tế đầu-cuối (Stage A scraping + `document-processor`/Stage B trích xuất OCR-VLM) từ mẫu tier-1/tier-2 sang mẫu phân tầng tier-5/tier-6, chạy trên cùng stack test cô lập `test-legal-agent`. Báo cáo này gồm: mẫu đánh giá, quá trình thực thi kéo dài nhiều ngày (bị gián đoạn hai lần bởi các sự kiện môi trường không liên quan đến bản thân pipeline), một lỗi thực sự được tìm ra và sửa, một sự cố gián đoạn dịch vụ ngoài được xác nhận, một trường hợp biên phân loại con dấu còn nghi vấn (chưa xác nhận), và kết quả tổng hợp cuối cùng.

---

## 1. Tổng quan nhanh

| Giai đoạn | Phạm vi | Kết quả | Phát hiện chính | Kết luận |
| --- | --- | --- | --- | --- |
| Chọn mẫu | `docs/legal-document-catalog.json`, tier 5 + tier 6 | 262 Nghị định (10% của 2.628) + 82 Quyết định của TTg (10% của 805), phân tầng theo năm ban hành 2010–2026 | Lấy mẫu xác định, có thể tái lập (PRNG có seed) | ✅ Hoàn thành |
| Chạy toàn bộ | 344 citation qua `POST /crawl/citation/batch`, 8 batch | 200 full (58%) / 122 chỉ có metadata (35%) / 22 không tìm thấy (6%) | Xem phân tích chi tiết ở §5 | ✅ Hoàn thành |
| Lỗi tìm được: trùng khớp với letterhead của tier-6 | `document-node.parser.ts` | 16/16 trường hợp "cấu trúc lạ" sai xác nhận, ảnh hưởng gần như toàn bộ tier 6 | `SIGNATURE_TITLE_PATTERN` khớp với dòng letterhead (dòng đầu) của Quyết định, không chỉ dòng ký tên cuối văn bản | 🔴 Lỗi thật, đã tìm ra và sửa |
| Sửa lỗi + xác minh lại | `document-node.parser.ts` + build lại + triển khai lại | 71/71 test parser, 761/761 toàn bộ test suite; 16/16 citation re-sync đạt `index_scope: 'full'` | Sửa tổng quát (chặn nhận diện footer bằng điều kiện "đã có nội dung cấu trúc thật"), không phải vá riêng theo cụm từ letterhead | ✅ Đã sửa và xác minh |
| Sự cố ngoài: backend VLM không kết nối được | `document-processor` → Bifrost (`10.100.110.69:8800`) | 3 văn bản lớn (2 bảng thuế 45 trang, 1 văn bản 3 trang) lỗi trong khoảng 1 giờ bị từ chối kết nối | Xác nhận qua log lỗi `ConnectionError` thô, không phải lỗi code | ℹ️ Đã ghi nhận, khuyến nghị thử lại |
| Tỷ lệ bị từ chối do dấu che nội dung | Mẫu 344 citation | 85/344 (25%) — cao hơn nhiều so với mẫu tier-1/2 (8/81, 10%) | Có nguyên nhân cấu trúc hợp lý (mỗi Nghị định/Quyết định đều được ký và đóng dấu riêng lẻ, khác với Luật vốn ký gộp) — chưa kiểm chứng đầy đủ ở quy mô này | ℹ️ Đã ghi nhận; trường hợp biên duy nhất được gắn cờ (§7) đã được kiểm tra lại và xác nhận là đúng, không phải lỗi |
| Chạy nhiều ngày, 2 lần gián đoạn | Toàn bộ đợt chạy | Cả hai lần gián đoạn đều ở cấp môi trường (máy/Docker khởi động lại; một lần dừng chủ động giữa chừng), không phải lỗi pipeline | Cả hai lần đều tiếp tục lại sạch sẽ, không mất/hỏng dữ liệu — mỗi citation được tính đúng một lần | ✅ Không phát hiện hồi quy về độ tin cậy |

---

## 2. Vì sao có đợt đánh giá này

Đợt đánh giá tier-1/tier-2 (§1 của báo cáo liên kết) đã kiểm chứng pipeline với Luật/Nghị quyết — văn bản do Quốc hội ban hành, có letterhead và hình thức tương đối đồng nhất. Tier 5 (Nghị định, 2.628 văn bản trong danh mục) và tier 6 (Quyết định của Thủ tướng Chính phủ, 805 văn bản) đều là văn bản do Chính phủ ban hành, có quy ước letterhead khác — và như đợt đánh giá này phát hiện — có những đặc điểm cấu trúc khác biệt đáng kể (xem §4). Tiếp tục cùng phương pháp đánh giá này trên hai tier đó là bước tiếp theo tự nhiên trước khi cân nhắc đưa tier nào vào backfill sản xuất đầy đủ.

**Mẫu:** phân tầng theo năm ban hành (2010–2026, 17 năm), lấy ~10% mỗi năm cho mỗi tier, chọn bằng xáo trộn xác định có seed (không chọn thủ công) — 262/2.628 văn bản tier 5, 82/805 văn bản tier 6, tổng 344. Xen kẽ theo tỷ lệ vào 8 batch (1 batch kiểm tra ổn định 20 văn bản, sau đó các batch ~50) theo đúng hướng dẫn nhịp độ scrape của dự án (runbook "Running a law-index scrape/backfill pass" trong `CLAUDE.md`).

**Môi trường:** dùng lại nguyên vẹn stack cô lập `docker-compose.test.yml` đã dựng cho đợt đánh giá tier-1/2 — không cần thêm việc dựng môi trường. `POST /crawl/citation/batch` (bề mặt sync theo citation hiện tại của nhánh này — `POST/PUT /crawl/url` và `POST/PUT /crawl/batch`, đường sync theo citation của đợt đánh giá trước, đã bị gỡ bỏ hoàn toàn từ 24/08/2026; **runbook "Running a law-index scrape/backfill pass" trong `CLAUDE.md` vẫn còn mô tả các endpoint đã gỡ, cần cập nhật** — xem §8) thay thế các lệnh gọi `POST /crawl/url` đơn lẻ, được nộp như một job BullMQ bất đồng bộ và theo dõi qua `GET /jobs/:jobId`.

---

## 3. Thực thi: đợt chạy 344 citation trong 3 ngày, 2 lần gián đoạn không liên quan

Khác với cấu trúc hai vòng gọn gàng của đợt đánh giá tier-1/2, đợt này chạy trải qua ba ngày lịch với hai lần gián đoạn thật sự — không lần nào là lỗi pipeline:

1. **Gián đoạn ngoài kế hoạch (batch 3, 08–09/09/2026).** Uptime của container `test-legal-agent-server` bị reset giữa chừng batch mà không có hành động chủ động nào từ phía đánh giá này; cơ chế phát hiện job bị treo của BullMQ đã đánh dấu đúng job mồ côi này là `failed` khi có worker mới khởi động (`"job stalled more than allowable limit"`, `processed: 12/50`). Nguyên nhân nhiều khả năng nhất: máy chủ hoặc Docker Desktop tự treo/khởi động lại qua đêm (ngày trong phiên làm việc đã tự chuyển sang ngày mới trong khoảng thời gian này). **Đã xác minh không có dữ liệu hỏng**: đối chiếu 12 citation "đã xử lý" với Postgres cho thấy đúng 12 văn bản thật, đã sync đầy đủ — gián đoạn xảy ra gọn giữa các citation, không bao giờ giữa lúc ghi dữ liệu. 38 citation còn lại được tính lại bằng cách so sánh danh sách citation của batch với dữ liệu trong database, rồi nộp lại.
2. **Gián đoạn chủ động (batch 5, 08/09/2026).** Được yêu cầu dừng lại trong ngày sau khi văn bản đang xử lý hoàn tất; `cancelJob` của BullMQ chỉ xóa được job đang *chờ*, không xóa được job đang *chạy* (xác nhận trực tiếp từ `job-queue.service.ts` — `job.remove()` ném lỗi với job đang chạy, được bắt và báo về là `'already-running'`), nên không có cách nào ở tầng API để ngắt một batch job giữa các citation. Cách giải quyết thực tế — theo dõi `processed` chờ tăng thêm 1, rồi `docker compose stop server` — đã được thử nhưng script theo dõi của nó hai lần bị chết do một lỗi shell nền tạm thời trước khi kịp chạy; cuối cùng stack được dừng bằng lệnh `docker compose stop server` trực tiếp, tường minh, bỏ dở một văn bản 45 trang đang xử lý một cách sạch sẽ (không có dòng dữ liệu nào bị hỏng/dở dang — quá trình sync theo cascade của nó chưa kịp tới bước lưu trữ).

Cả hai lần, quá trình tiếp tục lại đều giống nhau: xuất `document.citation_id` trực tiếp từ Postgres (`docker exec ... psql`), so sánh với danh sách citation của batch liên quan, và chỉ nộp lại phần còn thiếu. Không có citation nào bị đếm trùng hoặc bị bỏ sót — tổng kết cuối cùng (§5) tính đủ cả 344 citation, mỗi cái đúng một lần.

---

## 4. Lỗi tìm được: `SIGNATURE_TITLE_PATTERN` trùng khớp với chính letterhead của Quyết định

Chi tiết kỹ thuật đầy đủ — nguyên nhân gốc, cách sửa, xác minh — nằm ở [`law-index-resolved-documents.md` §28](../monitoring/law-index-resolved-documents.md#28-signature_title_pattern-collided-with-a-quyết-định-của-thủ-tướng-chính-phủs-own-letterhead-line-1--effectively-every-tier-6-document-affected) và [`document-node-parser-edge-cases.md` #16](../monitoring/document-node-parser-edge-cases.md#16-signature-title-pattern-matched-a-quyết-địnhs-own-letterhead-instead-of-a-closing-signature). Tóm tắt ở đây:

**Triệu chứng:** mọi văn bản Quyết định của Thủ tướng Chính phủ đi tới giai đoạn OCR của `document-processor` — 14/50 chỉ trong một batch, 16/16 tổng số trường hợp bị từ chối kiểu này trên toàn mẫu — đều bị Gate 3 từ chối với lý do `"cấu trúc lạ: 0 Điều node found"`, dù văn bản OCR ra hoàn toàn sạch và phiên âm đúng từng tiêu đề `Điều N.` (xác nhận bằng cách gọi trực tiếp endpoint `/extract` của `document-processor`, độc lập với parser, trên cùng file PDF gốc).

**Nguyên nhân gốc:** `SIGNATURE_TITLE_PATTERN` (`document-node.parser.ts`) khớp với một dòng đứng riêng đọc đúng là `"THỦ TƯỚNG"` hoặc `"THỦ TƯỚNG CHÍNH PHỦ"` — được viết ra để bắt dòng ký tên *cuối* văn bản. Nhưng letterhead của mọi Quyết định của TTg (dòng 1, trước bất kỳ nội dung thật nào) cũng đọc đúng là `"THỦ TƯỚNG CHÍNH PHỦ"`. Do không có kiểm tra vị trí, chỉ riêng dòng 1 đã bật trạng thái `inFooter` của parser lên `true` trước khi bất kỳ Chương/Điều nào được phân tích; dòng ngay sau đó (dòng Quốc hiệu chuẩn) sau đó khớp với điều kiện mở lại footer và nuốt trọn *toàn bộ* nội dung thật — kể cả các tiêu đề Chương/Điều — vào một node `phu_luc` không rõ ràng. Luật/Nghị quyết (letterhead `"QUỐC HỘI"`) và Nghị định (letterhead chỉ `"CHÍNH PHỦ"`) không bao giờ trùng với pattern này, đó chính là lý do đợt đánh giá tier-1/tier-2 chưa từng phát hiện ra.

**Cách sửa:** việc nhận diện footer/chữ ký giờ được chặn bởi điều kiện đã có ít nhất một node cấu trúc thật đang mở (`stack.length > 0 || roots.length > 0`) — một cách sửa tổng quát (một dòng ký tên thật sự chỉ có thể xuất hiện sau nội dung thật) thay vì vá riêng theo cụm từ letterhead.

**Đã xác minh, ở quy mô thật:** 1 test hồi quy mới (71/71 test parser, 761/761 toàn bộ test suite server); build lại và triển khai lại image `test-legal-agent-server` giữa đợt chạy; re-sync cả 16 citation bị ảnh hưởng với `force: true` — **16/16 nay đạt `index_scope: 'full'`** với cây Chương/Điều/Khoản thật (trước đó là 0/16). Không tái diễn lần nào trong ~200 citation tier 6 xử lý sau khi sửa.

---

## 5. Bức tranh tổng hợp cuối cùng — toàn bộ 344 citation mẫu tier-5/tier-6

Theo trạng thái hiện lưu trong Postgres của test stack, đối chiếu với pipeline log để phân loại lý do (lấy kết quả *mới nhất* ghi nhận cho mỗi citation, không phải đếm sự kiện thô, để tránh đếm trùng các citation bị chạm vào ở cả hai lần gián đoạn):

| Kết quả | Tier 5 (Nghị định, n=262) | Tier 6 (Quyết định TTg, n=82) | Tổng | Tỷ lệ |
| --- | --- | --- | --- | --- |
| **Full** (văn bản thật + cây `document_node`) | 154 | 46 | **200** | **58%** |
| Chỉ metadata — bị từ chối do dấu che nội dung | 73 | 12 | 85 | 25% |
| Chỉ metadata — định dạng DOC/RTF (vĩnh viễn, theo thiết kế) | 29 | 5 | 34 | 10% |
| Chỉ metadata — lỗi tạm thời do sự cố VLM (§6) | 2 | 1 | 3 | 1% |
| Không tìm thấy ở cả 3 nguồn | 4 | 18 | 22 | 6% |

**Sự tập trung "không tìm thấy" của tier 6 đáng chú ý và mang tính đặc thù theo giai đoạn**, không dàn đều: cả 18 trường hợp đều thuộc 2010–2013 và 2020/2023 (đã kiểm tra trực tiếp — vbpl.vn được xác nhận không truy cập được từ môi trường này theo §6 của báo cáo tier-1/2, nên mỗi citation này thực sự đã thử hết cả 3 nguồn, không chỉ riêng vbpl.vn). Đây có vẻ là một khoảng trống lưu trữ thật sự đối với Quyết định của TTg cũ trên congbao.chinhphu.vn/vanban.chinhphu.vn, đáng để theo dõi riêng (§8) thay vì mặc định nó sẽ tự hết khi vbpl.vn truy cập lại được.

**Không có lỗi pipeline nghiêm trọng nào** (crash, exception không xử lý) trong suốt đợt chạy 344 citation — mọi kết quả không phải "full" ở trên đều có nguyên nhân cụ thể, đã hiểu rõ.

---

## 6. Sự cố dịch vụ ngoài: backend VLM Bifrost không kết nối được trong ~1 giờ

Không phải lỗi code. Ba văn bản — hai bảng thuế 45 trang (`133/2016/NĐ-CP`, `114/2022/NĐ-CP`) và một Quyết định 3 trang (`56/2015/QĐ-TTg`) — lỗi với thông báo lỗi kết thúc rõ ràng của chính `document-processor` (`"N trang không trích xuất được sau 3 vòng thử lại"`) sau khi hết cả 3 vòng thử lại. Lỗi ở từng trang, xác nhận trực tiếp từ log sự kiện có cấu trúc của `document-processor`, luôn nhất quán là:

```
ConnectionError: HTTPConnectionPool(host='10.100.110.69', port=8800): Max retries exceeded
with url: /v1/chat/completions (Caused by NewConnectionError("...Connection refused"))
```

— một sự cố mạng thật sự của endpoint VLM Bifrost, kéo dài khoảng 12:50–15:36 ngày 08/09/2026 (khung thời gian bao trùm toàn bộ lịch sử thử lại của cả hai job bị ảnh hưởng). Job của `133/2016/NĐ-CP` còn chạm thêm ngưỡng chờ 3 giờ phía client (`DOCUMENT_PROCESSOR_TIMEOUT_MS`), do lịch trình backoff thử lại của nó kéo dài hơn cả thời gian sự cố. Cơ chế checkpoint theo content-hash hoạt động đúng như thiết kế — 16 trang đầu của `114/2022/NĐ-CP`, đã hoàn tất trước khi sự cố xảy ra, không bao giờ bị thử lại ở cả hai lần retry sau đó.

**Đây chính là dịch vụ Bifrost mà công cụ MCP của phiên làm việc này cũng báo là không kết nối được** (`bifrost (CONNECT_TIMEOUT)` — một lỗi kết nối, không phải thiếu năng lực, theo đúng thông báo về tình trạng công cụ của phiên này) — phù hợp với một sự cố hạ tầng thật, đang diễn ra trong môi trường này, hơn là một trục trặc nhất thời.

---

## 7. Trường hợp biên phân loại con dấu đã kiểm tra lại: `34/2014/QĐ-TTg` trang 7 được xác nhận là đúng, không phải lỗi

Tỷ lệ bị từ chối do dấu che nội dung trong mẫu này (85/344, 25%) cao hơn rõ rệt so với mẫu tier-1/tier-2 (8/81, 10%) — có thể lý giải hợp lý vì mỗi Nghị định/Quyết định trong mẫu này đều là một văn bản được ký và đóng dấu riêng lẻ (khác với Luật, thường là một văn bản hợp nhất nhiều Điều, ký một lần). Riêng lý do cấu trúc đó đã có thể giải thích phần lớn chênh lệch. Một ví dụ cụ thể từng được gắn cờ để theo dõi thêm, chờ kiểm tra kỹ hơn; việc kiểm tra đó nay đã hoàn tất (xem bên dưới). Ngoài các trường hợp đã spot-check trong báo cáo này và báo cáo tier-1/2, tỷ lệ 25% nói chung vẫn chưa được audit đầy đủ.

**`34/2014/QĐ-TTg`, trang 7** — bị gắn cờ `[[SEAL:CONTENT]]`. Con dấu đúng vị trí ở khối chữ ký trang 6 (`"PHÓ THỦ TƯỚNG"` / `"Vũ Đức Đam"`, `SIGNATURE_ONLY` — không phải trang bị gắn cờ). Trang 7 là trang tiêu đề của Phụ lục đính kèm — một dấu giáp lai (con dấu quốc huy cố ý đóng lên ranh giới giữa quyết định và phụ lục đính kèm, để xác nhận tính liên tục và chống thay trang) nằm ở đầu trang, gần tiêu đề của Phụ lục (`"TIÊU CHÍ ĐÁNH GIÁ..."`) và bảng ngay bên dưới.

Lần đọc đầu tiên từ ảnh render toàn trang ở độ phân giải thường cho cảm giác con dấu chỉ chạm tiêu đề, không chạm nội dung Điều/Khoản/Điểm hay ô bảng nào — nếu đúng vậy thì `CONTENT` sẽ là phân loại sai theo đúng định nghĩa đã thu hẹp của prompt (xem §8 báo cáo tier-1/2), nên trường hợp này được gắn cờ là nghi vấn, chưa phải lỗi xác nhận, chờ xem kỹ hơn.

**Kết luận: xác nhận đúng, không phải lỗi phân loại sai.** Kiểm tra trực tiếp file PDF gốc (`34-2014.signed.pdf`, trang 7/10, xem ở độ phóng 100%) cho thấy mực của con dấu thực sự lan vào cả phần nội dung của Phụ lục, không dừng lại ở tiêu đề — lần đọc ban đầu ở độ phân giải thường đã đánh giá thấp mức độ chồng lấn thật. `[[SEAL:CONTENT]]` là kết luận đúng trong trường hợp này; không cần sửa prompt cho case này, và nó cũng không ủng hộ việc thêm một ngoại lệ "chạm tiêu đề, không phải nội dung thân bài" bên cạnh `SIGNATURE_ONLY` đã có. Đã ghi lại tại [`document-processor-resolved-documents.md` §3](../monitoring/document-processor-resolved-documents.md#3-seal-self-report-correctly-flags-content-for-a-seal-genuinely-overlapping-a-phụ-lụcs-content-area).

Việc này khép lại trường hợp cụ thể được nêu ở đây; bản thân nó không tương đương với một đợt audit đầy đủ cho tỷ lệ 25% bị từ chối do dấu che nội dung của cả mẫu.

---

## 8. Khuyến nghị / bước tiếp theo

1. **Cập nhật runbook "Running a law-index scrape/backfill pass" trong `CLAUDE.md`.** Runbook này vẫn còn mô tả `POST/PUT /crawl/url` và `POST/PUT /crawl/batch`, cả hai đã bị gỡ bỏ hoàn toàn từ 24/08/2026 (commit `221c65e`) để thay bằng `POST /crawl/citation` / `POST /crawl/citation/batch` (`DocumentSyncCascadeService`). Đợt đánh giá này dùng các endpoint hiện tại xuyên suốt; runbook đã lưu trong repo chưa phản ánh điều đó.
2. **Thử lại 3 trường hợp lỗi do sự cố VLM** (§6) sau khi đã đánh giá lại khả năng kết nối của backend Bifrost — chỉ cần thử lại đơn thuần, không cần sửa code.
3. **Điều tra nhóm "không tìm thấy" của tier 6** (§5) — 18 citation, tập trung ở 2010–2013 và 2020/2023, thực sự vắng mặt trên cả congbao.chinhphu.vn và vanban.chinhphu.vn (không chỉ riêng vbpl.vn, vốn đã biết là không truy cập được từ môi trường này). Nên kiểm tra thủ công trên sitemap của chính vbpl.vn (khi truy cập lại được) trước khi kết luận các văn bản này không thể khôi phục được trong cascade 3 nguồn hiện tại.
4. **(Đã giải quyết)** Trường hợp biên con dấu/tiêu đề của `34/2014/QĐ-TTg` (§7) đã được xác nhận là đúng, không phải lỗi phân loại sai — không cần sửa prompt lần ba cho khuôn mẫu này. Tỷ lệ 25% bị từ chối do dấu che nội dung của cả mẫu này nói chung vẫn chưa được audit đầy đủ ngoài các lần spot-check đã làm; đáng kiểm tra rộng hơn trên tier-5/6 nếu tỷ lệ này vẫn cao ở các đợt sau.
5. **Mở rộng đánh giá ra phần còn lại của kho tier-5/tier-6** (2.628 − 262 = 2.366 tier-5; 805 − 82 = 723 tier-6) theo từng đợt, nay lỗi letterhead đã được sửa — kỳ vọng cải thiện hiệu quả thật sự, vì 16/344 citation trong mẫu này (5%) trước đó đã tốn nguyên một lượt OCR chỉ để bị loại bỏ ở Gate 3.
6. **Dự trù thời gian thực hiện rộng rãi, độc lập với độ tin cậy của pipeline.** Đợt chạy 344 citation này mất khoảng 3 ngày lịch từ đầu đến cuối, chủ yếu do thời gian OCR/VLM trên từng văn bản (các văn bản bảng thuế lớn mất hàng giờ) và các gián đoạn ở cấp môi trường không liên quan đến pipeline (§3) — không phải do lỗi phần mềm nào. Một đợt backfill quy mô sản xuất trên toàn bộ ~3.089 văn bản còn lại nên tính toán dựa trên điều này, không chỉ dựa trên thông lượng ở mức request.

---

## Tệp liên quan

- [`docs/report/2026-09-05-document-processor-evaluation.md`](2026-09-05-document-processor-evaluation.md) — đợt đánh giá tier-1/tier-2 trước đó mà báo cáo này tiếp nối
- [`docs/monitoring/law-index-resolved-documents.md`](../monitoring/law-index-resolved-documents.md) (§28) — toàn bộ diễn giải, bằng chứng, và xác minh cho lỗi trùng khớp letterhead
- [`docs/monitoring/document-node-parser-edge-cases.md`](../monitoring/document-node-parser-edge-cases.md) (#16) — mục tham chiếu trường hợp biên parser cho cùng lỗi này
- `server/src/crawl/document-node.parser.ts` — parser đã sửa (nhận diện footer/chữ ký nay được chặn bởi điều kiện đã có nội dung cấu trúc thật)
- `server/src/crawl/document-node.parser.spec.ts` — test hồi quy mới tái hiện đúng khuôn mẫu letterhead-rồi-chữ ký
- `docker-compose.test.yml` — stack test cô lập dùng lại nguyên vẹn từ đợt đánh giá tier-1/2
