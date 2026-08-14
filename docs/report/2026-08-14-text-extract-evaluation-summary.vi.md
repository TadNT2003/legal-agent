# Báo cáo: Thư mục sandbox `text-extract-evaluation` — tổng hợp bốn công cụ trích xuất

**Thời điểm báo cáo: 2026-08-14, 16:48 (UTC+7) / 09:48 UTC.**

> **Bản tiếng Anh:** [2026-08-14-text-extract-evaluation-summary.md](2026-08-14-text-extract-evaluation-summary.md). Bản tiếng Anh là bản gốc chính thức — ưu tiên bản đó nếu hai bản khác nhau. Đánh số mục (§) khớp 1:1 giữa hai bản.

Đây là bản tóm tắt hướng-quyết-định của `sandbox/text-extract-evaluation/` — đánh giá gốc đầu tiên về bốn công cụ chuyển đổi PDF/DOCX/RTF/DOC → Markdown ứng viên (docling, markitdown, pdf-inspector, MinerU) cho đề xuất pipeline dự phòng chinhphu.vn+OCR, chạy trên 56 tài liệu thật từ `laws/`. Đây là sandbox **đầu tiên** trong hai sandbox đánh giá công cụ trích xuất: các khuyến nghị của nó sau này được kiểm tra lại ở quy mô lớn hơn nhiều trong `sandbox/extract-tool-resilience/` (xem §5 và [2026-08-14-extract-tool-resilience-summary.vi.md](2026-08-14-extract-tool-resilience-summary.vi.md)). Chi tiết kỹ thuật đầy đủ, phương pháp, và bằng chứng cho từng nhận định dưới đây đã có sẵn trong `sandbox/text-extract-evaluation/REPORT.vi.md` (liên kết ở §6) — tài liệu này tồn tại để không cần đọc hết báo cáo đó mới nắm được bức tranh tổng thể.

---

## 1. Tổng quan nhanh

| Mục | Vai trò | OCR tiếng Việt | Độ ổn định | Kết luận |
| --- | --- | --- | --- | --- |
| pdf-inspector | Bộ định tuyến / chính cho nội dung không cần OCR | N/A — không bao giờ chạy OCR | 0 thất bại trên 52 lần thử | ✅ Khuyến nghị làm bộ định tuyến chính |
| markitdown | Trích xuất `.docx` | N/A — không bao giờ chạy OCR | 0 crash trên 56 lần thử, nhưng 2 kiểu thất bại âm thầm | ✅ Khuyến nghị làm công cụ chính chỉ cho `.docx` |
| MinerU | Công cụ chuyển đổi có khả năng OCR | Hỏng, không có đường sửa (enum ngôn ngữ cố định cứng, không thể thay engine OCR) | 14/14 (100%) hoàn tất, 0 crash | ❌ Không khuyến nghị — đáng tin nhưng không thể sửa OCR tiếng Việt về mặt kiến trúc |
| docling (mặc định, RapidOCR) | Công cụ chuyển đổi có khả năng OCR | Hỏng (RapidOCR không có tiếng Việt trong danh sách ngôn ngữ) | 5/14 (36%) mất nội dung, 3/14 (21%) mất >50% một cách âm thầm | ❌ Không khuyến nghị dùng riêng — nhanh nhưng không đáng tin một cách âm thầm |
| docling + EasyOCR(vi), toàn tài liệu | Thử nghiệm OCR dự phòng | Đã sửa — dấu đúng | Crash (`std::bad_alloc`) trên tài liệu duy nhất đã thử | ❌ Ngõ cụt như đã kiểm tra |
| docling + EasyOCR(vi), từng trang | OCR dự phòng | Đã sửa — dấu đúng, còn một lỗi thứ tự từ chưa giải quyết | 295/295 trang hoàn tất trên 11 tài liệu, 0 crash | ✅ Khuyến nghị làm phương án OCR dự phòng |

**Kết luận cốt lõi tại thời điểm đó:** kho ngữ liệu này 92%+ là PDF tiếng Việt đã quét, nên "có tạo ra văn bản tiếng Việt đúng và thật sự hoàn tất hay không" là trục quyết định — và chỉ docling + EasyOCR(vi), chạy từng trang, vượt qua cả hai ngưỡng đó. pdf-inspector và markitdown không cạnh tranh cho vai trò đó; chúng sở hữu phần nhỏ hơn của các tài liệu không cần OCR chút nào.

