# Báo cáo: Tổng quan pipeline — Stage A (cào), Stage B (document-processor), Stage C (trích xuất liên kết)

**Thời điểm báo cáo: 19/09/2026, 10:15 UTC.**

> **Bản tiếng Anh:** [2026-09-19-stage-abc-pipeline-overview.md](2026-09-19-stage-abc-pipeline-overview.md). Bản tiếng Anh là bản chính thức — ưu tiên bản đó nếu có sai khác.

Một bản tổng hợp ngắn, xuyên suốt 3 luồng, cho biết việc đánh giá hiện đang ở đâu — dựa trên các báo cáo chi tiết đã có sẵn trong thư mục này thay vì lặp lại nội dung của chúng. Điểm chính: các đợt đánh giá từ trước tới nay hầu như đều theo **từng luồng riêng lẻ** (hoặc gộp Stage A+B) — tính đến thời điểm viết báo cáo này, chỉ có đúng **1 document** từng đi trọn Stage A→B→C trong 1 lần chạy thật.

---

## 1. Tổng quan nhanh

| Luồng | Làm gì | Trạng thái đánh giá | Số liệu chính | Standalone hay full-chain? |
| --- | --- | --- | --- | --- |
| **A — cào** | Tìm + cào 1 citation từ vbpl.vn → congbao.chinhphu.vn → vanban.chinhphu.vn, lưu `document`/`document_node` | Đã đánh giá 2 lần, gộp chung với Stage B (đo tỷ lệ tìm/cào thành công, đo tỷ lệ OCR thành công riêng trong cùng lượt chạy) | 76/81 (94%) và 322/344 (94%) citation tìm+cào thành công qua 2 mẫu | Gộp với B ở cả 2 lượt |
| **B — document-processor** | OCR/VLM trích full text từ file PDF/DOC/RTF đính kèm dạng scan | Đã đánh giá chọn công cụ ở sandbox (trước khi triển khai thật); tỷ lệ thành công thật đo trong cả 2 lượt A+B trên; 1 lỗi non-determinism mới tìm thấy tuần này | 38/81 (47%) rồi 200/344 (58%) document *đã tìm thấy* đạt được full text OCR sạch; 2 lỗi pipeline thật đã tìm+sửa (đụng độ đồng thời PDFium, con dấu bị phân loại sai) | Gộp với A ở trên; các thử nghiệm công cụ ở sandbox là độc lập |
| **C — trích xuất liên kết** | Trích `document_reference` (has_basis, cites, amends, …) bằng LLM từ cây node của document | Đã đánh giá 1 lần, backfill toàn corpus (tuần này) | 239/239 document đã xử lý, 4.629 reference, tỷ lệ thành công pipeline/Gate-3 100% | Standalone — đọc `document.raw_source.fullText` đã có sẵn trong Postgres, không gọi lại Stage A/B mới cho 238/239 document |
| **Trọn A→B→C trong 1 lần** | Toàn bộ pipeline thật, 1 document | **Đúng 1 document** (`47/2014/QH13`), làm tình cờ trong lúc sửa 1 bất thường của Stage C | 281s đầu-cuối; kết quả sạch | Đi trọn chuỗi, nhưng n=1 |

---

## 2. Stage A — cào

Được đánh giá như phần tìm/cào của 2 báo cáo `document-processor-evaluation` (tier-1/tier-2, rồi tier-5/tier-6), không tách riêng — mỗi lượt chạy cào citation từ mẫu phân tầng, rồi đưa những gì tìm được sang Stage B. Tỷ lệ tìm+cào thành công (1 citation resolve ra được 1 document row thật, bất kể kết quả full text ra sao) luôn ở mức cao: **76/81 (94%)** ở mẫu đầu, **322/344 (94%)** ở mẫu sau, cả 2 đều qua cascade 3 nguồn (vbpl.vn → congbao.chinhphu.vn → vanban.chinhphu.vn).

**Giới hạn đã biết, đặc thù môi trường:** vbpl.vn (nguồn chính) không truy cập được từ môi trường đánh giá này — đã xác nhận qua cả HTTP thuần lẫn Playwright thật, do WAF chặn IP đi ra của môi trường này, không phải lỗi code. Vì vậy mọi citation ở cả 2 mẫu thực chất đều chỉ resolve qua congbao.chinhphu.vn/vanban.chinhphu.vn; nhánh vbpl.vn của cascade có tồn tại trong code nhưng chưa từng được đánh giá đầu-cuối thật từ môi trường này.

