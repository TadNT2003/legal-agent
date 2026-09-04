# Stage A: thiết kế cuối cùng của pipeline cào dữ liệu văn bản pháp luật

**Trạng thái: thiết kế đã chốt.** Đây là bản tổng hợp mọi quyết định đã đưa ra
xuyên suốt `docs/Một số câu hỏi về luồng xử lí văn b.txt`, 2 diagram của
pipeline (`docs/proposal/Pipeline cào dữ liệu văn bản pháp luật.jpg`,
`docs/proposal/Luồng xử lí văn bản.jpg`), 2 proposal đánh giá nguồn
(`congbao-source-evaluation.md`, `congbao-vanban-document-processing-pipeline.md`),
`text-processing-pipeline-verification.md`, bộ tài liệu edge case của parser
(`docs/monitoring/document-node-parser-edge-cases.vi.md`), và các báo cáo
đánh giá trong sandbox (`sandbox/congbao-evaluation/`,
`sandbox/extract-tool-resilience/`). File này thay thế việc phải đọc lại toàn
bộ lịch sử trò chuyện hay các bản proposal cũ (nay đã lỗi thời).

**Phạm vi: chỉ Stage A** — luồng cào theo thứ tự ưu tiên các nguồn (source
cascade), các cổng quyết định (decision gate), và cách Stage A bàn giao văn
bản gốc để xử lý. **document-processor** (phân loại định dạng theo trang, trích xuất
OCR/VLM, khôi phục bảng) chỉ được mô tả ở đây dưới dạng hợp đồng
input/output mà Stage A phụ thuộc vào — hoạt động nội bộ của document-processor nằm
ngoài phạm vi tài liệu này. document-processor là **1 service riêng** (Python/FastAPI),
không phải 1 module bên trong scraper NestJS (`server/`); tài liệu này coi nó
như 1 dependency bên ngoài, giao tiếp qua HTTP.

## 1. Hình dạng input

Mọi điểm vào của pipeline — endpoint sync, endpoint batch/job, 1 đợt backfill
theo lịch trong tương lai — đều nhận cùng 3 trường, bất kể cuối cùng nguồn
nào phục vụ văn bản:

| Trường | Bắt buộc? | Mục đích |
| --- | --- | --- |
| Số hiệu văn bản (citation) | **Bắt buộc** | Trường duy nhất chắc chắn tồn tại và dùng được trên cả 3 nguồn; là định danh duy nhất theo Luật Ban hành văn bản QPPL. |
| Năm ban hành | Tùy chọn | Thu hẹp tìm kiếm khi bản thân số hiệu của nguồn không nhúng năm (VD: Quyết định đánh số tùy ý theo cơ quan như `93/QĐ-BCĐPTCNBD`). |
| Cơ quan ban hành | Tùy chọn | Thu hẹp tìm kiếm khi chỉ số hiệu + năm chưa đủ rõ, hoặc khi đường tìm kiếm của 1 nguồn tổ chức theo cơ quan ban hành thay vì theo loại văn bản. |

Hình dạng này thống nhất ở **điểm vào**; cơ chế tìm kiếm nội bộ của từng
nguồn khác nhau và không thuộc hợp đồng này:

- **vbpl.vn**: khám phá qua sitemap (`sitemap/1.xml`–`sitemap/12.xml`) hoặc
  qua UI tìm kiếm riêng.
- **congbao.chinhphu.vn**: không có endpoint tìm theo số hiệu nào hoạt động
  thật cả (xem mục 2). Tìm kiếm bằng binary search trên các trang danh mục
  đã phân trang, sắp theo ngày, dùng năm nhúng trong số hiệu (hoặc, nếu
  không có, dùng cách duyệt tuyến tính có giới hạn) — xem
  `congbao-source-evaluation.md`, mục "Citation → document URL lookup,
  without the search bar."
- **vanban.chinhphu.vn**: dùng form tìm kiếm riêng (`ChinhPhuSearchService`),
  giới hạn ở từ khóa/cơ quan/năm.

Số hiệu không nhúng được năm là trường hợp duy nhất làm thay đổi chiến lược
tìm kiếm nội bộ (congbao chuyển sang duyệt theo cơ quan hoặc duyệt tuyến tính
có giới hạn thay vì binary search) — việc này xử lý bên trong cơ chế tìm kiếm
của từng nguồn, không mở rộng hợp đồng của Stage A.

