# Trích xuất tham chiếu chéo văn bản pháp luật bằng LLM

## Bối cảnh

Hai khoảng trống sau là động lực cho kế hoạch này:

1. **Văn bản nguồn từ vanban.chinhphu.vn không có bất kỳ dòng `document_reference` nào, một cách vĩnh viễn, theo đúng thiết kế hiện tại** — nguồn này không có tab quan hệ "Lược đồ", và (cho đến khi `document-processor` OCR xong một tệp đính kèm) cũng không có toàn văn. `ChinhPhuCrawlService.syncDocument` thậm chí chưa từng gọi tới bộ trích xuất regex đã có sẵn.
2. **Bộ trích xuất regex hiện tại chỉ nhận diện được trích dẫn có số hiệu.** `document.repository.ts`'s `extractBodyReferences`/`classifyBodyReference` (~dòng 794-843) khớp theo mẫu số hiệu văn bản (`CITATION_RE`, ví dụ `63/2024/NĐ-CP`) và phân loại dựa trên từ khóa xung quanh. Một tham chiếu chỉ nêu tên luật mà không có số hiệu — ví dụ "Điều 3 Bộ luật Dân sự" — thì vô hình với bộ trích xuất này, trên cả hai nguồn, kể cả vbpl.vn.

Việc điều tra riêng về khả năng truy cập vbpl.vn trong phiên làm việc này cho thấy vanban.chinhphu.vn nhiều khả năng sẽ chiếm tỷ trọng ngày càng lớn trong kho dữ liệu ở một số môi trường, khiến khoảng trống (1) trở thành vấn đề thực tế chứ không còn là lý thuyết; còn (2) là điều người dùng muốn khắc phục bất kể trường hợp nào.

Schema của `document_reference` **đã được xây dựng sẵn để đón đầu việc này**: enum `extractionMethod` (`deterministic`/`llm` — hiện chưa từng được đặt thành `'llm'` bởi bất kỳ đoạn code nào) và `confidence: real` (hiện luôn là null) đã tồn tại sẵn, chỉ là chưa được điền dữ liệu. `sourceNodeId`/`targetNodeId` (→ `document_node.id`) cũng đã tồn tại sẵn nhưng bị cố tình hoãn lại trong kế hoạch này (xem phần Quyết định).

**Các quyết định đã thống nhất với người dùng (không bàn lại):**
- Cách tiếp cận trích xuất: **dựa trên prompt LLM**, tái sử dụng cổng Bifrost mà lệnh gọi VLM của `document-processor` và LLM client của `agent-bot` đã dùng — không huấn luyện mô hình NER riêng.
- Độ chi tiết (granularity): **chỉ ở cấp văn bản** (`sourceDocumentId`/`targetDocumentId`). Việc phân giải xuống cấp Điều/Khoản (`sourceNodeId`/`targetNodeId`) là một bước tiếp theo rõ ràng, nằm ngoài phạm vi kế hoạch này.

## Cách tiếp cận

### 1. Module mới: `server/src/reference-extraction/`

Đặt ngang hàng với `text-extraction/`, không gộp vào `crawl/` hay `persistence/` — vì nó được ba nơi sử dụng (`crawl.service.ts`, `chinhphu-crawl.service.ts`, phần backfill của `sync/`), cùng hình dạng cắt ngang (cross-cutting) mà `text-extraction/` đã có. Mô phỏng theo mẫu cổng (port) của `text-extraction/` (`text-extraction/document-text-extractor.ts` + `text-extraction.module.ts`, vốn cố tình giữ module mỏng — chỉ có providers, không có controller, không tự bind token — để việc bind DI token diễn ra ở nơi khác):