**1 lỗi thật liên quan Stage A đã tìm+sửa** (19/08/2026, tách biệt với 2 lượt đánh giá trên): lỗi parser document-node gây trùng path `document_node` trên các document có header Phụ lục lặp lại. Đã sửa kèm test hồi quy; đợt backfill toàn corpus cho ~636 document bị ảnh hưởng đã bắt đầu nhưng dừng giữa chừng (70/636, 11%) theo yêu cầu — **chưa được tiếp tục**, xem [`2026-08-05-phase0-duplicate-node-paths.md`](2026-08-05-phase0-duplicate-node-paths.md).

---

## 3. Stage B — document-processor (OCR/VLM)

**Chọn công cụ trước khi triển khai** (2 báo cáo sandbox, 14/08/2026, trước khi `document-processor` tồn tại như một service thật): so sánh `pdf-inspector`/`markitdown`/`MinerU`/`docling`+`EasyOCR`/`docling`+VLM cục bộ làm ứng viên OCR. Phát hiện chính dẫn tới thiết kế dựa-trên-VLM cuối cùng: độ chính xác OCR dấu tiếng Việt suy giảm mạnh theo mật độ bảng (Pearson r = -0,641 với đường EasyOCR), và một số công cụ có sẵn (MinerU, docling+RapidOCR) hóa ra về mặt kiến trúc không hỗ trợ được OCR tiếng Việt. Xem [`2026-08-14-extract-tool-resilience-summary.md`](2026-08-14-extract-tool-resilience-summary.md) và [`2026-08-14-text-extract-evaluation-summary.md`](2026-08-14-text-extract-evaluation-summary.md).

**Đánh giá pipeline thật** (gộp trong 2 lượt Stage A ở trên, vì 1 document chỉ tới được Stage B sau khi Stage A tìm ra nó): trong số document *đã tìm thấy*, **38/81 (47%)** rồi **200/344 (58%)** đạt `index_scope: 'full'` (text OCR thật + cây `document_node`). 2 lỗi thật đã tìm+sửa dọc đường:
- **Đụng độ render đồng thời của PDFium** — `pypdfium2` không an toàn khi truy cập đồng thời; gây crash 45/76 (59%) ở lượt đánh giá đầu, đã sửa, xác nhận lại 0 lỗi trên 1.772 lần render trang.
- **Phân loại sai con dấu** (3 trường hợp xác nhận) — tín hiệu tự-báo-cáo con dấu của VLM (`[[SEAL:...]]`) đọc nhầm khối chữ ký hoặc 1 vết mờ chỉ *nằm gần* tiêu đề thành `CONTENT`; đã sửa và xác nhận.

**Mới tuần này, phát hiện trong lúc backfill Stage C** (không nằm trong 2 lượt đánh giá trên): output OCR của VLM **không deterministic** giữa các lần chạy lặp lại trên cùng 1 file PDF. 1 document (`47/2014/QH13`) có khối letterhead lặp 291 lần ở 1 lần chạy (chôn vùi nội dung thật), rồi sạch trở lại (lặp 2 lần) ở lần re-sync tiếp theo mà không đổi gì trong code. Xem §6 của [`2026-09-19-stage-c-backfill-evaluation.md`](2026-09-19-stage-c-backfill-evaluation.md) và session memory `project_document_processor_vlm_nondeterminism`. **Chưa được điều tra ở quy mô corpus** — phát hiện được chỉ vì nó tình cờ đẩy 1 node `can_cu` ra ngoài phạm vi nhận diện; một phiên bản nhẹ hơn của cùng lỗi này có thể đang âm thầm làm giảm chất lượng text của các document khác mà không có triệu chứng nào lộ ra.

---

## 4. Stage C — trích xuất liên kết

Đã đánh giá 1 lần, tuần này, dưới dạng backfill toàn corpus thay vì đánh giá theo mẫu — toàn bộ 239 document `index_scope: 'full'` có sẵn trong stack `test-legal-agent` (tất cả đều có từ trước khi Stage C được triển khai) đã được xử lý qua `POST /sync/nodes/rebuild`. Chi tiết đầy đủ ở [`2026-09-19-stage-c-backfill-evaluation.md`](2026-09-19-stage-c-backfill-evaluation.md); kết quả chính:

- **239/239 document đã xử lý, 0 lỗi thật** (11 lần báo timeout phía client, cả 11 đều verify độc lập là thành công thật server-side).
- **4.629 dòng `document_reference`** đã trích, 100% qua đường LLM (0 dòng sót lại từ bộ trích xuất tất định đã xóa).
- **52.2% resolved / 47.8% dangling** — đúng kỳ vọng vì corpus chỉ là 1 lát cắt 399 document; `amends`/`repeals` có tỷ lệ dangling cao nhất (88–91%), vì chúng thường trỏ tới document cũ hơn mà corpus này chưa có.
- **~3.7% kết quả trích xuất có confidence ≤0.3** — 1 phần đuôi nhỏ đáng spot-check, không phải bằng chứng của vấn đề chất lượng mang tính hệ thống.