## 2. Luồng cào theo thứ tự ưu tiên và so sánh các nguồn

### 2.1 Thứ tự ưu tiên (fallback)

**vbpl.vn → congbao.chinhphu.vn → vanban.chinhphu.vn → báo lỗi cào thất bại.**

Đã chốt trong `congbao-source-evaluation.md` ("Decision: source hierarchy is
vbpl.vn → congbao.chinhphu.vn → vanban.chinhphu.vn"). Mỗi nguồn trong chuỗi
chỉ được thử khi nguồn trước nó báo không có văn bản (`Có văn bản = Không`,
xem mục 3.1) — đây là fallback 3 tầng, không phải hoán đổi giữa 2 nguồn.

### 2.2 So sánh

| | vbpl.vn (chính) | congbao.chinhphu.vn (fallback 1) | vanban.chinhphu.vn (cuối cùng) |
| --- | --- | --- | --- |
| Full text | HTML render sẵn từ server | PDF có lớp text thật (toàn bộ kho lưu trữ từ ~cuối 2010) + tải trực tiếp DOCX (~2026-) / DOC (~2017–2020) | Không có — chỉ có file đính kèm PDF/DOC/RTF |
| Có cần OCR/VLM? | Không (thường); xem mục 3.2 cho trường hợp ngoại lệ | Không, cho cả 2 giai đoạn | Có, về mặt cấu trúc — không có đường digital-PDF nào cả |
| Đồ thị quan hệ | Có — 13 khái niệm × chiều đi/đến (26 tổng) | Có — 11 hạng mục, có dữ liệu nhưng độ trễ cập nhật chưa rõ | **Không bao giờ có, theo thiết kế** |
| Trạng thái hiệu lực | Có field `Tình trạng hiệu lực` rõ ràng | Không có (chỉ suy luận được qua số lượng quan hệ) | Không có |
| Độ sâu kho lưu trữ | Về trước 1976 cho 1 số tier | Chỉ từ ~cuối 2010 | Không giới hạn theo ngày — nguồn khôi phục các văn bản "Không số" trước 1976 |
| Cách truy cập | Playwright (Next.js SPA, render phía client) | HTTP thuần, không cần browser | HTTP thuần (cheerio) |
| Khám phá văn bản | Sitemap XML | Trang danh mục + binary search (không có endpoint tìm kiếm nào hoạt động) | Form tìm kiếm riêng |

### 2.3 Vì sao theo thứ tự này

congbao được đôn lên trên vanban dù được xây dựng sau, vì nó lấp được cả 2
khoảng trống vĩnh viễn, có chủ đích của vanban — 1 đồ thị quan hệ thật và
trích xuất không cần OCR cho toàn bộ kho lưu trữ — nhưng mốc lưu trữ ~cuối
2010 của nó là 1 bức tường cứng mà vanban không có. Kho dữ liệu của vanban
vươn xa hơn về quá khứ và chính là nguồn đã khôi phục hàng chục văn bản mang
số hiệu "Không số" trước 1976 trong 1 đợt backfill trước đây
(`docs/monitoring/law-index-flagged-documents.md` §9), nên nó vẫn được giữ
làm lựa chọn cuối cùng cho những gì nằm trước mốc lưu trữ của congbao, không
bị loại bỏ. Kết quả: fallback 3 tầng, không phải hoán đổi 2 nguồn.

Việc khử trùng lặp giữa các nguồn dùng chung 1 bộ 3 khóa xuyên suốt (số hiệu,
năm ban hành, cơ quan ban hành) — congbao khớp vào đúng bộ khóa này mà không
cần đổi cơ chế; xem `congbao-source-evaluation.md`, mục "Cross-source dedup
keys, with congbao added" để biết quy tắc khớp chính xác (so khớp theo chuỗi
tên cơ quan, không dùng id nội bộ của bất kỳ nguồn nào).

## 3. Các cổng quyết định (decision gate)

4 cổng khác nhau, ở 4 vị trí khác nhau trong luồng. Dễ nhầm lẫn giữa chúng vì
hơn 1 cổng đều có dạng "kiểm tra text rồi quyết định" — nhưng chúng không thể
thay thế nhau, và nhầm lẫn giữa chúng sẽ hoặc lãng phí chi phí document-processor cho
văn bản mà document-processor không giúp được gì, hoặc để nội dung xấu lọt vào Postgres.

### Cổng 0 — Validate với DB ngay từ đầu pipeline

