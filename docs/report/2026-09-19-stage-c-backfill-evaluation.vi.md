# Báo cáo: Backfill trích xuất reference Stage C — đánh giá toàn diện

**Thời điểm báo cáo: 19/09/2026, 09:30 UTC.**

> **Bản tiếng Anh:** [2026-09-19-stage-c-backfill-evaluation.md](2026-09-19-stage-c-backfill-evaluation.md). Bản tiếng Anh là bản chính thức — ưu tiên bản đó nếu có sai khác. Đánh số mục (§) khớp 1:1 giữa hai bản.

Báo cáo này ghi lại việc hoàn thành Giai đoạn 7 (backfill) của [`docs/plan/reference-extraction-plan.vi.md`](../plan/reference-extraction-plan.vi.md) — lần chạy Stage C (trích xuất `document_reference` bằng LLM) đầu tiên trên toàn bộ document đã có sẵn (`index_scope: 'full'`) trong stack `test-legal-agent`, từ trước khi Giai đoạn 1-6 của kế hoạch đó được triển khai. Gồm: phương pháp thực hiện, một lần dừng giữa chừng theo yêu cầu và tiếp tục lại sạch sẽ, kết quả cuối cùng trên toàn corpus, một phát hiện bất thường về chất lượng dữ liệu đã được tìm ra nguyên nhân gốc, và khuyến nghị.

---

## 1. Tổng quan nhanh

| Giai đoạn | Phạm vi | Kết quả | Phát hiện chính | Kết luận |
| --- | --- | --- | --- | --- |
| Rà soát trước backfill | Toàn bộ 399 document trong `test-legal-agent-postgres`, không tính `document_reference` | Schema sạch (migration 0009 đã áp), 0 lỗi dữ liệu (mồ côi/trùng/null) trong `document`/`document_node` | 0/399 document có node `can_cu` — tất cả đều đã sync từ trước khi Giai đoạn 1 thêm node type này | ✅ Corpus sạch, xác định được đúng 1 gap trước khi backfill |
| Đợt rebuild | 239 document `index_scope: 'full'`, qua `POST /sync/nodes/rebuild` | 239/239 đã xử lý, 228 `synced` trực tiếp + 11 lần báo "timeout" phía client — **cả 11 đều verify thành công thật server-side** | 0 lỗi thật, 0 bị Gate 3 từ chối | ✅ Tỷ lệ thành công 100% |
| Dừng giữa chừng | Được yêu cầu dừng sau chunk 4 (document 142/239) | Dừng sạch đúng ranh giới chunk, không có trạng thái dở dang/hỏng; xác nhận endpoint sync không hủy công việc phía server khi client ngắt kết nối | Dừng phía client và hoàn thành phía server tách biệt nhau — cùng cơ chế đứng sau 11 trường hợp "timeout" giả bên dưới | ✅ Không có vấn đề về an toàn dữ liệu |
| Tiếp tục lại | 97 document còn lại, 2 chunk | 97/97 xử lý sạch | Tiếp tục từ danh sách còn lại đã lưu, đối chiếu với danh sách đã xử lý — không xử lý trùng, không bỏ sót | ✅ Hoàn tất |
| Bất thường phát hiện | `47/2014/QH13` — document duy nhất thiếu node `can_cu` sau cả đợt | Xác định nguyên nhân gốc là VLM của `document-processor` không deterministic giữa các lần chạy, không phải lỗi parser — tự khỏi khi re-sync ép buộc lại | Cùng 1 PDF, lần chạy trước: letterhead lặp 291 lần, đẩy phần "Căn cứ" thật ra ngoài ngưỡng vị trí của gate `can_cu`; lần chạy sau: letterhead lặp 2 lần, sạch | ✅ Sửa được bằng re-sync, không đổi code; đồng thời là document đầu tiên đi trọn Stage A→B→C thật trong 1 lần gọi |
| Trạng thái cuối cùng | Toàn bộ 399 document | 239/239 document có node `can_cu` (100%); tổng 4629 dòng `document_reference`, 100% `extraction_method: 'llm'` | 2214 dangling (47.8%), tập trung ở `amends`/`repeals` (88–91% dangling) — đúng như kỳ vọng vì corpus chỉ là 1 lát cắt 399 document | ✅ Backfill hoàn tất |

---

## 2. Vì sao có đợt đánh giá này