---

## 2. Sandbox này kiểm tra gì và vì sao

Đề xuất dự phòng chinhphu.vn+OCR cần một công cụ chuyển đổi cho bất kỳ nội dung nào chưa được đường crawl vbpl.vn chính bao phủ. Bốn công cụ được kiểm tra trên 56 tài liệu (6 chọn tay để đa dạng định dạng, 50 lấy mẫu riêng để kiểm tra độ sâu PDF). Phát hiện có hệ quả lớn nhất không phải về một công cụ cụ thể nào — mà về chính kho ngữ liệu: 92,2% mẫu PDF hợp lệ trả về "quét toàn bộ", và năm ban hành không dự đoán được điều đó (một luật ban hành 2025 bị quét y hệt như một luật 2013). Vì dấu tiếng Việt mang ý nghĩa ngữ pháp then chốt (`ma`/`má`/`mà`/`mã`/`mạ` là năm từ khác nhau), một công cụ hoàn tất đáng tin cậy nhưng cho ra dấu sai thực chất không hữu ích hơn một công cụ không đáng tin cậy — cả hai đều không khởi động được cho trường hợp chủ đạo của kho ngữ liệu này.

---

## 3. Tóm tắt theo từng công cụ

**pdf-inspector — miễn phí, đáng tin, đúng đắn từ chối đoán mò.** 0 thất bại trên 52 lần thử, dưới 100ms mỗi tài liệu, và nó phát hiện đúng "cần OCR" rồi trả về rỗng thay vì bịa nội dung. Một rủi ro thật đã tìm thấy ngay ở quy mô nhỏ này: bộ phát hiện bảng theo kinh nghiệm của nó tạo ra một bảng sai lệch, lộn xộn trên văn xuôi hai cột thông thường trong một tài liệu — nhưng cờ `is_complex_layout` mà nó đã tính sẵn tương quan 4/4 với các trường hợp có hiện tượng sai lệch, cho một tín hiệu lọc miễn phí.

**markitdown — chính xác cho `.docx`, hỏng ở mọi thứ khác nó chạm vào.** 0 crash trên toàn bộ 56 lần thử, nhưng có hai kiểu thất bại âm thầm: PDF quét trả về `status: ok` với 0 ký tự và không có lỗi, và đầu vào RTF (cả một mẫu `.rtf` thật lẫn một file bị gắn sai đuôi) bị đổ ra dưới dạng mã điều khiển thô, chưa phân tích `{\rtf1\ansi...}` được báo cáo như đã trích xuất thành công. Thu hẹp phạm vi xuống chỉ còn `.docx`, nơi nó chính xác và nhanh ở mọi lần kiểm tra.

**MinerU — công cụ OCR đáng tin nhất đã kiểm tra, và dù sao cũng là ngõ cụt.** 14/14 tài liệu hoàn tất không crash, kể cả file 65 trang — thực sự là công cụ OCR mặc định mạnh mẽ nhất đã kiểm tra. Nhưng hỗ trợ tiếng Việt của nó hỏng theo đúng cách docling mặc định hỏng (dấu bị tước nặng), và đã xác nhận bằng cách đọc mã nguồn, không có đường nào để sửa: bộ chọn ngôn ngữ là một enum 12 giá trị cố định cứng không có lựa chọn tiếng Việt và không có điểm mở rộng để thay engine OCR, khác với các tùy chọn `EasyOcrOptions`/`RapidOcrOptions`/`TesseractOcrOptions` thật sự có thể cắm-thay của docling.

**docling (mặc định) — nhanh nhưng âm thầm làm mất nội dung.** Backend RapidOCR đi kèm không có hỗ trợ tiếng Việt thật sự (đã thử các tùy chọn ngôn ngữ `chinese`/`latin`/`en`, cả ba đều tước dấu nặng nề). Tệ hơn: nó crash (`std::bad_alloc`) trên các tài liệu quét vượt quá khoảng 14-15 trang, và crash đó **âm thầm** — nó vẫn báo `status: ok`, vẫn ghi file `.md`, không có dấu hiệu nào cho biết cả loạt trang đã bị bỏ. Một tài liệu 46 trang mất toàn bộ trang 14-46 (26.371 ký tự thu được so với 97.394 từ cùng file qua MinerU) mà không có bất kỳ dấu hiệu lỗi nào — kiểu thất bại nguy hiểm nhất tìm thấy trong đánh giá này, vì nó trông y hệt như thành công.

