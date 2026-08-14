# Báo cáo: Thư mục sandbox `extract-tool-resilience` — tổng hợp bốn công cụ trích xuất

**Thời điểm báo cáo: 2026-08-14, 16:29 (UTC+7) / 09:29 UTC.**

> **Bản tiếng Anh:** [2026-08-14-extract-tool-resilience-summary.md](2026-08-14-extract-tool-resilience-summary.md). Bản tiếng Anh là bản gốc chính thức — ưu tiên bản đó nếu hai bản khác nhau. Đánh số mục (§) khớp 1:1 giữa hai bản.

Đây là bản tóm tắt hướng-quyết-định của `sandbox/extract-tool-resilience/` — bốn báo cáo riêng theo từng công cụ, kiểm tra lại các khuyến nghị của pipeline trích xuất từ đánh giá trước đó (`sandbox/text-extract-evaluation/REPORT.md`) ở quy mô thực tế, vì mẫu thử của đánh giá đầu tiên đó nhỏ và mang tính cơ hội (một vài tài liệu cho mỗi công cụ, chỉ một tài liệu duy nhất cho `.docx`). Chi tiết kỹ thuật đầy đủ, phương pháp, và bằng chứng cho từng nhận định dưới đây đã có sẵn trong báo cáo riêng của từng công cụ (liên kết ở §6) — tài liệu này tồn tại để không cần đọc hết cả bốn báo cáo mới nắm được bức tranh tổng thể.

---

## 1. Tổng quan nhanh

| Công cụ | Vai trò được kiểm tra | Độ ổn định | Phát hiện chính | Kết luận |
| --- | --- | --- | --- | --- |
| pdf-inspector | Bộ định tuyến / trích xuất không-OCR | 100/100 tài liệu, 0 lỗi crash | 31% tài liệu số hóa sạch bị render thành bảng giả, sai lệch trên văn xuôi bình thường | ✅ Giữ làm bộ định tuyến mặc định — nhưng coi đầu ra bảng của nó là chưa được kiểm chứng |
| markitdown | Trích xuất `.docx` | 60/60 tài liệu, 0 lỗi crash | Văn bản/dấu tiếng Việt chính xác xuyên suốt, nhưng 97% nguồn cung `.docx` thật của dự án có toàn bộ thân văn bản bị nhốt trong một ô bảng (do quy ước soạn thảo nguồn) | ✅ Chính xác ở cấp ký tự — cần một bước tiền xử lý riêng trước khi đưa vào parser cấu trúc |
| docling + EasyOCR(vi) | OCR dự phòng (PDF quét) | 909/909 trang, 2 lần crash hạ tầng đã tự phục hồi | Độ chính xác dấu tiếng Việt sập theo mật độ bảng tăng (Pearson r = -0,641); 34% mẫu nhiều bảng suy giảm nặng, 1 thất bại hoàn toàn | ✅ Vẫn là lựa chọn mặc định đáng tin cho nội dung quét — cần cổng lọc thêm cho trang nhiều bảng |
| docling + VLM cục bộ | Ứng viên thay thế OCR dự phòng (thăm dò) | 47/50 tài liệu hoàn tất | Phiên âm văn bản thuần + parser sản xuất sẵn có khôi phục cấu trúc sạch sẽ (0 ngoại lệ) — nhưng phát hiện một khoảng trống parser thật làm mất âm thầm toàn bộ thân một nghị quyết | 🟡 Có triển vọng, chưa sẵn sàng cho sản xuất — ba rủi ro còn mở chưa khép lại |

---

## 2. Vì sao có sandbox này