Giai đoạn 1-6 của `docs/plan/reference-extraction-plan.vi.md` đã xây dựng Stage C (pipeline trích xuất `document_reference` bằng LLM) và nối vào mọi điểm sync đang hoạt động (vbpl.vn, congbao.chinhphu.vn, vanban.chinhphu.vn), rồi xóa hẳn đường trích xuất tất định cũ mà nó thay thế. Không phần nào trong đó đụng tới các document đã có sẵn trong Postgres từ trước khi Stage C tồn tại — một đợt rà soát trước backfill (chính §3 của báo cáo này) phát hiện toàn bộ 399 document trong stack `test-legal-agent` đều được sync từ trước khi có hỗ trợ node `can_cu`, nghĩa là Stage C chưa từng chạy trên bất kỳ document nào trong số đó và sẽ không bao giờ tự có reference `has_basis` ("Căn cứ ban hành") nếu không có một đợt backfill chủ động. Báo cáo này chính là đợt backfill đó, thực hiện đầu-cuối, cùng với các bước xác minh cần thiết để tin tưởng kết quả.

**Môi trường:** stack cô lập `test-legal-agent` có sẵn (`docker-compose.test.yml`), đã chạy migration 0009 (xóa `is_consolidated`/`consolidates_document_id`, áp từ trước đó trong cùng đợt làm việc). Không cần dựng thêm môi trường mới.

---

## 3. Rà soát trước backfill — trạng thái corpus trước khi chạy

Trước khi chạy bất kỳ rebuild nào, toàn bộ corpus `test-legal-agent-postgres` đã được rà soát (không tính `document_reference`, vì chính đợt backfill sẽ điền vào bảng đó):

- **Tổng 399 document** — 239 `index_scope: 'full'`, 160 `metadata_only`. Cả 399 đều có nguồn `vanban.chinhphu.vn` (stack này chưa có document nào từ vbpl.vn/congbao.chinhphu.vn).
- **Schema**: `\d document` khớp chính xác với `document.schema.ts` — không còn sót cột `is_consolidated`/`consolidates_document_id`.
- **Toàn vẹn dữ liệu**: 0 `citation_id` trùng, 0 `content_version`/`title` rỗng, 0 ngày vô lý (enacted trong tương lai, effective trước enacted), 0 `raw_source` có bộ khóa cũ (cả 399 đều đúng `{extractionMethod, fullText, scrapedAt, source, sourceUrl}`, không còn key `relations`/`consolidation` sót lại từ đường ghi tất định đã xóa).
- **Sức khỏe cây `document_node`**: 41.768 node, 0 node mồ côi (`parent_id` trỏ vào chỗ không tồn tại), 0 `content_hash`/`path`/`label` null, 0 trường hợp trùng `ordinal` giữa anh em (lớp lỗi duplicate-Khoản trong lịch sử dự án không xuất hiện). 100% document `full` có ≥1 node `dieu` (đạt Gate 3); tỷ lệ `full`/`metadata_only` khớp 1-1 với việc có/không có node (239↔239, 160↔0).
- **Gap duy nhất tìm thấy**: 0/41.768 node có `node_type: 'can_cu'` — đúng như dự đoán, vì `can_cu` chỉ được thêm vào `document-node.parser.ts` ở Giai đoạn 1 của đợt làm việc này, sau khi cả 399 document đã được sync từ trước. Điều này nghĩa là cả 239 document `full` sẽ âm thầm cho ra 0 reference `has_basis` nếu chỉ gọi thẳng `POST /sync/refs/extract-llm` (node-walker không có gì để duyệt nếu không có node `can_cu`) — đây là lý do chọn backfill qua `POST /sync/nodes/rebuild` thay vì gọi thẳng, vì endpoint này dựng lại cây (thêm `can_cu` nếu có) trước khi chain Stage C.
- **Chi tiết 160 document `metadata_only`**: 60 có file đính kèm `.doc`/`.rtf`/`.docx` — vĩnh viễn ngoài phạm vi (`document-processor` chỉ scope PDF theo thiết kế). 100 còn lại có file PDF với `extractionMethod: null` — về lý thuyết đủ điều kiện OCR nhưng chưa từng trích xuất thành công; chưa xác định được nguyên nhân gốc trong đợt này (không tìm thấy pipeline-event log nào khả dụng trên máy này cho các citation đó). Đánh dấu là việc cần làm riêng cho Stage B, ngoài phạm vi Stage C.

---

## 4. Thực thi backfill — 239 document, 6 chunk, 1 lần dừng theo yêu cầu