Chạy ngay sau khi endpoint nhận được số hiệu văn bản mục tiêu, **trước khi**
liên hệ với bất kỳ nguồn nào. Đây chính là logic chống trùng citation đã có
sẵn trong `DocumentRepository.upsertDocument` (bỏ qua với 1 `skippedReason`
khi số hiệu trùng với 1 hàng đã index, đã `không còn hiệu lực` dưới cùng số
hiệu) — về mặt khái niệm là cổng đầu tiên trong chuỗi của pipeline, vì không
có lý do gì để tốn công cào (chưa nói đến vòng xử lý document-processor) cho 1 số hiệu
đã được giải quyết hoặc đã biết là trùng lặp vĩnh viễn.

### Cổng 1 — "Có văn bản" (theo từng nguồn, kiểm tra tồn tại)

Ở mỗi bước trong chuỗi: nguồn này có văn bản dưới số hiệu này không? `Có` →
cào (mục 4/5). `Không` → chuyển sang nguồn kế tiếp trong chuỗi. `Không` ở
vanban.chinhphu.vn (tầng cuối) → báo cào thất bại, kết thúc.

### Cổng 2 — Điều kiện fallback của vbpl.vn ("Lỗi dữ liệu text của vbpl HOẶC có bảng")

Chỉ có ý nghĩa trên nhánh vbpl.vn — congbao và vanban vốn không có text render
sẵn từ server để tin tưởng ngay từ đầu, nên văn bản gốc của chúng luôn đi
thẳng vào document-processor vô điều kiện (xem mục 5). Với vbpl.vn, cổng này quyết định
có nên tin trực tiếp text "Nội dung" đã cào, hay tải văn bản gốc về và tái
tạo text qua document-processor thay thế. 2 điều kiện, chỉ cần 1 điều kiện đúng:

1. **Trùng lặp Điều/Khoản** — lớp chặn `dedupeOrdinal` được kích hoạt trong
   1 lần thử parse, **loại trừ** trường hợp trích dẫn trong ngoặc kép
   (`document-node-parser-edge-cases.vi.md` mục 8 — 1 văn bản trích dẫn toàn
   văn 1 văn bản khác trong dấu `"…"` là hành vi đúng như thiết kế, không
   phải lỗi cào). Nếu tính cả trường hợp này thì fallback sẽ kích hoạt trên
   mọi văn bản có trích dẫn toàn văn, mà chẳng được lợi gì — document-processor không
   sửa được nội dung vốn chưa từng bị hỏng.
2. **`fullText` rỗng hoặc null** — không có tab "Nội dung" nào trên vbpl.vn
   cho văn bản này, chỉ có bản scan "Văn bản gốc". Đã là 1 trạng thái có thể
   phân biệt được, đã có sẵn trong schema hiện tại (`fullText: null` kèm
   `original_document_urls` có giá trị) — không cần logic phát hiện mới. Đây
   cũng là tiêu chí rõ ràng nhất: đúng là trường hợp document-processor sinh ra để xử
   lý, không phải 1 phỏng đoán có-thể-giúp-ích.

Phương án thứ 3 từ proposal gốc — "`fullText` ngắn bất thường so với độ dài
kỳ vọng" — đã được cân nhắc và **bỏ**: chưa từng được cụ thể hóa (chưa có mốc
"độ dài kỳ vọng" nào được định nghĩa), khác với 2 tiêu chí trên. Cả 2 tiêu
chí đã chốt đều là lựa chọn thiết kế ban đầu, không phải cuối cùng — có thể
điều chỉnh khi có dữ liệu thật về tần suất kích hoạt.

`Có` ở 1 trong 2 điều kiện → tải văn bản gốc từ vbpl.vn (cả 2 mục "Tải về"/
"Văn bản gốc" đều lộ ra file này) → bàn giao cho document-processor (mục 5). `Không` →
giữ nguyên text đã cào của vbpl, parse trực tiếp, chuyển sang Cổng 3.

### Cổng 3 — Validate trước khi ghi vào DB (ngay trước khi index vào Postgres)

Áp dụng cho bất kỳ text nào là ứng viên cuối cùng — text trực tiếp của vbpl
(Cổng 2 nói không) hoặc output đã xử lý của document-processor (Cổng 2 nói có, hoặc văn
bản đến từ congbao/vanban) — sau khi `document_node` đã parse xong bên trong
Stage A. Đây là validation **của riêng Stage A**, và điều duy nhất nó quyết
định là:

- **Cấu trúc lạ** ("unusual structure") — **reject**. Bất kỳ văn bản quy
  phạm pháp luật (QPPL) nào cũng phải có ít nhất 1 Điều — đây là quy ước
  soạn thảo luật bắt buộc, không phải heuristic. Cây kết quả có **0 node
  Điều** cho 1 loại văn bản đáng lẽ phải có sẽ tự động thuộc tiêu chí "cấu
  trúc lạ" và bị reject (`document-node-parser-edge-cases.vi.md` mục 14,
  `263/2025/QH15`). Không được index, không được ghi vào Postgres. Đây là
  tiêu chí reject duy nhất thực sự thuộc về Stage A, vì nó cần cây đã
  parse — thứ chỉ tồn tại sau khi Stage A nhận text từ 1 trong 2 nguồn và
  chạy `parseDocumentBody()` trên đó.

**Con dấu che nội dung, định dạng RTF không hỗ trợ, và timeout/lỗi mạng là
cổng reject/error của riêng document-processor — không phải của Stage A.** Các quyết
định này diễn ra *bên trong* document-processor, trước khi Stage A nhận được kết quả trả
về:

- Phát hiện con dấu chạy trên các trang đã render trong chính bước OCR/VLM
  của document-processor — bất kỳ trang nào (ngoại trừ con dấu thường lệ ở phần người
  ký cuối văn bản) có con dấu che nội dung sẽ reject **toàn bộ** văn bản,
  all-or-nothing, vì văn bản pháp luật cần đầy đủ, không thể index từng
  phần. (Lỗi đã xác nhận: con dấu che chính là nguyên nhân gây hallucination
  số hiệu văn bản trong đợt đánh giá VLM — xem `DOCLING_VLM_REPORT.md`.
  Không thêm bước kiểm tra chéo số hiệu độc lập làm lớp phòng thủ thứ 2; vấn
  đề được xác định là chỉ nằm ở vùng bị con dấu che.)
- RTF là kết quả từ chính bước phân loại định dạng của document-processor (mục 4) —
  luôn bị reject, không coi là 1 trạng thái "skip" riêng.
- Timeout cổng / lỗi mạng là 1 lỗi xử lý của document-processor — lỗi vận hành, không
  phải đánh giá chất lượng, và là ứng viên để thử lại (retry) chứ không phải
  kết quả vĩnh viễn.

Stage A không đánh giá lại bất kỳ điều nào trong số này. Nó nhận về 1
`status` (`ok` / `rejected` / `error`) kèm lý do từ document-processor — qua hợp đồng
`DocumentTextExtractor`, đã được mở rộng đúng cho mục đích này theo
`text-processing-pipeline-verification.md` — và khi gặp `rejected`/`error`,
đơn giản là không index văn bản đó, log lại kết quả theo đúng cách nó log
reject "cấu trúc lạ" của chính mình, mà không tự quyết định lại tiêu chí đó.

Mọi kết quả — reject "cấu trúc lạ" của riêng Stage A, và bất kỳ gì document-processor
báo về — đều được log giống hệt nhau, không bao giờ âm thầm bỏ qua, dưới
dạng **JSON Lines** tại thư mục `log/` ở cấp cao nhất của dự án (không nằm
trong `server/`), mỗi dòng 1 sự kiện, tối thiểu gồm số hiệu, tên văn bản,
giai đoạn (stage), và lý do. Chọn log kiểu ghi-thêm-dòng thay vì 1 mảng JSON
duy nhất chính vì nó không bị hỏng khi pipeline crash giữa chừng — có ý
nghĩa thực tế vì dự án này từng có lịch sử vấn đề độ tin cậy khi chạy batch
không giám sát (`docs/monitoring/law-index-flagged-documents.md` §6/§11).

## 4. Định dạng văn bản gốc bàn giao cho document-processor

Stage A chỉ cần biết phạm vi định dạng mà document-processor chấp nhận làm input — không
cần biết document-processor định tuyến hay trích xuất từng loại như thế nào:

| Định dạng | document-processor hỗ trợ | Thường đến từ nguồn nào |
| --- | --- | --- |
| PDF | Hỗ trợ | Cả 3 nguồn — văn bản gốc tải về từ vbpl.vn, PDF đã ký của congbao (lớp text thật, toàn bộ kho lưu trữ), file đính kèm của vanban |
| DOCX | Hỗ trợ | congbao (tải trực tiếp từ ~2026), file đính kèm vanban (hiếm — tập trung ở 1 đợt phiên âm cũ, không dàn đều) |
| DOC (nhị phân cũ) | Hỗ trợ | congbao (tải trực tiếp ~2017–2020), file đính kèm vanban |
| RTF | **Không hỗ trợ — reject** | Chỉ có ở file đính kèm vanban |

Chiến lược trích xuất theo từng định dạng, việc định tuyến bảng-hay-OCR, và
bản thân pipeline VLM là mối quan tâm nội bộ của document-processor (xem
`docs/proposal/Luồng xử lí văn bản.jpg` và tài liệu riêng của nó) và có chủ
đích không đi vào chi tiết ở đây.

## 5. Tải văn bản gốc và bàn giao cho document-processor

**Nơi lưu trữ:** 1 thư mục `temp/` mới, cấp cao nhất của dự án (ngang hàng
`laws/`, `docs/`, `server/` — không dùng lại `laws/`, vốn vẫn là kho dữ liệu
riêng của workflow A). Theo convention của `laws/`: 1 văn bản và mọi file
liên quan tới nó nằm chung 1 folder đặt tên theo văn bản đó — nhưng **không**
chia theo 14 tier như `laws/` — chỉ có 1 folder phẳng cho mỗi văn bản, không
gì khác.

**Ranh giới bàn giao:** vì document-processor là 1 service riêng, Stage A phải thực sự
tải byte của file gốc về trước khi bàn giao — không thể chỉ đưa 1 URL để
document-processor tự tải. Điều này quan trọng cụ thể với congbao: link tải của nó phân
giải qua 1 **token đã ký, thời hạn ngắn**, được sinh lại mỗi lần render trang
(`congbao-source-evaluation.md`, mục "Full-text extraction") — token này
không thể cache lại hay đưa cho 1 tiến trình khác dùng sau, nên Stage A phải
tải file trong lúc token còn hiệu lực rồi chuyển tiếp byte, không được để
việc tải file cho document-processor tự làm. `originalDocumentUrls` của vbpl.vn và
`attachmentFileUrls` của vanban ổn định hơn nhưng vẫn được xử lý theo cùng 1
cách cho nhất quán — Stage A tải về `temp/`, rồi bàn giao file cục bộ cho
document-processor.

**Điều gì kích hoạt việc tải:** nhánh vbpl.vn chỉ tải văn bản gốc khi Cổng 2
kích hoạt (mục 3). Nhánh congbao và vanban tải vô điều kiện — xem mục 2.2,
cả 2 đều không có text render sẵn từ server để tin tưởng ngay từ đầu, nên văn
bản gốc của chúng luôn cần document-processor.

## 6. Giữ output của document-processor nhất quán với hình dạng text của chính vbpl.vn

`fullText` mà vbpl.vn tự cào là `innerText` thuần — xuống dòng tự nhiên theo
đoạn văn, không HTML, không Markdown. `document-node.parser.ts` được xây dựng
đúng theo hình dạng đó. Output đã chuẩn hóa của document-processor phải khớp đủ gần để
**cùng 1 parser**, không cần sửa, dùng được cho cả 2 nguồn — đạt được bằng 2
cách:

1. **Text thuần, chỉ xuống dòng thật theo đoạn.** Bước transcribe VLM của
   document-processor được chỉ dẫn rõ ràng: gộp lại bất kỳ dòng nào chỉ xuống dòng vì
   wrap chữ theo layout in ấn của trang gốc, và chỉ thực sự xuống dòng khi
   gặp ranh giới Điều/Khoản/Điểm hoặc đoạn văn thật — không bao giờ xuống
   dòng giữa chừng 1 câu bị wrap. (Đây chính là cách sửa đã xác nhận thật
   trên `107/2016/QH13`, xem `document-node-parser-edge-cases.vi.md` mục 13
   — trước khi sửa, 1 câu trích dẫn chéo bị wrap tạo ra 1 chỗ khớp đầu dòng
   giả.) Bước chuẩn hóa "Chuẩn hóa dữ liệu dạng text" sau bước trích xuất áp
   dụng đúng quy tắc này và strip mọi dấu vết định dạng khác (heading
   Markdown, in đậm/nghiêng, header lặp lại theo trang của congbao) để kết
   quả đọc giống hệt như `innerText` của chính vbpl.vn.