Đánh giá trước đó đã chọn một công cụ mặc định cho mỗi định dạng/điều kiện (pdf-inspector cho văn bản số hóa sạch, markitdown cho `.docx`, docling + EasyOCR(vi) cho trang quét) nhưng đã gắn cờ nhiều lựa chọn trong số đó là chưa được kiểm tra đủ — xử lý bảng chỉ kiểm tra trên 4 tài liệu, `.docx` chỉ kiểm tra trên 1 tài liệu, độ chính xác OCR chưa từng được kiểm tra với nội dung thật sự nhiều bảng. Sandbox này chạy lại từng khuyến nghị trên một mẫu lớn hơn nhiều, được phân tầng có chủ đích hơn (100 tài liệu, 60 tài liệu, 909 trang, 909 trang tương ứng) để xem kết luận nào còn đứng vững và kết luận nào không. Nó cũng mở ra một câu hỏi mới mà đánh giá trước chưa từng đặt ra: liệu một VLM tự triển khai có thể thay thế hoặc bổ sung cho phương án dự phòng EasyOCR hay không.

---

## 3. Tóm tắt theo từng công cụ

**pdf-inspector — bộ định tuyến đáng tin, bảng không đáng tin.** 100/100 tài liệu được xử lý không lỗi crash, và toàn bộ 20 tài liệu đã phân loại trước là quét được định tuyến đúng sang "cần OCR" mà không sinh nội dung bịa — khuyến nghị cốt lõi của đánh giá trước vẫn đứng vững. Nhưng rủi ro bảng-dương-tính-giả trông như một trường hợp biên hẹp ở n=4 hóa ra ảnh hưởng đến khoảng **1 trên 3** tài liệu số hóa sạch ở n=71 (sau khi loại bỏ 9 file trùng lặp phát hiện dọc đường): văn xuôi bình thường bị render thành bảng pipe-table sai lệch, đôi khi cắt đôi từ giữa âm tiết. Cách giảm thiểu hiện có (`is_complex_layout`) vẫn bắt được phần lớn trường hợp (21/22) nhưng có một phản ví dụ đã xác nhận, nên không phải là một cổng lọc hoàn chỉnh tự thân.

**markitdown — chính xác nhưng bị kẹt về cấu trúc.** Toàn bộ 60 tài liệu `.docx` thật có trên vanban.chinhphu.vn được chuyển đổi sạch với dấu tiếng Việt chính xác xuyên suốt (không có bước OCR, không có rủi ro nhận dạng ký tự). Nhưng 58 trong 60 tài liệu (97%) — gần như toàn bộ thuộc một lô transcript từ năm 1975 — có toàn bộ thân văn bản, mọi mệnh đề `Điều`/`Khoản`, bị gộp vào một ô bảng markdown duy nhất thành một dòng liên tục. Đây là một quy ước soạn thảo của tài liệu nguồn, không phải lỗi của markitdown (2 tài liệu hiện đại trong mẫu không gặp vấn đề này) — nhưng nó có nghĩa là đầu ra thô của markitdown không dùng được cho parser cấu trúc dựa-trên-dòng của dự án đối với gần như toàn bộ nguồn cung `.docx` thật của kho ngữ liệu này, trừ khi có một bước "gỡ" riêng trước.

**docling + EasyOCR(vi) — đáng tin nhưng độ chính xác suy giảm theo mật độ bảng.** Toàn bộ 909 trang trên 50 tài liệu quét nhiều bảng cuối cùng đều hoàn tất với 0 lỗi OCR ở cấp từng trang (có hai lần crash toàn bộ process pool nhưng đã phục hồi hoàn toàn nhờ checkpoint, không mất dữ liệu). Phát hiện chính: mật độ bảng dự đoán mạnh sự thất bại của dấu tiếng Việt (Pearson r = -0,641) — 34% mẫu rơi xuống dưới 40-60% mật độ dấu khỏe mạnh, 16% thất bại gần như toàn bộ, và một tài liệu 163 trang mất sạch dấu trên toàn bộ file. *Cấu trúc* bảng được nắm bắt đúng bất kể mật độ; *nội dung* bảng — giá trị ô, nhãn dòng — suy giảm và đôi khi trống hẳn khi số cột/mật độ tăng. Đây là chính cấu hình mà đánh giá trước đã khuyến nghị; nó vẫn hoàn tất đáng tin cậy, nhưng đảm bảo về độ chính xác của nó không mở rộng sang nội dung dạng bảng dày đặc như mẫu trước đó (thiên về văn xuôi) từng ngụ ý.

