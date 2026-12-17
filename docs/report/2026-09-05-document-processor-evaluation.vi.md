# Báo cáo: Đánh giá pipeline nạp dữ liệu `document-processor` — mẫu danh mục tier-1/tier-2

**Thời điểm báo cáo: 2026-09-05, 08:51 (UTC+7) / 01:51 UTC.**

> **Bản tiếng Anh:** [2026-09-05-document-processor-evaluation.md](2026-09-05-document-processor-evaluation.md). Bản tiếng Anh là bản gốc chính thức — ưu tiên bản đó nếu hai bản khác nhau. Đánh số mục (§) khớp 1:1 giữa hai bản.

Đây là bản ghi đánh giá cho một lần chạy thật, đầu-cuối, của toàn bộ pipeline nạp dữ liệu (thu thập Stage A + trích xuất OCR-VLM `document-processor`/Stage B) trên một mẫu của danh mục văn bản pháp luật tier-1/tier-2, chạy qua một stack thử nghiệm tách biệt hoàn toàn thay vì môi trường dev chính. Báo cáo bao gồm môi trường được dựng riêng để chạy đánh giá, hai lượt đánh giá (trước và sau khi sửa lỗi), hai lỗi thật phát hiện và sửa dọc đường, và kết quả tổng hợp cuối cùng. Chi tiết kỹ thuật đầy đủ cho từng phát hiện — nguyên nhân gốc, bằng chứng, cách sửa, kiểm chứng — đã có sẵn trong các tài liệu monitoring được liên kết (§7); tài liệu này tồn tại để không cần dựng lại toàn bộ câu chuyện từ một lịch sử hội thoại dài.

---

## 1. Tổng quan nhanh

| Giai đoạn | Phạm vi | Kết quả | Phát hiện chính | Kết luận |
| --- | --- | --- | --- | --- |
| Đóng gói container server | `server/` (NestJS) + Playwright, đóng gói Docker | Khỏe mạnh; đã kiểm chứng Postgres + Chromium thật bên trong container | 2 lỗi thật về build/entrypoint được phát hiện và sửa | ✅ Hoàn tất |
| Stack thử nghiệm tách biệt | `docker-compose.test.yml` | Cả 8 dịch vụ đều khỏe mạnh; xác nhận cách ly dữ liệu thật sự | N/A | ✅ Hoàn tất |
| Đánh giá lượt 1 | 81 citation tier-1/tier-2, trước khi sửa | 76 đồng bộ / 5 không tìm thấy; chỉ 3/76 (4%) được lập chỉ mục đầy đủ | 45/76 crash với lỗi PDFium; 27/76 bị từ chối định dạng vĩnh viễn (theo thiết kế) | 🔴 Phát hiện một lỗi nghiêm trọng |
| Sửa lỗi đồng thời PDFium | Pipeline render của `document-processor` | 0 lỗi trên 1.772 lần render trang, trải khắp 53 file | `pypdfium2`/PDFium không an toàn cho truy cập đồng thời — xác nhận bằng cách tái hiện lỗi hỏng dữ liệu trên một file đã chứng minh là hợp lệ | ✅ Đã sửa và kiểm chứng |
| Đánh giá lượt 2 | Chạy lại 46 citation, đã áp dụng bản sửa | 35/46 (76%) được lập chỉ mục đầy đủ — tăng từ khoảng 7% cho cùng nhóm citation này trước đó | Cải thiện độ ổn định rất lớn; phát hiện 8 trường hợp bị từ chối vì `CONTENT` đáng kiểm tra riêng | ✅ Cải thiện lớn |
| Phân loại sai con dấu — Bản sửa 1 | `14/2017/QH14` | 1 dương tính giả đã xác nhận, đã sửa | Một con dấu chạm đúng vào khối chức danh người ký nhiều dòng bị đọc nhầm là `CONTENT` thay vì `SIGNATURE_ONLY` | ✅ Đã sửa và kiểm chứng |
| Phân loại sai con dấu — Bản sửa 2 | `176/2025/QH15`, `01/2026/QH16` | 2 dương tính giả nữa đã xác nhận, đã sửa | Một vết mờ của con dấu chỉ *nằm gần* tiêu đề (không chạm chữ nào) bị đọc nhầm là chồng lấn | ✅ Đã sửa và kiểm chứng |
| Khả năng truy cập vbpl.vn | Toàn bộ môi trường đánh giá | 81/81 thất bại cứng từ môi trường này, ở mọi citation | WAF của vbpl.vn chặn hoàn toàn IP đi ra của môi trường này (xác nhận qua HTTP thuần và Playwright thật); `congbao.chinhphu.vn`/`vanban.chinhphu.vn` không bị ảnh hưởng | ℹ️ Đã ghi nhận, không phải lỗi code — nhưng chi phối cách đọc mọi kết quả khác bên dưới |