Chạy qua `POST /sync/nodes/rebuild` (không phải `POST /crawl/citation` có chạm mạng — mục đích của `rebuild` là dựng lại cây node, gồm cả node `can_cu` mới, từ `fullText` đã lưu sẵn trong `document.raw_source`, rồi chain ngay `ReferenceExtractionService.extractAndPersist`), chia chunk theo kỷ luật đã thiết lập của dự án (kiểm tra ổn định trước, rồi tới các chunk lớn hơn, báo cáo giữa mỗi chunk):

| Chunk | Document | Kết quả |
| --- | --- | --- |
| Kiểm tra ổn định | 10 | 10/10 `synced`, 0 lỗi, thời gian 16s–250s (trung bình 86.4s) — xác nhận an toàn để mở rộng |
| Chunk 2 | 50 (document 11–60) | 50/50 `synced` trực tiếp hoặc đã verify; 3 lần báo timeout phía client, cả 3 đều verify thành công thật server-side |
| Chunk 3 | 50 (document 61–110) | 50/50 `synced`; thêm 3 lần timeout, cùng pattern verify |
| Chunk 4 | 50 (document 111–160), **dừng ở document 32/50 (vị trí toàn cục 142) theo yêu cầu tường minh** | 32/32 xử lý sạch trước khi dừng — xác nhận qua số dòng output khớp chính xác với file kết quả, không có document nào dở dang |
| Tiếp tục, chunk 5 | 50 (trong 97 còn lại) | 50/50 `synced` trực tiếp, 0 lỗi |
| Tiếp tục, chunk 6 (cuối) | 47 (trong 97 còn lại) | 47/47 đã xử lý; thêm 1 lần timeout, đã verify thành công |

**Về lần dừng giữa chừng:** người dùng yêu cầu dừng sau khi thấy quá trình sẽ mất nhiều giờ đồng hồ để chạy hết. Vì `POST /sync/nodes/rebuild` là endpoint HTTP đồng bộ (không phải job BullMQ), việc dừng loop phía client được xác nhận **không** hủy được document đang xử lý dở phía server — cùng hành vi đã quan sát qua 11 trường hợp "timeout" bên dưới. Lần dừng rơi đúng vào ranh giới chunk (document cuối cùng được log, `34/2024/NĐ-CP`, khớp chính xác với số dòng trong file kết quả), nên không cần đối chiếu thủ công gì trước khi tiếp tục — 97 document còn lại được theo dõi bằng 1 file CSV thuần, đối chiếu với danh sách đã xử lý.

**Về các trường hợp "timeout" phía client (tổng 11 lần trong cả đợt):** script rebuild đặt giới hạn `curl --max-time` phía client (300s, sau tăng lên 600s) để tránh loop treo vô thời hạn. 11 document — nhìn chung là những document lớn (tới 564 dòng `document_node`) — vượt ngưỡng đó từ góc nhìn của client. Cả 11 đều được verify độc lập lại với Postgres sau đó (truy vấn xem có node `can_cu` và số `document_reference` khác 0 cho citation đó) và **cả 11 đều đã hoàn thành thành công thật phía server** dù client đã bỏ cuộc. Điều này xác nhận vòng đời request của endpoint sync không gắn với kết nối client — tiến trình Node/Nest tiếp tục chạy handler của request tới khi xong ngay cả sau khi socket client đóng, trừ khi code chủ động gắn abort signal (ở đây thì không). Đáng lưu ý về mặt vận hành: một lần "timeout" từ loại script này không phải bằng chứng thất bại và luôn cần verify lại với database, không nên retry mù quáng (retry có nguy cơ tốn thêm lệnh gọi LLM trùng lặp, dù khóa dedup của `insertLlmReference` sẽ ngăn việc tạo dòng trùng).

---

## 5. Kết quả cuối cùng trên toàn corpus

Snapshot lấy sau khi hoàn tất đợt 239 document cộng với 1 lần re-sync có chủ đích ở §6:

| Chỉ số | Giá trị |
| --- | --- |
| Tổng document | 399 (239 `full`, 160 `metadata_only`, không đổi qua đợt này) |
| Tổng dòng `document_node` | 42.116 |
| Document có node `can_cu` | **239/239 (100%)** |
| Tổng dòng `document_reference` | **4.629** |
| Phân bố `extraction_method` | 100% `llm` — xác nhận không còn sót dòng nào từ đường ghi tất định đã xóa |
| Reference đã resolve (`target_document_id` có giá trị) | 2.415 (52.2%) |
| Reference dangling (`target_document_id` null) | 2.214 (47.8%) — đúng như kỳ vọng vì corpus 399 document này chỉ là 1 lát cắt nhỏ; bản thân không phải lỗi (các endpoint heal của Stage D, `PATCH /sync/refs/all`, mới là hướng xử lý dự kiến khi corpus thật được cào thêm) |