**docling + EasyOCR(vi), toàn tài liệu — sửa được dấu, làm crash tệ hơn.** Thay EasyOCR vào chỗ RapidOCR sửa được độ chính xác ký tự tiếng Việt (xác nhận dấu đúng trên các trang đã hoàn tất) nhưng crash trên tài liệu 15 trang duy nhất đã thử, không cho ra kết quả dùng được nào. Là một ngõ cụt như đã kiểm tra.

**docling + EasyOCR(vi), từng trang — phương án OCR dự phòng được khuyến nghị.** Chia mỗi tài liệu thành các lệnh gọi `.convert()` tuần tự từng trang một (thay vì một lệnh gọi cho cả tài liệu) sửa hoàn toàn lỗi crash: 295/295 trang hoàn tất trên toàn bộ tập con 11 tài liệu/295 trang, kể cả hai tài liệu từng crash cụ thể dưới docling mặc định. Dấu vẫn đúng. Một lỗi vẫn còn tồn đọng: từ bị dịch chuyển ra cuối dòng khi một câu ngắt giữa dòng tại ranh giới trang — một lỗi thứ tự đọc, không phải lỗi nhận dạng ký tự, xác nhận không đổi ở quy mô lớn hơn.

---

## 4. Các phát hiện xuyên suốt, bất kể chọn công cụ nào

- **Kho ngữ liệu chủ yếu là quét, không phải số hóa gốc**, và đây là một sự thật về kho ngữ liệu, không phải hiện tượng do lấy mẫu — 47/51 phân loại PDF hợp lệ (92,2%) là quét toàn bộ.
- **37% kho ngữ liệu `laws/` hiện có (`.doc` + `.rtf`) không được công cụ nào đã kiểm tra xử lý.** Một bước tiền chuyển đổi bằng LibreOffice headless là điều kiện tiên quyết bất kể công cụ OCR/trích xuất nào được chọn sau đó — chưa được cài đặt hay kiểm tra trong đánh giá này.
- **`document-node.parser.ts` không tương thích với đầu ra Markdown của mọi công cụ, theo cùng một cách.** Đây là một parser văn bản thuần dựa-trên-dòng, kỳ vọng một dòng thô bắt đầu đúng nghĩa đen bằng `"Điều"`/`"Chương"`; mọi công cụ đã kiểm tra đều thêm tiền tố `#`/`##` vào tiêu đề thay vào đó. Một bộ điều hợp tiền xử lý (bỏ `#+\s*` ở đầu dòng) là bắt buộc bất kể công cụ nào thắng — không phải yếu tố phân biệt giữa chúng.
- **Một lỗi chất lượng dữ liệu của kho ngữ liệu**: một file (`43/2005/QH11`) được gắn nhãn `.pdf` nhưng thực chất là nội dung RTF thô — bộ dò của pdf-inspector nhận nhầm là JSON, markitdown nhận dạng đúng là RTF nhưng sau đó gặp chính bộ xử lý RTF hỏng của nó.
- **Một kiểu thất bại thứ ba ngoài sạch/quét**: `74/2022/QH15` được pdf-inspector phân loại "quét toàn bộ", nhưng có một lớp văn bản nhúng sẵn đã bị tước dấu từ một lượt OCR chất lượng thấp trước đó — có mặt nhưng không dùng được, vô hình với một kiểm tra ngây thơ kiểu "có văn bản không?", và là thứ mà một công cụ tin tưởng bất kỳ lớp văn bản có sẵn nào (markitdown) sẽ âm thầm lập chỉ mục y nguyên.

---

## 5. Theo dõi tiếp: các khuyến nghị này sau đó được kiểm tra lại ở quy mô thực tế

Chính đánh giá này thừa nhận mẫu thử của nó nhỏ và mang tính cơ hội (kiểm tra hiện tượng sai lệch bảng chỉ trên 4 tài liệu, `.docx` chỉ kiểm tra trên 1 tài liệu). `sandbox/extract-tool-resilience/` đã chạy lại từng khuyến nghị ở quy mô lớn hơn nhiều — xem [2026-08-14-extract-tool-resilience-summary.vi.md](2026-08-14-extract-tool-resilience-summary.vi.md) để có bức tranh đầy đủ. Điểm nổi bật về những gì đã thay đổi:

- **Khuyến nghị định tuyến của pdf-inspector vẫn đứng vững**, nhưng tỷ lệ bảng-dương-tính-giả mà đánh giá này gắn cờ là rủi ro hẹp (4/4 ở n=4) hóa ra ảnh hưởng đến khoảng **1 trên 3** tài liệu số hóa sạch ở n=71 — một cái giá lớn hơn nhiều so với mẫu nhỏ của báo cáo này gợi ý.
- **Khuyến nghị `.docx`-chỉ của markitdown vẫn đứng vững về độ chính xác**, nhưng một vấn đề cấu trúc mới xuất hiện ở quy mô lớn: 97% nguồn cung `.docx` thật của dự án có toàn bộ thân văn bản bị nhốt trong một ô bảng duy nhất (do quy ước soạn thảo nguồn, không phải lỗi markitdown) — không thấy được trong bài kiểm tra một-tài-liệu của đánh giá này.
- **Khuyến nghị docling + EasyOCR(vi) từng trang vẫn đứng vững**, và có thêm một phát hiện nghiêm trọng mới mà mẫu nhỏ hơn, ít bảng dày đặc hơn của đánh giá này chưa từng thấy: mật độ bảng dự đoán mạnh sự thất bại của dấu tiếng Việt (Pearson r = -0,641) trên các tài liệu thật sự nhiều bảng.
- **Một ứng viên mới chưa được xem xét ở đây** — một pipeline VLM tự triển khai dùng phiên âm văn bản thuần cộng với parser cấu trúc sẵn có của dự án — đã được thăm dò sau đó như một phương án thay thế khả dĩ cho phương án dự phòng EasyOCR.

---

## 6. Khuyến nghị (như đã đưa ra ban đầu)

1. **pdf-inspector làm bộ định tuyến chính** cho bất kỳ nội dung nào không cần OCR — luôn phân loại trước; tin tưởng trực tiếp đầu ra markdown của nó khi `pages_needing_ocr == 0` và `is_complex_layout == false`; không tin tưởng mù quáng đầu ra bảng khi `is_complex_layout == true`.
2. **markitdown làm công cụ chính chỉ cho `.docx`** — các kiểu thất bại trên PDF quét và RTF loại nó khỏi mọi vai trò khác.
3. **docling + EasyOCR(`lang='vi'`), từng trang, làm phương án OCR dự phòng** cho bất kỳ nội dung nào cần nó. Lỗi thứ tự từ còn tồn đọng có hai cách sửa rẻ, chưa thử, đáng thử trước khi viết bất kỳ thứ gì tùy chỉnh: thay bằng `TesseractOcrOptions`, hoặc sắp xếp lại các phần tử văn bản theo vị trí bounding-box trước khi gọi `export_to_markdown()`.
4. **Cài đặt và kiểm chứng chuyển đổi LibreOffice headless** (`soffice --headless --convert-to docx`) cho 37% kho ngữ liệu (`.doc`/`.rtf`) mà không công cụ nào xử lý được — chạy như một tiến trình lắng nghe thường trực, không phải khởi tạo mới cho từng file, và kiểm chứng cụ thể trên các tài liệu mã hóa TCVN3/VNI cũ của kho ngữ liệu này trước khi tin tưởng.
5. **Xây dựng bộ điều hợp bỏ tiền tố tiêu đề Markdown** cho `document-node.parser.ts` trước khi nó có thể tiêu thụ đầu ra từ bất kỳ công cụ nào trong số này — bắt buộc bất kể công cụ nào được chọn.

---

## Files

- [../../sandbox/text-extract-evaluation/REPORT.md](../../sandbox/text-extract-evaluation/REPORT.md) — báo cáo đánh giá đầy đủ (tiếng Anh)
- [../../sandbox/text-extract-evaluation/REPORT.vi.md](../../sandbox/text-extract-evaluation/REPORT.vi.md) — bản tiếng Việt
- [2026-08-14-extract-tool-resilience-summary.vi.md](2026-08-14-extract-tool-resilience-summary.vi.md) — bản tóm tắt của lượt đánh giá lại ở quy mô lớn hơn, theo sau đánh giá này