---

## 2. Vì sao có đánh giá này

`document-processor` (dịch vụ Python/FastAPI OCR/VLM tách riêng, trước đây tên `stage-b`) đã được xây dựng và kiểm thử đơn vị, nhưng chưa từng chạy đầu-cuối trên một lô tài liệu thật, thực tế, qua đúng pipeline nạp dữ liệu NestJS. Mục tiêu ở đây là trả lời một câu hỏi đơn giản — "nếu trỏ pipeline nạp dữ liệu thật vào một lát cắt thật của danh mục ngay bây giờ, điều gì thực sự sẽ xảy ra?" — dùng một mẫu được chọn có chủ đích để mang tính đại diện chứ không phải chọn lọc có lợi: 1 tài liệu tier-1 (Hiến pháp) cộng 80 tài liệu tier-2 (Luật), phân tầng theo năm ban hành từ 2001 đến 2026, lấy từ `docs/legal-document-catalog.json`.

Chạy việc này trên môi trường dev chính có rủi ro làm hỏng dữ liệu thật hoặc va chạm với công việc đang dở, nên một stack hoàn toàn tách biệt, dùng-xong-có-thể-bỏ đã được dựng trước.

---

## 3. Môi trường dựng riêng cho đánh giá này

**Đóng gói container server NestJS** (`server/Dockerfile`, dịch vụ `server` mới trong `docker-compose.yml`): một bản build 4 giai đoạn — biên dịch TypeScript trên `node:24-slim`, dựng image runtime trên base chính thức `mcr.microsoft.com/playwright:v1.62.0-noble` (khớp đúng phiên bản với `package-lock.json`, nên Chromium đã được cài sẵn đúng, không cần bước `playwright install` riêng). Hai lỗi thật được phát hiện và sửa chỉ nhờ thực sự build và chạy image, không phải chỉ suy luận trên Dockerfile:

1. `better-sqlite3` (một dependency native chỉ dùng cho test, được drizzle-orm liệt kê như một optional peer, không bao giờ thực sự được import bởi bất cứ thứ gì `dist/` xuất ra) không có sẵn binary dựng sẵn cho base image này và không bị bỏ qua đáng tin cậy bởi cờ `--omit=optional`/`--omit=dev` của npm — sửa bằng cách cài một toolchain C++ thật (`python3 make g++`) thay vì cố "đấu" với cách npm giải quyết dependency.
2. Entry point thực sự được biên dịch ra là `dist/src/main.js`, không phải `dist/main.js` — script `start:prod` của chính `package.json` đã lỗi thời so với đường dẫn output thật của `tsc` (không có `rootDir` tường minh trong `tsconfig.json`). Sửa trực tiếp trong `CMD` của Dockerfile.

Đã kiểm chứng thực tế, không chỉ build xong là coi như xong: toàn bộ stack lên khỏe mạnh, một lệnh gọi `GET /retrieve` thật trả về dữ liệu thật từ Postgres đã container hóa (`total: 3338`, khớp với quy mô kho ngữ liệu đã biết), và — phần rủi ro cao nhất khi đóng gói container một ứng dụng phụ thuộc Playwright — một instance Chromium headless thật đã được khởi chạy và render thành công một trang bên trong container đang chạy, không cần cờ `--no-sandbox` hay quyền Docker bổ sung nào.