- `reference-extraction.module.ts` — chỉ khai báo providers (`BifrostReferenceExtractorService`, config), theo đúng hình dạng tối giản của `text-extraction.module.ts`.
- `reference-extraction.config.ts` — `registerAs('referenceExtraction', ...)`, cùng mẫu với `crawl/crawl.config.ts`.
- `llm-reference-extractor.ts` — interface cổng + DI token + kiểu `ExtractedReferenceCandidate`.
- `reference-extraction.prompt.ts` — chuỗi mẫu thuần (không phụ thuộc DI).
- `reference-extraction.parser.ts` — các hàm thuần: `chunkText`, `parseLlmResponse` (bóc code fence một cách phòng thủ trước khi `JSON.parse`, cùng thói quen phòng thủ như bước normalize của `document-processor`), `dedupeCandidates` (gộp các lần trích dẫn trùng lặp do chồng lấn giữa các chunk).
- `bifrost-reference-extractor.service.ts` — hiện thực thực tế, dùng SDK `openai` gọi tới Bifrost.
- `reference-extraction.service.ts` — điều phối: `extractAndPersist(documentId, ownCitationId, fullText)`.

**Việc ghi dữ liệu vẫn nằm bên trong `DocumentRepository`** — module mới không bao giờ đụng trực tiếp vào Drizzle; nó gọi các phương thức repository (bên dưới), giữ nguyên quy tắc hiện tại rằng `DocumentRepository` là nơi duy nhất ghi vào `document_reference`.

### 2. Thiết kế lệnh gọi LLM

- **Bắt buộc phải chia chunk**: `fullText` của một Bộ luật dài không thể đưa vừa một cách đáng tin cậy vào một lần completion. Chia theo ký tự và căn theo ranh giới dòng (`REFERENCE_EXTRACTION_CHUNK_CHARS`, mặc định 12000) có chồng lấn (`REFERENCE_EXTRACTION_CHUNK_OVERLAP_CHARS`, mặc định 800) để một trích dẫn không bị cắt ngang qua ranh giới chunk.
- **Mỗi lệnh gọi cho một chunk thực hiện cả trích xuất lẫn phân loại.** Hình dạng request theo đúng tiền lệ của `agent-bot/src/agent/agentService.ts` — lưu ý mẫu thực tế ở đó: `llmClient.ts` chỉ đơn giản là `createLlmClient()` trả về `new OpenAI({baseURL, apiKey})`; cách xử lý `reasoning_effort` thực sự nằm ở `agentService.ts`:
  ```ts
  const REASONING_EFFORT_NONE = 'none' as unknown as NonNullable<
    ChatCompletionCreateParamsNonStreaming['reasoning_effort']
  >;
  ...
  reasoning_effort: REASONING_EFFORT_NONE,
  ```
  Tái sử dụng chính xác cách ép kiểu này — bắt buộc phải có đối với deployment Bifrost/Qwen này.
- **Prompt chỉ yêu cầu trả về một mảng JSON**, mỗi phần tử ứng với một lần trích dẫn: `{ rawText, targetCitation: string|null, targetTitle: string|null, referenceType, changeType: string|null, confidence: number }`. Các hạng mục phân loại mô phỏng theo `RELATION_LABEL_MAP` của `vbpl.parser.ts` (dòng 32-177), giới hạn ở 9 loại mà việc "văn bản này luôn là nguồn" có ý nghĩa đối với một trích dẫn trong thân văn bản: `cites, amends, repeals, corrects, implements, guides, has_basis, explains, promulgates` — **không bao gồm `defines_term`** (comment trong schema đã dành riêng giá trị này cho một tính năng trích xuất định nghĩa thuật ngữ trong tương lai).
- **Không dùng chế độ `response_format` JSON** — cả lệnh gọi VLM của `document-processor` lẫn `agentService.ts` đều không dùng cơ chế này với deployment Bifrost hiện tại, nên đây là một cược chưa được kiểm chứng; thay vào đó dựa vào chỉ dẫn prompt chặt chẽ + parsing phòng thủ.
- **Retry: một tầng, không dùng bậc thang hai tầng như của `document-processor`.** Bậc thang đó tồn tại vì một job VLM chạy hàng chục phút; còn một lệnh gọi chat completion ở đây chỉ mất vài giây, và mọi điểm gọi đều đã được bọc trong try/catch (giống cách `extractTextReferences` hiện đang được gọi). Mặc định 3 lần thử (`REFERENCE_EXTRACTION_MAX_RETRIES`), backoff ngắn; lần retry sau lỗi parse sẽ kèm thêm chỉ dẫn sửa lỗi ("chỉ trả về mảng JSON"). Thất bại ở lần cuối thì ném lỗi — try/catch ở nơi gọi sẽ ghi log và tiếp tục.