**Theo `reference_type`** (số lượng, số dangling, tỷ lệ dangling):

| Loại | Số lượng | Dangling | Tỷ lệ dangling |
| --- | --- | --- | --- |
| `has_basis` | 2.321 | 760 | 33% |
| `cites` | 940 | 407 | 43% |
| `amends` | 684 | 600 | **88%** |
| `implements` | 420 | 220 | 52% |
| `repeals` | 223 | 203 | **91%** |
| `guides` | 22 | 11 | 50% |
| `explains` | 19 | 13 | 68% |

`amends`/`repeals` có tỷ lệ dangling cao nhất — đúng như dự đoán, vì một document sửa đổi/bãi bỏ document khác hầu như luôn trỏ tới một document *cũ hơn*, và corpus 399 document này (toàn bộ từ vanban.chinhphu.vn, không có phủ sóng lịch sử hệ thống) không đảm bảo chứa document đích cũ đó. Con số này nên tự cải thiện khi corpus thật được cào thêm, không phải do sửa gì trong bản thân Stage C.

**Phân bố confidence** (`document_reference.confidence`, chia theo khoảng):

| Khoảng | Số lượng |
| --- | --- |
| 0.0–0.3 | 173 (3.7%) |
| 0.4–0.7 | 72 (1.6%) |
| 0.8–0.9 | 796 (17.2%) |
| 1.0 | 3.588 (77.5%) |

Đại đa số kết quả trích xuất có confidence tối đa; phần đuôi ~3.7% ở mức 0.0–0.3 đủ nhỏ để đáng spot-check thủ công trước khi dữ liệu này được dùng cho bất kỳ logic xếp hạng/lọc downstream nào, nhưng chưa đủ lớn để cho thấy vấn đề chất lượng trích xuất mang tính hệ thống.

**0 lần bị Gate 3 từ chối và 0 lỗi không khắc phục được** trong suốt cả đợt 239 document.

---

## 6. Bất thường tìm thấy và đã xử lý: `47/2014/QH13` — VLM output không deterministic, không phải lỗi code

Sau khi hoàn tất cả đợt 239 document, đúng 1 document — `47/2014/QH13` (Luật, nguồn `vanban.chinhphu.vn` qua OCR VLM) — không có node `can_cu`, là ngoại lệ duy nhất trong kết quả 239/239 sạch còn lại.

**Điều tra:** `raw_source.fullText` đã lưu của document này (65.941 ký tự) có khối letterhead ("CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM / Độc lập - Tự do - Hạnh phúc") lặp lại liên tiếp **291 lần** ngay từ đầu văn bản, trước bất kỳ nội dung thật nào. Điều này đẩy phần "Căn cứ..." thật của document ra tận vị trí ký tự 28.573 — vượt quá ngưỡng vị trí mà `document-node.parser.ts` dùng để nhận diện node `can_cu` (một gate có chủ đích, tồn tại chính xác để tránh bắt nhầm cụm "Căn cứ" khi nó xuất hiện sâu trong thân văn bản, không phải phần mở đầu). Gate hoạt động đúng với đầu vào nó nhận được; bản thân đầu vào đã bị hỏng từ trước, trước khi parser kịp thấy nó.

**Cách xử lý và nguyên nhân gốc:** re-sync lại đúng document này qua `POST /crawl/citation {citation: "47/2014/QH13", force: true}` — một chu trình đầy đủ Stage A (cào lại) → Stage B (chạy lại OCR `document-processor` từ đầu trên cùng file PDF) → Stage C (tự động chain trích xuất reference), không phải shortcut `nodes/rebuild` chỉ tái sử dụng text đã lưu — hoàn tất trong 281 giây và cho ra kết quả sạch ngay ở lần chạy tiếp theo: letterhead giảm còn 2 lần lặp (mức bình thường), độ dài text 65.941→49.355 ký tự, có node `can_cu`, và 11 dòng `document_reference` mới được trích ra. Cùng 1 file PDF, cùng bản build `document-processor`, không có gì trong code thay đổi giữa 2 lần chạy. Điều này xác nhận nguyên nhân gốc là **VLM không deterministic giữa các lần chạy** ở bước OCR, không phải lỗi trong code parser/trích xuất của repo này — xem phát hiện đã lưu tại [[project_document_processor_vlm_nondeterminism]] (session memory) để biết cách áp dụng cho vận hành: trước khi đi tìm lỗi parser cho một triệu chứng tương tự (text bị lặp/garbled, thiếu node `can_cu`), hãy thử re-sync ép buộc lại trước.