**Stack thử nghiệm tách biệt** (`docker-compose.test.yml`): một bản sao đầy đủ, độc lập của stack chính — tên project Compose riêng (`test-legal-agent`), network Docker riêng, các volume có tên riêng (tự động đặt tên theo project nên không cần đổi tên tường minh), và mọi cổng phía host đều lệch +1 (3000→3001, 5432→5433, v.v. — cổng nội bộ trong container không đổi). Các bind mount của `server` và `document-processor` trỏ vào `./test-data/{laws,log,temp}` mới thay vì các thư mục thật của stack chính, cụ thể để đầu ra crawl và log của một lần chạy thử không bao giờ lẫn với dữ liệu dev thật. Đã kiểm chứng thực tế: đưa cả 8 container lên khỏe mạnh, xác nhận cách ly dữ liệu thật sự bằng cách quan sát một Postgres còn nguyên (chưa migrate) báo lỗi đúng `42P01: undefined_table` trên `/retrieve` (bằng chứng nó không âm thầm dùng chung database đã có dữ liệu của stack chính), sau đó chạy migration Drizzle thật lên đó trước khi bắt đầu đánh giá.

---

## 4. Lượt 1: lần chạy 81 citation ban đầu

vbpl.vn — nguồn chính — hóa ra hoàn toàn không truy cập được từ môi trường này (xem §6), nên cả 81 citation đều đi qua chuỗi dự phòng của `DocumentSyncCascadeService`: vbpl.vn (thất bại cứng, mọi lần) → congbao.chinhphu.vn (80 lần không tìm thấy sạch, 1 lỗi mạng thật) → vanban.chinhphu.vn (nơi 76 trong 81 citation thực sự được tìm thấy và đồng bộ).

Trong 76 tài liệu đã đồng bộ đó, chỉ **3 (4%)** đạt `index_scope: 'full'` (văn bản trích xuất thật cộng cây `document_node` đã phân tích). 73 tài liệu còn lại chia ra:

- **27** bị từ chối vĩnh viễn vì định dạng không hỗ trợ (`.doc`/`.rtf`) — hành vi đúng, đã lường trước; `document-processor` cố ý chỉ hỗ trợ PDF ở giai đoạn này, không phải lỗi.
- **45** crash trong khi OCR với lỗi `PdfiumError: Failed to load page` — một lỗi thật, chưa từng biết trước đó (§5).
- **1** gặp HTTP 500 khi gửi tới `document-processor` (nhiều khả năng là trục trặc tạm thời cấp container, vẫn được đưa vào lô chạy lại).

5 citation còn lại trong số 81 thực sự không tìm thấy ở cả 3 nguồn.

---

## 5. Lỗi phát hiện: pipeline render của `document-processor` không an toàn với đa luồng

**Nguyên nhân gốc, xác nhận bằng tái hiện trực tiếp, không chỉ bằng suy luận:** `pypdfium2` (binding Python cho PDFium, thư viện C++ dùng để render trang PDF) không an toàn cho việc truy cập đồng thời từ nhiều luồng — kể cả khi mỗi luồng mở một handle tài liệu trông như độc lập trên cùng một file. `document-processor` cố ý render 2 trang đồng thời (`STAGE_B_MAX_CONCURRENT_VLM`, khớp với mức đồng thời đã được kiểm chứng của harness đánh giá), và điều này kích hoạt đúng kiểu lỗi trên.

Bằng chứng: một trong các file thực sự crash ở Lượt 1 được chứng minh mở và render **toàn bộ 51 trang không lỗi khi chạy tuần tự trên một luồng duy nhất.** Đúng file đó, chạy qua đúng kiểu mẫu đồng thời 2-luồng mà code của `document-processor` dùng, tái hiện lại đúng lỗi hỏng dữ liệu đó, trực tiếp:

```
PdfiumError: Failed to load document (PDFium: Data format error).
PdfiumError: Failed to load page.
```

**Cách sửa** (`document-processor/app/pipeline/vlm_client.py`): một khóa (lock) cấp module giờ tuần tự hóa mọi lệnh gọi PDFium (`render_page_b64`, `get_page_count`), trong khi lệnh gọi mạng VLM (chậm) vẫn nằm ngoài khóa — nên mức đồng thời mà `STAGE_B_MAX_CONCURRENT_VLM` hướng tới (các lệnh gọi VLM chạy chồng lấn) vẫn được giữ nguyên; chỉ bước render (nhanh) bị tuần tự hóa. Riêng việc render trang cũng được chuyển vào *bên trong* vòng lặp thử lại theo trang sẵn có, nên một lỗi render giờ nhận cùng cách xử lý thử lại 3-lần/giãn cách 5s-10s và 3-vòng như một lỗi VLM đã từng nhận, thay vì thoát ra như một ngoại lệ không được bắt từng làm hỏng toàn bộ job và bỏ hết những trang đã xong.

**Đã kiểm chứng, ở quy mô thật:**
- 1.772 lần render trang trên 53 file thật khác nhau, dùng đúng kiểu mẫu đồng thời 2-luồng từng gây crash — **0 lỗi**.
- Đúng tài liệu 51 trang từng crash ở Lượt 1, gửi lại qua API `/extract` thật sau khi sửa: `status: "ok"`, `pagesDone: 51/51`, `pagesFailed: 0`, 93.836 ký tự văn bản trích xuất thật — vượt qua thẳng trang 45, đúng điểm nó từng chết trước đó.

---

## 6. vbpl.vn không thể truy cập từ môi trường đánh giá này

Không phải lỗi code, nhưng là một phát hiện định hình lại cách đọc mọi kết quả khác trong báo cáo này. WAF của chính vbpl.vn trả về `403 Forbidden` trơn cho mọi yêu cầu từ IP đi ra của môi trường này — xác nhận ở mọi lớp: `curl` thuần (có và không có User-Agent trình duyệt thật), và một Chromium headless thật khởi chạy qua Playwright (đúng cơ chế `VbplClientService` dùng trong production), từ cả một container Playwright trần lẫn image `server` đã build thật. `congbao.chinhphu.vn` và `vanban.chinhphu.vn` đều trả về `200` sạch từ cùng đường mạng — việc chặn là đặc thù của WAF/CDN riêng của vbpl.vn.

`DocumentSyncCascadeService` đã coi một nguồn *ném lỗi* (một sự cố thật) là chuyển tiếp sang nguồn kế tiếp thay vì thất bại chung cuộc, nên việc này suy giảm một cách nhẹ nhàng theo đúng thiết kế — mọi citation trong đánh giá này vẫn được giải quyết đúng qua congbao/vanban. Hệ quả thực tế: vì vbpl.vn trả 403 ở cả 81/81 citation (không bao giờ là một "không tìm thấy" sạch), toàn bộ đánh giá này chỉ vận hành đường dự phòng congbao→vanban — và vì các tệp đính kèm của vanban.chinhphu.vn luôn bắt buộc phải chuyển giao OCR cho `document-processor`, nó vận hành đường đó nặng hơn nhiều so với một lần chạy có nguồn vbpl.vn bình thường. Điều này không nói lên gì về chất lượng tài liệu có nguồn từ vbpl.vn cụ thể, và bản thân việc vbpl.vn thử phát hiện qua nhiều nguồn tốn thực sự khoảng 30 giây timeout trình duyệt cho mỗi citation trước khi chuyển tiếp — đây là lý do chính khiến đánh giá này chạy chậm hơn đáng kể so với một môi trường truy cập được vbpl.vn.