2. **HTML chỉ dùng cho bảng thật, không dùng ở đâu khác.** Parser đã có sẵn
   hỗ trợ native cho việc này, đã xác nhận trực tiếp trong
   `document-node.parser.ts`: `HTML_TABLE_OPEN`/`HTML_TABLE_CLOSE`
   (`^<table\b`/`^<\/table\s*>`) đưa parser vào trạng thái `inHtmlTable`, gộp
   nguyên văn từng dòng của khối này — từ tag mở tới tag đóng — vào node
   đang mở, giữ nguyên không sửa, như cấu trúc thật được khôi phục chứ không
   phải text bị ẩn đi. Đây là 1 code path thực sự khác với các heuristic ẩn
   bảng cũ hơn (`looksLikeTableFragment`/`TABLE_HEADER_PATTERN`,
   `document-node-parser-edge-cases.vi.md` mục 3/4), vốn chỉ còn được giữ lại
   làm fallback cho text đã bị làm phẳng, không có bọc `<table>` nào cả.

**Bảng của chính vbpl.vn không bao giờ được tái tạo thành HTML.** Nếu text đã
cào của vbpl có triệu chứng bảng, phản ứng đúng không phải là hậu xử lý text
đã làm phẳng đó thành bảng — Cổng 2 (mục 3) thay thế **toàn bộ** text của văn
bản bằng bản đã tái tạo qua document-processor, và đó mới là nơi markup `<table>` thật
sự đến từ. 1 văn bản chưa bao giờ kích hoạt Cổng 2 vẫn giữ nguyên hình dạng
text thuần, không có bảng theo đúng bản chất của chính vbpl.

## 7. Parser `document_node`

Chỉ 1 hàm `parseDocumentBody()` duy nhất, dùng chung, xử lý text từ **cả 2**
nguồn — text trực tiếp từ vbpl.vn hoặc output đã chuẩn hóa của document-processor —
không có nhánh rẽ riêng theo nguồn trong bản thân parser; 2 nguồn hội tụ
trước khi parse vì chúng có hình dạng giống hệt nhau theo mục 6. Parser khôi
phục đầy đủ cấu trúc phân tầng Phần/Chương/Mục/Tiểu mục/Điều/Khoản/Điểm cùng
Phụ lục (cùng cấp với Điều, không có node con), tiêu đề và nội dung cho mỗi
node, nội dung có thể chứa 1 bảng HTML nhúng bên trong.

Các edge case thực tế của parser — dấu câu không đồng nhất, bảng bị làm
phẳng, nhóm đề mục ngoài chưa mô hình hóa, đụng độ do trích dẫn trong ngoặc
kép, chú thích sửa đổi, lỗi số hóa, và 2 case tìm ra riêng qua chính pipeline
này (1 false-positive do xuống dòng và 1 khoảng trống từ vựng phụ lục) — được
liệt kê đầy đủ, kèm tham chiếu code và ví dụ thật, trong
[`docs/monitoring/document-node-parser-edge-cases.vi.md`](../monitoring/document-node-parser-edge-cases.vi.md).
Đó là tài liệu tham khảo sống, có thẩm quyền nhất; không lặp lại ở đây.

## Tham chiếu chéo

- [`congbao-source-evaluation.md`](congbao-source-evaluation.md) — toàn bộ
  quá trình trinh sát congbao.chinhphu.vn và quyết định thứ tự ưu tiên nguồn.
- [`congbao-vanban-document-processing-pipeline.md`](congbao-vanban-document-processing-pipeline.md) —
  proposal gốc cho document-processor (nay đã lỗi thời về hình dạng so với các quyết
  định trong tài liệu này và file Q&A, giữ lại vì mạch lý luận của nó).
- [`text-processing-pipeline-verification.md`](text-processing-pipeline-verification.md) —
  đối chiếu 2 diagram với code thật, gồm cả quyết định kiến trúc service
  riêng và các điểm cần mở rộng hợp đồng `DocumentTextExtractor` còn bỏ ngỏ.
- [`../monitoring/document-node-parser-edge-cases.vi.md`](../monitoring/document-node-parser-edge-cases.vi.md) —
  bộ tài liệu edge case của parser.
- [`../Một số câu hỏi về luồng xử lí văn b.txt`](../Một%20số%20câu%20hỏi%20về%20luồng%20xử%20lí%20văn%20b.txt) —
  toàn bộ nhật ký quyết định mà tài liệu này được tổng hợp từ đó.