Điều này cũng khiến `47/2014/QH13` trở thành document đầu tiên trong dự án đi trọn vẹn một lượt Stage A→B→C thật trong 1 lần gọi duy nhất — mọi lần xác minh Stage C trước đó (checkpoint tay của Giai đoạn 4 trên `06/2017/QĐ-TTg`, và cả 239 document của đợt backfill này) đều dùng script gọi tay bỏ qua DI của Nest, hoặc dùng shortcut `nodes/rebuild` chỉ tái sử dụng text đã lưu thay vì cào và OCR lại từ đầu.

---

## 7. Khuyến nghị / bước tiếp theo

1. **Điều tra xem lỗi lặp letterhead có rộng hơn 1 document này không.** `47/2014/QH13` chỉ bị phát hiện vì node `can_cu` của nó vừa vặn bị thiếu — một phiên bản nhẹ hơn của cùng lỗi (lặp ít lần hơn, chưa đủ đẩy phần mở đầu qua khỏi gate) có thể đang tồn tại âm thầm ở một số trong 238 document "sạch" còn lại, làm giảm *chất lượng* nội dung (chứ không phải sự hiện diện của nó) mà không bị phát hiện. Một lượt quét toàn corpus tìm pattern lặp dòng bất thường trong `raw_source.fullText` sẽ phát hiện được việc này nếu có.
2. **Chạy `PATCH /sync/refs/all`** để heal các reference dangling (trong số 2.214) nay có thể resolve được vì đợt backfill này vừa điền `document_reference` — theo đúng runbook scrape-pass của `CLAUDE.md` (§5), bước heal này thường chạy một lần sau một đợt như thế này và chưa được chạy như một phần của đợt đánh giá này.
3. **Coi 100 document có PDF đính kèm nhưng chưa từng OCR thành công (§3) là việc riêng cho Stage B.** Chưa xác định được nguyên nhân gốc trong đợt này (không có event log khả dụng trên máy này cho các citation đó) — đáng điều tra riêng trước khi mặc định chúng cần cùng cách xử lý retry-VLM như trường hợp ở §6.
4. **Dự trù thời gian thực tế khi mở rộng ra ngoài lát cắt test 239/399 document này.** Cả đợt mất khoảng 4.9 giờ thời gian xử lý Stage C cộng dồn (chưa tính lần tạm dừng giữa chừng), chủ yếu do các lệnh gọi LLM tuần tự cho từng unit Điều/Căn cứ (tới 64 unit cho document lớn nhất). Một đợt backfill quy mô sản xuất trên corpus thật nên tính toán theo tỷ lệ này, và tiếp tục dùng kỷ luật chia chunk + verify-rồi-tiếp-tục như đợt này.
5. **Tỷ lệ dangling 47.8% là đúng kỳ vọng, không phải lỗi** — chỉ nên đánh giá lại con số này sau khi corpus tăng đáng kể so với lát cắt 399-document chỉ-từ-vanban.chinhphu.vn hiện tại; so sánh chỉ số này với snapshot trước khi cào thêm document sẽ là một phép kiểm tra hồi quy hữu ích cho Stage D khi nó tồn tại.

---

## Tệp liên quan

- [`docs/plan/reference-extraction-plan.vi.md`](../plan/reference-extraction-plan.vi.md) — kế hoạch triển khai mà đợt backfill này hoàn tất (Giai đoạn 7)
- `server/src/reference-extraction/` — module Stage C (node-walker, prompt, parser, client Bifrost, bộ điều phối)
- `server/src/persistence/document-node.repository.ts` — `syncNodes()`, bước dựng lại cây của rebuild
- `server/src/sync/sync.service.ts` — `rebuildDocumentNodes()`, endpoint đợt backfill này dùng
- `server/src/crawl/chinhphu-crawl.service.ts` — `syncDocument()`, đường Stage A→B→C thật dùng cho lần re-sync có chủ đích ở §6
- Session memory `project_document_processor_vlm_nondeterminism` — phát hiện vận hành đã lưu từ §6