Chi tiết đầy đủ: [`law-index-flagged-documents.md` §27](../monitoring/law-index-flagged-documents.md#27-vbplvn-blocks-outbound-requests-from-some-container-dev-environments-real-playwright-included-while-congbaovanban-stay-reachable).

---

## 7. Lượt 2: chạy lại 46 citation, đã áp dụng bản sửa PDFium

46 citation từng crash hoặc lỗi ở Lượt 1 (45 `PdfiumError` + 1 HTTP 500) được gửi lại với `force: true` sau khi build lại `document-processor` với bản sửa. Job chạy lại bị gián đoạn một lần (container `server` bị dừng có chủ đích giữa chừng, ở 9/46, để kiểm tra kỹ một tài liệu cụ thể) và tự động tiếp tục khi khởi động lại nhờ cơ chế phục hồi job-bị-treo của BullMQ — dù `DocumentSyncCascadeService.syncByCitationsBatch` không có checkpoint nội bộ nên job tiếp tục đó chạy lại vòng lặp citation từ đầu (index 0), xử lý lại vô hại 9 citation đầu (đều `force: true`) trước khi tới 37 citation còn lại.

**Kết quả cuối: 43 đồng bộ, 2 bị bỏ qua (từ chối cấu trúc hợp lệ), 1 không tìm thấy (lỗi mạng tạm thời ở đúng lần thử này).** Trong 46 citation:

- **35 (76%)** đạt `index_scope: 'full'` — tăng từ khoảng 4-7% cho đúng nhóm tài liệu này trước khi sửa.
- **2** là từ chối "cấu trúc lạ" hợp lệ (`23/2016/QH14`, `16/2021/QH15` — cả hai đều là Nghị quyết thật sự không có Điều, về kế hoạch kinh tế, bị Gate 3 của Stage A bắt đúng, không liên quan tới lỗi nào).
- **8** bị từ chối vì con dấu che nội dung (`[[SEAL:CONTENT]]`) — xem §8.
- **1** (`141/2025/QH15`) gặp lỗi `fetch failed` tạm thời với vanban.chinhphu.vn ở đúng lần thử lại này — đáng thử lại thêm một lần khi thuận tiện, không liên quan gì tới các lỗi đã sửa trong đánh giá này.

Không có crash PDFium mới nào trong lần chạy lại này.

---

## 8. Lỗi phát hiện: tín hiệu tự-báo-cáo con dấu của VLM, hai kiểu dương tính giả khác nhau

Tín hiệu tự-báo-cáo con dấu của `document-processor` (`[[SEAL:NONE|SIGNATURE_ONLY|CONTENT]]`) đã được gắn cờ ngay từ đầu là "hoàn toàn mới, chưa từng được kiểm chứng ở đâu trước đó" (xem mục "Genuinely new" của chính `docs/plan/document-processor-implementation-plan.md`). Đánh giá này là nơi bằng chứng kiểm chứng đó thực sự tích lũy — và phát hiện hai lỗi thật, khác nhau, cả hai đều đã được sửa. Câu chuyện đầy đủ, bằng chứng, và kiểm chứng cho cả hai nằm trong [`document-processor-resolved-documents.md`](../monitoring/document-processor-resolved-documents.md) §1–§2; tóm tắt ở đây.

**Kiểu 1 — một con dấu đậm chạm đúng vào chữ, nhưng sai loại (`14/2017/QH14`, trang 55/55).** Con dấu chỉ chồng lấn lên khối chức danh hai dòng của người ký cuối cùng ("KT. CHỦ NHIỆM VĂN PHÒNG CHỦ TỊCH NƯỚC" / "PHÓ CHỦ NHIỆM THƯỜNG TRỰC") và nét chữ ký — đúng theo định nghĩa `SIGNATURE_ONLY` của chính prompt — nhưng mô hình lại báo cáo `CONTENT`, khiến toàn bộ tài liệu bị từ chối. Đã xác nhận đây là phân loại sai thật sự (không phải lỗi phiên âm — văn bản phiên âm của trang này hoàn chỉnh và chính xác) và xác nhận là quyết định (chạy lại giống hệt 3 lần ở `temperature=0.0`, loại trừ khả năng thử lại là cách sửa). **Cách sửa (Bản sửa 1):** mở rộng `SIGNATURE_ONLY` để bao trùm tường minh toàn bộ khối chữ ký/chứng thực cuối cùng bất kể số dòng, thu hẹp `CONTENT` chỉ còn văn bản Điều/Khoản/Điểm hoặc ô bảng, thêm quy tắc phân xử nghiêng về `SIGNATURE_ONLY` khi thật sự không chắc chắn. **Đã kiểm chứng:** 3/3 lần thử lại giờ đều trả đúng `SIGNATURE_ONLY`; đồng bộ lại qua pipeline thật với `force: true` — giờ đạt `index_scope: 'full'`.

**Kiểu 2 — một vết mờ gần chữ, bị nhầm là chồng lấn (`176/2025/QH15` trang 1, `01/2026/QH16` trang 15).** Phát hiện khi kiểm tra bằng mắt thủ công cả 8 trường hợp bị từ chối vì `CONTENT` ở Lượt 2, không phải tình cờ. Render từng trang bị gắn cờ ở độ phóng 5-8 lần và cắt sát vùng con dấu cho thấy, ở 2 trường hợp này, mực của con dấu nằm hoàn toàn trong khoảng trắng cạnh một tiêu đề ("QUYẾT NGHỊ:" / "Chương IV") — không hề chạm vào bất kỳ nét chữ nào, cả hai tiêu đề đều đọc được rõ ràng. Đây là một kiểu lỗi *khác* so với Kiểu 1: không phải một con dấu đậm chạm sai loại chữ, mà là một vết mờ/không trọn vẹn chỉ nằm gần chữ, bị đánh giá nhầm là chồng lấn chỉ vì khoảng cách gần. **Đối chiếu:** 6 trong 8 trường hợp bị từ chối vì `CONTENT` còn lại đã xác nhận là thật — mực thật sự chạm qua một ngày ban hành, một số phụ lục, các con số trong ô bảng, và các từ trong thân văn bản ở ba tài liệu riêng biệt — nên `CONTENT` không bị kích hoạt sai trên diện rộng, chỉ riêng với các vết mờ/không trọn vẹn. **Cách sửa (Bản sửa 2):** thêm một cổng quyết định tường minh về việc mực có thực sự chồng lấn hay không, đặt *trước* việc phân biệt `SIGNATURE_ONLY`/`CONTENT` — một vết chỉ nằm gần, cạnh, hoặc bên dưới chữ mà mực của nó không chạm vào bất kỳ nét chữ nào thì không tính là chồng lấn, với quy tắc phân xử nghiêng về `NONE` khi thật sự không chắc mực có chạm chữ hay không. **Đã kiểm chứng:** cả 9 trường hợp đã biết (hai dương tính giả mới, dương tính giả của Kiểu 1, và cả 6 trường hợp `CONTENT` thật) được kiểm tra lại cùng lúc trong một lượt — 9/9 đúng, không có trường hợp nào bị hồi quy. Tính đến báo cáo này, chưa đồng bộ lại qua pipeline đầy đủ — `176/2025/QH15` và `01/2026/QH16` vẫn hiển thị `index_scope: 'metadata_only'` trong Postgres của stack thử nghiệm, chờ đồng bộ lại với `force: true` (xem §10).

---

## 9. Bức tranh tổng hợp cuối cùng — toàn bộ 81 citation mẫu tier-1/tier-2

Theo trạng thái hiện đang lưu trong Postgres của stack thử nghiệm (tức là trước khi đồng bộ lại 2 dương tính giả Kiểu 2 đã sửa ở §8):

| Kết quả | Số lượng | Tỷ lệ |
| --- | --- | --- |
| **Đầy đủ** (`full` — văn bản thật + cây `document_node`) | **38** | **47%** |
| Chỉ metadata — DOC/RTF (vĩnh viễn, theo thiết kế) | 27 | 33% |
| Chỉ metadata — từ chối vì con dấu che nội dung thật sự | 8 (6 xác nhận thật + 2 xác nhận-đã-sửa, chưa đồng bộ lại) | 10% |
| Chỉ metadata — "cấu trúc lạ" thật sự (Gate 3 bắt đúng) | 2 | 2% |
| Không tìm thấy ở đâu, hoặc lỗi tạm thời ở lần thử này | 6 | 7% |

Sau khi `176/2025/QH15` và `01/2026/QH16` được đồng bộ lại (§10), bức tranh trở thành 40 tài liệu đầy đủ (49%) và 6 trường hợp từ chối vì con dấu thật sự (7%) — mọi kết quả không-thành-công còn lại trong mẫu đều có một lý do đã xác nhận, hợp lệ, và không còn crash hay dương tính giả chưa xử lý nào trong trạng thái cuối cùng.

---

## 10. Khuyến nghị / bước tiếp theo

1. **Đồng bộ lại `176/2025/QH15` và `01/2026/QH16` với `force: true`** để phản ánh bản sửa 2 vào database thật — đã xác nhận đúng qua script độc lập, chưa phản ánh vào Postgres.
2. **Thử lại `141/2025/QH15`** — một lỗi mạng tạm thời với vanban.chinhphu.vn ở lần thử gần nhất, không liên quan tới bất cứ điều gì đã sửa ở đây.
3. **Mở rộng đánh giá sang phần còn lại của kho tier-2** (774 − 80 đã lấy mẫu = 694 tài liệu) theo từng đợt, giờ khi cả hai lỗi lớn đã được sửa — hướng dẫn triển khai theo giai đoạn của chính kế hoạch (100–200 tài liệu mỗi đợt trước khi làm quy mô lớn hơn) vẫn áp dụng.
4. **Các ý tưởng còn để ngỏ đáng cân nhắc lại**, sau khi phát hiện hai lỗi tự-báo-cáo con dấu thật trong cùng một đợt đánh giá: một tín hiệu phát hiện con dấu độc lập, không dùng VLM (đã cố ý hoãn lại trong kế hoạch triển khai), và một đường xử lý ghi đè/xem lại thủ công cho các trường hợp từ chối toàn tài liệu vì con dấu, để một dương tính giả trong tương lai không cần chạy lại cả tài liệu mới lấy lại được văn bản vốn đã đúng.
5. **Nếu chạy một đánh giá tương lai từ môi trường bị chặn vbpl.vn** (§6), hãy lường trước mọi citation chỉ vận hành đường dự phòng congbao→vanban, và tính thêm khoảng 30 giây timeout trình duyệt của chính vbpl.vn cho mỗi citation trước khi chuyển tiếp — đây là yếu tố lớn nhất khiến đánh giá này mất nhiều thời gian như vậy.

---

## Tệp liên quan

- [`docs/plan/document-processor-implementation-plan.md`](../plan/document-processor-implementation-plan.md) — bản ghi xây dựng/thiết kế của chính dịch vụ
- [`docs/monitoring/document-processor-resolved-documents.md`](../monitoring/document-processor-resolved-documents.md) (§1–§2) — câu chuyện đầy đủ, bằng chứng, và kiểm chứng cho cả hai lỗi phân loại con dấu
- [`docs/monitoring/law-index-flagged-documents.md`](../monitoring/law-index-flagged-documents.md) (§27) — phát hiện về khả năng truy cập vbpl.vn
- `docker-compose.test.yml` — stack thử nghiệm tách biệt dùng cho đánh giá này
- `server/Dockerfile`, `document-processor/Dockerfile` — công việc đóng gói container giúp đánh giá này thực hiện được
- `document-processor/app/pipeline/prompt.py` — prompt tự-báo-cáo con dấu hiện tại, đã qua hai lần sửa