Khác với Stage A/B, đợt đánh giá này **không** chạm mạng hay chạy lại OCR cho 238/239 document — nó chỉ đọc `fullText` đã có sẵn trong Postgres. Trường hợp ngoại lệ duy nhất (`47/2014/QH13`, được re-sync qua đúng đường Stage A→B→C thật để sửa bất thường Stage B ở trên) vì vậy là document duy nhất, tính tới nay, mà cả 3 luồng thực sự được chạy cùng nhau trong 1 lượt thật.

---

## 5. Khoảng trống về độ phủ: đánh giá từng luồng, không phải đầu-cuối

Mọi đợt đánh giá tới nay nhiều nhất chỉ kiểm chứng 2 luồng cùng lúc (A+B), hoặc 1 luồng riêng lẻ (B ở sandbox, C ở đợt backfill tuần này) — chưa bao giờ là toàn bộ chuỗi đúng như traffic sản xuất sẽ chạy thật (1 citation hoàn toàn mới, được tìm mới, OCR mới, rồi mới trích reference). Lượt chạy A→B→C trọn vẹn duy nhất tồn tại (`47/2014/QH13`) xảy ra như tác dụng phụ của việc debug 1 lỗi Stage B, không phải một bài test tích hợp có chủ đích, và cỡ mẫu của nó là 1.

Điều này quan trọng vì mỗi luồng khi đánh giá đều ngầm giả định đầu vào từ luồng trước là đại diện — đợt backfill của Stage C chạy hoàn toàn từ `fullText` đã OCR sẵn, nên sẽ không bắt được lỗi (nếu có) trong cách 1 kết quả Stage B *mới tinh* chảy vào node-walker của Stage C (ví dụ vấn đề thời điểm/thứ tự trong việc tự động chain Stage C ngay sau Stage B bên trong `chinhphu-crawl.service.ts`/`crawl.service.ts` — thứ mà 1 đợt backfill-từ-dữ-liệu-đã-lưu không thể kiểm chứng được).

---

## 6. Khuyến nghị

1. **Chạy 1 đợt đánh giá tích hợp A→B→C thật, theo mẫu** — 1 batch citation hoàn toàn mới (chưa có trong Postgres), đi qua đúng đường `POST /crawl/citation` đầy đủ, để kiểm chứng hành vi tự động chain Stage C sau Stage B trong điều kiện thật, không chỉ đường replay-từ-storage mà đợt backfill tuần này đã kiểm chứng.
2. **Điều tra lỗi non-determinism của Stage B (§3) ở quy mô corpus**, không chỉ dừng ở 1 document tình cờ lộ ra — quét toàn bộ 399 document hiện có tìm pattern lặp dòng bất thường trong `raw_source.fullText` sẽ cho biết đây là hiếm gặp hay mang tính hệ thống.
3. **Tiếp tục hoặc dứt khoát hạ ưu tiên đợt backfill trùng-path của Stage A** (70/636, §2) — đã tạm dừng từ 05/08/2026 mà chưa có quyết định nào được ghi lại theo hướng nào cả.
4. **Chạy lại nhánh vbpl.vn của Stage A từ 1 môi trường không bị WAF chặn**, ít nhất 1 lần — mọi đợt đánh giá tới nay chỉ mới kiểm chứng đường fallback congbao/vanban, chưa bao giờ kiểm chứng hành vi cào+OCR của chính nguồn chính.

---

## Tệp liên quan

- [`2026-09-05-document-processor-evaluation.md`](2026-09-05-document-processor-evaluation.md) / [.vi.md](2026-09-05-document-processor-evaluation.vi.md) — Stage A+B, mẫu tier-1/tier-2
- [`2026-09-10-document-processor-evaluation.md`](2026-09-10-document-processor-evaluation.md) / [.vi.md](2026-09-10-document-processor-evaluation.vi.md) — Stage A+B, mẫu tier-5/tier-6
- [`2026-08-14-extract-tool-resilience-summary.md`](2026-08-14-extract-tool-resilience-summary.md), [`2026-08-14-text-extract-evaluation-summary.md`](2026-08-14-text-extract-evaluation-summary.md) — Stage B, chọn công cụ trước khi triển khai (sandbox)
- [`2026-08-05-phase0-duplicate-node-paths.md`](2026-08-05-phase0-duplicate-node-paths.md) — lỗi parser liên quan Stage A + backfill dở dang
- [`2026-09-19-stage-c-backfill-evaluation.md`](2026-09-19-stage-c-backfill-evaluation.md) — Stage C, backfill toàn corpus + phát hiện non-determinism của Stage B