**docling + VLM cục bộ — ứng viên thăm dò có triển vọng, chưa khép lại.** Một pipeline thăm dò xây dựng trên cùng mẫu 50 tài liệu/909 trang: thay vì yêu cầu VLM tạo ra Markdown/HTML có cấu trúc theo từng trang (vốn thất bại do sự không nhất quán khi gắn thẻ độc lập theo từng trang), nó yêu cầu mô hình phiên âm thành văn bản thuần và giao toàn bộ việc khôi phục cấu trúc cho `document-node.parser.ts` — parser sản xuất sẵn có, đã được hiệu chỉnh. Điều này được kiểm chứng sạch sẽ ở quy mô lớn — 47 trong 50 tài liệu hoàn tất, cả 47 đều phân tích được với 0 ngoại lệ, khôi phục 331 Điều / 1.115 Khoản / 554 Điểm / 144 Phụ lục với dấu tiếng Việt sạch xuyên suốt (một tương phản thật sự so với hiện tượng sập dấu do bảng của EasyOCR). Để đạt được điều này cần sửa một khoảng trống bộ lọc nội dung của mô hình cloud, một điểm kỳ quặc về ngân sách token của mô hình reasoning, một lỗi xuất bảng của docling, hai lỗi phiên âm trang, và một lỗi trong parser sản xuất (nay đã sửa). Nó cũng phát hiện một khoảng trống parser thứ hai, nghiêm trọng hơn — một Nghị quyết thật có toàn bộ thân bài nằm ngoài mọi vỏ bọc `Điều` bị mất âm thầm, 319 trong 565 dòng không được giữ lại mà không có ngoại lệ nào được ném ra — chưa được sửa, được gắn cờ như một điểm cần quyết định. 3 trong 50 tài liệu (đều là tài liệu quyết toán ngân sách) thất bại hoàn toàn do timeout, cộng thêm một tài liệu thứ 4 có hành vi thất bại/thành công không xác định. Độ chính xác số hiệu văn bản và độ chính xác nội dung bảng chưa từng được kiểm chứng lại ở cấu hình cuối cùng hay ở quy mô lớn.

---

## 4. Chủ đề lặp lại: mật độ bảng là rủi ro của kho ngữ liệu, không phải điểm yếu riêng của một công cụ

Tín hiệu xuyên suốt mạnh nhất trên cả bốn báo cáo là **nội dung bảng dày đặc chính là nơi đảm bảo về độ ổn định hoặc độ chính xác của mọi công cụ đều suy yếu**, theo một cách khác nhau mỗi lần: các bảng dương-tính-giả của pdf-inspector, hiện tượng sập dấu của EasyOCR, và các timeout yêu cầu của pipeline VLM đều tương quan với cùng một đặc điểm nền tảng của kho ngữ liệu (đã xác nhận độc lập qua công cụ đo mật độ lưới bảng bằng OpenCV, `scripts/detect_table_gridlines.py`, được xây dựng trong đánh giá EasyOCR và tái sử dụng để phân tích thất bại của VLM). Đây là một đặc tính của chính các tài liệu nguồn — bảng ngân sách/thuế/phụ lục — không phải một khiếm khuyết riêng của bất kỳ cách tiếp cận trích xuất nào, và bất kỳ quyết định pipeline sản xuất nào cũng nên định tuyến hoặc lọc nội dung nhiều bảng khác đi, thay vì giả định cách sửa của một công cụ sẽ áp dụng chung cho nó.

---

## 5. Các phát hiện khác dọc đường