### 3. Phân giải văn bản đích

Mở rộng `document.repository.ts`:
- Có `targetCitation` → tái sử dụng nguyên `findDocumentIdByCitation` (cùng tra cứu mà đường dẫn regex đang dùng).
- `targetCitation` là null, có `targetTitle` → hàm mới `findDocumentIdByTitle(title): Promise<string | null>`.
- Không có cả hai → `null` (coi như tham chiếu treo, giống hiện tại).

`document-matcher.ts` (bộ khớp mờ của workflow-A) **không thể tái sử dụng trực tiếp** — nó được định kiểu theo `ManifestEntry` (một manifest tệp phẳng nạp sẵn trong bộ nhớ) và giả định toàn bộ tập ứng viên đã được nạp sẵn; việc nạp toàn bộ `document.title` cho mỗi lần tra cứu sẽ không mở rộng được. Cái **có thể** tái sử dụng: thư viện `fuse.js` đã có sẵn trong `server/package.json`, và `foldDiacritics` của `text-normalize.util.ts` (đã không phụ thuộc DI — `text.normalize('NFD').replace(...).replace(/đ/gi, 'd')`, cùng hàm mà `document-matcher.ts` đang import).

`findDocumentIdByTitle` phiên bản 1: chuẩn hóa tiêu đề truy vấn bằng `foldDiacritics`, lọc sơ bộ bằng `ILIKE` trên Postgres (`LIMIT 100`) để lấy một tập ứng viên nhỏ `{id, title}`, xếp hạng bằng `Fuse.js` trong bộ nhớ (cùng ngưỡng 0.4 như quy ước của `document-matcher.ts`), trả về kết quả khớp cao nhất nếu dưới ngưỡng, ngược lại trả `null`. Việc nâng cấp lên `pg_trgm`/chỉ mục GIN là một bước tiếp theo rõ ràng nếu bộ lọc `ILIKE` tỏ ra thiếu chính xác — chưa xây dựng ở giai đoạn này.

**Chỉ ghi nhận, không sửa ở đây:** các endpoint chữa tham chiếu treo hiện có (`PATCH /sync/refs/document|all|batch`) suy ra lại số hiệu văn bản từ `raw_citation_text` để chữa tham chiếu treo — một tham chiếu treo chỉ có tên (không số hiệu) thì không có gì để suy ra, nên sẽ không tự chữa được ngay cả khi văn bản đích sau này được thu thập. Đáng ghi một dòng trong mô tả PR; không phải việc của kế hoạch này để sửa.

### 4. Kết nối (wiring) — chạy song song với bộ trích xuất regex, không thay thế nó