- **Khoảng trống chất lượng dữ liệu của kho ngữ liệu** (phát hiện qua lấy mẫu của pdf-inspector): 9 trong 100 file lấy mẫu là các bản sao byte-giống-hệt nhau nằm dưới các mục `laws/manifest.json` riêng biệt với slug tự sinh khác nhau — manifest hiện chưa khử trùng lặp theo nội dung.
- **Hai lỗi thật trong parser sản xuất được tìm thấy trong quá trình đánh giá VLM**, độc lập với bản thân công việc VLM và áp dụng cho bất kỳ văn bản nào parser này từng xử lý (kể cả các lần scrape thật từ vbpl.vn): một khối chữ ký mở đầu trực tiếp bằng dòng tiêu đề đứng riêng (không có tiền tố `TM./KT./THAY MẶT`) bị hấp thụ âm thầm vào Khoản trước đó — **đã sửa** (`SIGNATURE_TITLE_PATTERN`, đã có test hồi quy). Một Nghị quyết có toàn bộ thân bài nằm dưới `"QUYẾT NGHỊ:"` mà không có vỏ bọc `Điều` nào làm mất toàn bộ nội dung đó một cách âm thầm — **đã phát hiện, chưa sửa**, được gắn cờ như một điểm cần quyết định ở §6.

---

## 6. Khuyến nghị / bước tiếp theo

1. **Coi đầu ra bảng của pdf-inspector là chưa được kiểm chứng theo mặc định**, không chỉ khi `is_complex_layout` được bật — tỷ lệ dương-tính-giả (~31%) quá cao để tin tưởng vô điều kiện, và bản thân cờ đó không phải một cổng lọc hoàn chỉnh.
2. **Xây dựng bước tiền xử lý gỡ-ô-bảng cho `.docx`** trước khi coi đầu ra của markitdown là sẵn sàng cho parser đối với kho ngữ liệu này — nếu không có nó, 97% nguồn cung `.docx` thật sẽ không tạo ra cấu trúc dùng được.
3. **Thêm một cổng lọc mật độ bảng trước EasyOCR** (`detect_table_gridlines.py` đã là một tín hiệu tiền-OCR rẻ, đã được kiểm chứng) và định tuyến các trang bị gắn cờ để kiểm tra thêm, thay vì tin tưởng đầu ra dấu tiếng Việt/nội dung bảng ở cùng mức độ tin cậy như các trang văn xuôi.
4. **Quyết định có tiếp tục theo đuổi pipeline VLM cục bộ hay không** trước khi cam kết đưa vào sản xuất — cần kiểm chứng độ chính xác số hiệu văn bản ở quy mô lớn, kiểm tra trực tiếp nội dung bảng, giải quyết (hoặc ít nhất khảo sát mức độ phổ biến trong kho ngữ liệu vbpl.vn rộng hơn) khoảng trống parser đối với nghị quyết không cấu trúc theo Điều, và truy tìm nguyên nhân gốc của 3 thất bại timeout dai dẳng theo từng tài liệu.
5. **Sửa khoảng trống parser đối với nghị quyết không cấu trúc theo Điều** trong `document-node.parser.ts` — đây là một giới hạn thật, mang tính tổng quát của parser (không riêng gì VLM), sẽ ảnh hưởng đến bất kỳ tài liệu nào được scrape đúng cách có cùng dạng Nghị quyết này, kể cả những tài liệu được nạp qua đường crawl vbpl.vn thông thường.

---

## Files

- [../../sandbox/extract-tool-resilience/PDF_INSPECTOR_REPORT.vi.md](../../sandbox/extract-tool-resilience/PDF_INSPECTOR_REPORT.vi.md) — báo cáo đầy đủ về pdf-inspector
- [../../sandbox/extract-tool-resilience/MARKITDOWN_REPORT.vi.md](../../sandbox/extract-tool-resilience/MARKITDOWN_REPORT.vi.md) — báo cáo đầy đủ về markitdown
- [../../sandbox/extract-tool-resilience/DOCLING_REPORT.vi.md](../../sandbox/extract-tool-resilience/DOCLING_REPORT.vi.md) — báo cáo đầy đủ về docling + EasyOCR(vi)
- [../../sandbox/extract-tool-resilience/DOCLING_VLM_REPORT.vi.md](../../sandbox/extract-tool-resilience/DOCLING_VLM_REPORT.vi.md) — báo cáo đầy đủ về docling + VLM cục bộ
- Mỗi báo cáo trên đều có bản tiếng Anh (không có hậu tố `.vi`) trong cùng thư mục.