Bộ trích xuất regex miễn phí và đã đúng cho trường hợp trích dẫn có số hiệu. Giá trị của bước LLM nằm ở (a) các tham chiếu chỉ có tên, và (b) các văn bản vanban.chinhphu.vn — nơi mà *cả hai* bộ trích xuất đều chưa chạy hiện nay. Cả hai đều ghi qua cùng đường dẫn khử trùng lặp (dedup) hiện có của `DocumentRepository` — **tổng quát hóa, không nhân bản nó**: tách logic `dedupWhere` hiện đang bị lặp lại giữa `insertReferenceIfNotExists` (dòng 542) và `insertReferenceIfNotExistsCheck` (dòng 589) thành một hàm private dùng chung, rồi thêm `insertLlmReference(params: {..., confidence: number})` xây trên nền đó, đặt `extractionMethod: 'llm'`. Nếu LLM và đường dẫn regex đồng thuận về `(target, referenceType, changeType)`, khóa dedup hiện tại sẽ tự động gộp chúng thành một dòng; những trường hợp bất đồng thực sự sẽ tạo ra hai dòng — điều này chấp nhận được, vì hiện chưa có bên tiêu thụ nào phụ thuộc vào việc mỗi tham chiếu chỉ có đúng một dòng.

Ba điểm gọi, mỗi điểm thêm một try/catch mới ngay sau bước trích xuất hiện có, cùng điều kiện bảo vệ `if (parsed.fullText !== null)` đã có sẵn:
- `crawl.service.ts` `syncDocument`, ngay sau khối try/catch `extractTextReferences` hiện có (~dòng 281-286).
- `crawl.service.ts` `updateDocumentByUrl`, khối tương ứng (~dòng 403-410).
- `chinhphu-crawl.service.ts` `syncDocument` (~dòng 172-191) — **trong cùng thay đổi này, cũng kết nối luôn lệnh gọi regex `repo.extractTextReferences(documentId, parsed)` hiện có nhưng chưa từng được dùng cho nguồn này** (đã viết đầy đủ, chỉ là chưa từng được gọi cho nguồn này). Cả hai đặt trong cùng khối `if (parsed.fullText !== null)` đang bảo vệ `nodeRepo.syncNodes`.

**Backfill:** thêm endpoint mới `POST /sync/refs/extract-llm` (đặt song song với `POST /sync/refs/extract` hiện có, không phải một cờ chế độ (mode flag) gắn vào nó — để giữ nguyên hợp đồng của endpoint hiện có, đúng theo quy ước "một endpoint một việc" đã có). `SyncController.reExtractLlmRefs` → hàm mới `SyncService.reExtractLlmReferences(documentId)`, có cấu trúc y hệt `reExtractTextRefs` (`sync.service.ts` dòng 338-364): nạp `document.rawSource.fullText`, gọi `ReferenceExtractionService.extractAndPersist`, trả về số lượng. Đây là đường dẫn để backfill các văn bản chinhphu.vn một khi có toàn văn từ OCR, không phụ thuộc mạng vào vbpl.vn/chinhphu.vn.

### 5. Cấu hình — không cần migration schema

`extractionMethod`/`confidence` đã tồn tại sẵn trên `document_reference`; việc phân giải theo tiêu đề phiên bản 1 dùng `ILIKE` thông thường, không cần extension mới.

- `server/package.json`: thêm `"openai"` (khớp phiên bản đã ghim trong `agent-bot/package.json`).
- `server/src/config/env.validation.ts`: `REFERENCE_EXTRACTION_LLM_BASE_URL` (bắt buộc, dạng uri), `REFERENCE_EXTRACTION_LLM_API_KEY` (bắt buộc), `REFERENCE_EXTRACTION_LLM_MODEL` (bắt buộc), `REFERENCE_EXTRACTION_CHUNK_CHARS` (mặc định 12000), `REFERENCE_EXTRACTION_CHUNK_OVERLAP_CHARS` (mặc định 800), `REFERENCE_EXTRACTION_MAX_RETRIES` (mặc định 3), `REFERENCE_EXTRACTION_MIN_CONFIDENCE` (mặc định 0).
- `reference-extraction.config.ts` đọc các biến trên qua `registerAs`, theo đúng mẫu của `crawl.config.ts`.
- **Chính sách ghi dữ liệu**: mặc định `MIN_CONFIDENCE = 0` — ghi tất cả kèm theo điểm confidence thay vì lọc theo ngưỡng; hiện chưa có bên tiêu thụ thực tế nào phụ thuộc vào một ngưỡng confidence cụ thể (`GET /retrieve/references` thậm chí còn chưa expose cột này), nên việc âm thầm loại bỏ các dòng dưới ngưỡng sẽ chỉ che giấu thông tin mà một bên tiêu thụ trong tương lai có thể muốn lọc.

### 6. Kiểm chứng

Unit test:
- `reference-extraction.parser.spec.ts` — hành vi ranh giới/chồng lấn của `chunkText`, `parseLlmResponse` với đầu vào hợp lệ/có code fence/rác, `dedupeCandidates`.
- `bifrost-reference-extractor.service.spec.ts` — mock client `openai` theo cách các spec của `agent-bot` đang mock `chat.completions.create`; kiểm tra hình dạng request (cách ép kiểu `reasoning_effort`, model, nội dung chunk), đường dẫn retry sửa lỗi khi parse thất bại, và việc thất bại ở lần cuối sẽ ném lỗi.
- `reference-extraction.service.spec.ts` — dùng cổng đã mock, kiểm tra nhánh phân giải theo citation-vs-title, kiểm tra `insertLlmReference` nhận đúng `extractionMethod`/`confidence`.
- Mở rộng `persistence/document.repository.integration.spec.ts` (spec tích hợp hiện có dùng better-sqlite3) với các trường hợp insert/dedup thực tế cho `insertLlmReference` và `findDocumentIdByTitle`.

Kiểm chứng thủ công đầu-cuối, không cần truy cập mạng tới vbpl.vn/vanban.chinhphu.vn (giống lý do `reExtractTextReferences`/`POST /sync/refs/extract` được thiết kế thành các phương thức backfill không phụ thuộc mạng ngay từ đầu):
1. Chọn một văn bản bất kỳ đã được đồng bộ, có `document.rawSource.fullText` khác null, trong Postgres dev cục bộ.
2. Gọi `POST /sync/refs/extract-llm` với `documentId` của văn bản đó — chỉ cần cổng Bifrost cục bộ khả dụng, một phụ thuộc riêng đã hoạt động sẵn, độc lập với các phát hiện về khả năng truy cập vbpl.vn trong phiên làm việc này.
3. Kiểm tra bằng `SELECT * FROM document_reference WHERE source_document_id = '<id>' AND extraction_method = 'llm'` (lưu ý DTO hiện tại của `GET /retrieve/references` chưa expose `confidence`/`extractionMethod` — cần truy vấn SQL trực tiếp trừ khi DTO đó được mở rộng, việc này nằm ngoài phạm vi ở đây).
4. Kiểm tra offline bằng fixture (phản hồi nhanh, không cần gọi model thật): một đoạn văn viết tay gồm một trích dẫn có số hiệu + một tham chiếu chỉ có tên, đưa qua `chunkText`/`parseLlmResponse`/bước phân giải với một phản hồi JSON giả lập viết tay đóng vai LLM.

### Các tệp quan trọng
- `server/src/persistence/document.repository.ts` (mở rộng: hàm dedup dùng chung, `insertLlmReference`, `findDocumentIdByTitle`)
- `server/src/persistence/schema/document-reference.schema.ts` (không thay đổi — đã hỗ trợ sẵn việc này)
- `server/src/crawl/crawl.service.ts`, `server/src/crawl/chinhphu-crawl.service.ts` (kết nối)
- `server/src/sync/sync.controller.ts`, `server/src/sync/sync.service.ts` (endpoint backfill mới)
- `server/src/crawl/vbpl.parser.ts` (`RELATION_LABEL_MAP`, tham chiếu cho các hạng mục trong prompt — không sửa)
- `server/src/config/env.validation.ts`
- `agent-bot/src/agent/agentService.ts` (mẫu để mô phỏng cho lệnh gọi Bifrost — không sửa)
