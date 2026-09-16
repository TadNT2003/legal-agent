# Trích xuất tham chiếu chéo văn bản pháp luật bằng LLM

## Bối cảnh

Ba khoảng trống sau là động lực cho kế hoạch này:

1. **Văn bản nguồn từ vanban.chinhphu.vn không có bất kỳ dòng `document_reference` nào, một cách vĩnh viễn, theo đúng thiết kế hiện tại** — nguồn này không có tab quan hệ "Lược đồ", và (cho đến khi `document-processor` OCR xong một tệp đính kèm) cũng không có toàn văn. `ChinhPhuCrawlService.syncDocument` thậm chí chưa từng gọi tới bộ trích xuất regex đã có sẵn.
2. **Bộ trích xuất regex hiện tại chỉ nhận diện được trích dẫn có số hiệu.** `document.repository.ts`'s `extractBodyReferences`/`classifyBodyReference` (~dòng 794-843) khớp theo mẫu số hiệu văn bản (`CITATION_RE`, ví dụ `63/2024/NĐ-CP`) và phân loại dựa trên từ khóa xung quanh. Một tham chiếu chỉ nêu tên luật mà không có số hiệu — ví dụ "Điều 3 Bộ luật Dân sự" — thì vô hình với bộ trích xuất này, trên cả hai nguồn, kể cả vbpl.vn.
3. **Ngay cả ở những nơi có dữ liệu quan hệ tất định** (Lược đồ của vbpl.vn, 11 hạng mục quan hệ tự thân của congbao.chinhphu.vn) **thì dữ liệu đó vẫn cực kỳ thô sơ, thiếu sót trên thực tế** — không phải suy đoán mà là quan sát trực tiếp qua nhiều lần evaluation của dự án (`docs/monitoring/law-index-flagged-documents.md`). Với một hệ thống dữ liệu pháp luật, thiếu sót tham chiếu chéo là điểm yếu chí mạng. **Quyết định:** thay vì thêm một lớp LLM chạy song song để bù đắp, khối trích xuất mới này — gọi tắt là **"Stage C"** trong suốt tài liệu, gồm module `reference-extraction/` (§1) cộng các điểm kết nối ở §4 — sẽ **thay thế hoàn toàn** cả hai đường ghi tất định hiện có (`upsertRelations` và `extractTextReferences`) trên cả 3 luồng nguồn — lý do thực dụng hơn là chỉ "chuẩn hơn": một luồng trích xuất duy nhất (dù mới, dựa trên LLM) thì đo được đúng/sai và cải thiện dần theo thời gian (đúng tinh thần các đợt evaluation `document-processor` đã làm với seal self-report), còn hơn giữ một luồng "đã test, đã kiểm chứng" nhưng chạy trên nguồn dữ liệu vốn đã sai/thiếu ngay từ đầu.

Việc điều tra riêng về khả năng truy cập vbpl.vn trong phiên làm việc này cho thấy vanban.chinhphu.vn nhiều khả năng sẽ chiếm tỷ trọng ngày càng lớn trong kho dữ liệu ở một số môi trường — càng củng cố lý do nên có một luồng trích xuất duy nhất, đồng nhất trên cả 3 nguồn, thay vì 3 cơ chế lệch nhau (2 tất định chất lượng khác nhau + 1 hoàn toàn vắng mặt) như hiện tại.

Schema của `document_reference` **đã được xây dựng sẵn để đón đầu việc này**: enum `extractionMethod` (`deterministic`/`llm` — hiện chưa từng được đặt thành `'llm'` bởi bất kỳ đoạn code nào) và `confidence: real` (hiện luôn là null) đã tồn tại sẵn, chỉ là chưa được điền dữ liệu. Sau khi kế hoạch này triển khai, giá trị `'deterministic'` chỉ còn ý nghĩa lịch sử (các dòng ghi trước đó) — không còn đoạn code nào ghi mới với giá trị này. `sourceNodeId`/`targetNodeId` (→ `document_node.id`) cũng đã tồn tại sẵn nhưng bị cố tình hoãn lại trong kế hoạch này (xem phần Quyết định).

**Các quyết định đã thống nhất với người dùng (không bàn lại):**
- Cách tiếp cận trích xuất: **dựa trên prompt LLM**, tái sử dụng cổng Bifrost mà lệnh gọi VLM của `document-processor` và LLM client của `agent-bot` đã dùng — không huấn luyện mô hình NER riêng.
- Độ chi tiết (granularity): **chỉ ở cấp văn bản** (`sourceDocumentId`/`targetDocumentId`). Việc phân giải xuống cấp Điều/Khoản (`sourceNodeId`/`targetNodeId`) là một bước tiếp theo rõ ràng, nằm ngoài phạm vi kế hoạch này.
- **Phạm vi thay thế: Stage C là nguồn `document_reference` DUY NHẤT, trên cả 3 luồng nguồn** (vbpl.vn, congbao.chinhphu.vn, vanban.chinhphu.vn). `upsertRelations` và `extractTextReferences` — cùng các bảng ánh xạ nhãn quan hệ đứng sau chúng (`RELATION_LABEL_MAP` của vbpl, `CONGBAO_RELATION_LABEL_MAP` của congbao) — bị **xóa hẳn** khỏi đường ghi `document_reference`: không chạy song song, không giữ lại làm dữ liệu đối chiếu.
- **Thêm 2 cột `source_citation`/`target_citation` vào `document_reference`** (§3) — chỉ mới chốt phần "thêm cột gì", **chưa chốt lý do nghiệp vụ cụ thể lẫn cách dùng** (điền lúc nào, có phục vụ heal dangling-ref không, có ảnh hưởng dedup không) — sẽ bổ sung sau khi người dùng thiết kế xong luồng xử lý Stage C. Khác các mục còn lại trong danh sách này ở chỗ đây là quyết định **một phần**, không phải "không bàn lại" trọn vẹn.
- **"Hợp nhất" (văn bản hợp nhất) quay lại làm một `reference_type` mới: `consolidates`** — thay cho 2 cột document-level `isConsolidated`/`consolidatesDocumentId`, bị **xóa hẳn**. Lịch sử: `consolidated_by` từng bị loại khỏi `reference_type` vì "redundant" với 2 cột đó (comment gốc trong `legal-agent.dbml`) — đúng vào lúc hệ thống còn dựa vào Lược đồ vbpl.vn tất định, tách biệt khỏi đường ghi `document_reference`. Giờ Stage C đọc thẳng full text để suy ra mọi loại tham chiếu, lý do tách biệt đó không còn — gộp hợp nhất vào `document_reference` để thừa hưởng dedup + cơ chế heal dangling-ref sẵn có (`PATCH /sync/refs/*`), và bỏ luôn giới hạn 1-target-duy-nhất của cột FK đơn (một văn bản hợp nhất thực tế thường gộp nhiều văn bản gốc). Đặt tên **`consolidates`**, không phải `consolidated_by` như đề xuất gốc — vì khớp đúng chiều duy nhất Stage C trích được: văn bản hợp nhất (nguồn) tự khai trong chính full text của nó rằng nó hợp nhất văn bản nào (đích); chiều ngược lại (văn bản gốc tự biết mình sẽ bị hợp nhất trong tương lai) không thể trích từ full text của văn bản gốc bất kể cào lúc nào, và **hệ thống hiện tại cũng chưa từng dùng chiều đó một cách có cấu trúc** (`consolidatedIntoRawTitles` trước giờ chỉ nằm trong `rawSource` jsonb thô, không cột nào đọc) — nên đây không phải một hồi quy mới. Hệ quả: kế hoạch này **cần một migration schema thật** (xem §5, mục tiêu đề cũ "không cần migration schema" không còn đúng) và cần sửa `docs/schema/legal-agent.dbml` cho khớp.

## Cách tiếp cận

### 1. Module mới: `server/src/reference-extraction/`

Đặt ngang hàng với `text-extraction/`, không gộp vào `crawl/` hay `persistence/` — vì nó được bốn nơi sử dụng (`crawl.service.ts`, `congbao-crawl.service.ts`, `chinhphu-crawl.service.ts`, phần backfill của `sync/`), cùng hình dạng cắt ngang (cross-cutting) mà `text-extraction/` đã có. Mô phỏng theo mẫu cổng (port) của `text-extraction/` (`text-extraction/document-text-extractor.ts` + `text-extraction.module.ts`, vốn cố tình giữ module mỏng — chỉ có providers, không có controller, không tự bind token — để việc bind DI token diễn ra ở nơi khác):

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
- **Prompt chỉ yêu cầu trả về một mảng JSON**, mỗi phần tử ứng với một lần trích dẫn: `{ rawText, targetCitation: string|null, targetTitle: string|null, referenceType, changeType: string|null, confidence: number }`. Các hạng mục phân loại mô phỏng theo `RELATION_LABEL_MAP` của `vbpl.parser.ts` (dòng 32-177, dùng làm tham khảo thiết kế một lần — bản thân map này bị xóa ở §4a, không phải một dependency còn sống của prompt), giới hạn ở **10 loại** mà việc "văn bản này luôn là nguồn" có ý nghĩa: `cites, amends, repeals, corrects, implements, guides, has_basis, explains, promulgates, consolidates` — **không bao gồm `defines_term`** (comment trong schema đã dành riêng giá trị này cho một tính năng trích xuất định nghĩa thuật ngữ trong tương lai). `consolidates` (xem Bối cảnh) khác 9 loại kia ở **vị trí** tín hiệu xuất hiện — không rải trong thân văn bản như trích dẫn thông thường, mà thường nằm ở phần mở đầu của một "Văn bản hợp nhất" (citation dạng `.../VBHN-...`), nơi nó tự liệt kê rõ văn bản gốc + các văn bản sửa đổi mà nó gộp lại — nhưng vẫn khớp đúng mẫu chung "nguồn tự khai nó tham chiếu tới đích" nên không cần xử lý gì khác trong prompt/parser.
- **Không dùng chế độ `response_format` JSON** — cả lệnh gọi VLM của `document-processor` lẫn `agentService.ts` đều không dùng cơ chế này với deployment Bifrost hiện tại, nên đây là một cược chưa được kiểm chứng; thay vào đó dựa vào chỉ dẫn prompt chặt chẽ + parsing phòng thủ.
- **Retry: một tầng, không dùng bậc thang hai tầng như của `document-processor`.** Bậc thang đó tồn tại vì một job VLM chạy hàng chục phút; còn một lệnh gọi chat completion ở đây chỉ mất vài giây, và mọi điểm gọi đều đã được bọc trong try/catch (giống cách `extractTextReferences` hiện đang được gọi). Mặc định 3 lần thử (`REFERENCE_EXTRACTION_MAX_RETRIES`), backoff ngắn; lần retry sau lỗi parse sẽ kèm thêm chỉ dẫn sửa lỗi ("chỉ trả về mảng JSON"). Thất bại ở lần cuối thì ném lỗi — try/catch ở nơi gọi sẽ ghi log và tiếp tục.

### 3. Phân giải văn bản đích

Mở rộng `document.repository.ts`:
- Có `targetCitation` → tái sử dụng nguyên `findDocumentIdByCitation` (`document.repository.ts` dòng 186) — hàm tra cứu dùng chung, không riêng cho đường regex sắp xóa: đã được `sync.service.ts`'s dangling-ref healing và `opensearch.service.ts` dùng độc lập, nên không bị ảnh hưởng bởi việc xóa `upsertRelations`/`extractTextReferences` ở §4a.
- `targetCitation` là null, có `targetTitle` → hàm mới `findDocumentIdByTitle(title): Promise<string | null>`.
- Không có cả hai → `null` (coi như tham chiếu treo, giống hiện tại).

`document-matcher.ts` (bộ khớp mờ của workflow-A) **không thể tái sử dụng trực tiếp** — nó được định kiểu theo `ManifestEntry` (một manifest tệp phẳng nạp sẵn trong bộ nhớ) và giả định toàn bộ tập ứng viên đã được nạp sẵn; việc nạp toàn bộ `document.title` cho mỗi lần tra cứu sẽ không mở rộng được. Cái **có thể** tái sử dụng: thư viện `fuse.js` đã có sẵn trong `server/package.json`, và `foldDiacritics` của `text-normalize.util.ts` (đã không phụ thuộc DI — `text.normalize('NFD').replace(...).replace(/đ/gi, 'd')`, cùng hàm mà `document-matcher.ts` đang import).

`findDocumentIdByTitle` phiên bản 1: chuẩn hóa tiêu đề truy vấn bằng `foldDiacritics`, lọc sơ bộ bằng `ILIKE` trên Postgres (`LIMIT 100`) để lấy một tập ứng viên nhỏ `{id, title}`, xếp hạng bằng `Fuse.js` trong bộ nhớ (cùng ngưỡng 0.4 như quy ước của `document-matcher.ts`), trả về kết quả khớp cao nhất nếu dưới ngưỡng, ngược lại trả `null`. Việc nâng cấp lên `pg_trgm`/chỉ mục GIN là một bước tiếp theo rõ ràng nếu bộ lọc `ILIKE` tỏ ra thiếu chính xác — chưa xây dựng ở giai đoạn này.

**Chỉ ghi nhận, không sửa ở đây:** các endpoint chữa tham chiếu treo hiện có (`PATCH /sync/refs/document|all|batch`) suy ra lại số hiệu văn bản từ `raw_citation_text` để chữa tham chiếu treo — một tham chiếu treo chỉ có tên (không số hiệu) thì không có gì để suy ra, nên sẽ không tự chữa được ngay cả khi văn bản đích sau này được thu thập. Đáng ghi một dòng trong mô tả PR; không phải việc của kế hoạch này để sửa.

**Quyết định mới, lý do đầy đủ sẽ bổ sung sau (đang chờ thiết kế chi tiết luồng Stage C từ người dùng):** thêm 2 cột mới `source_citation`/`target_citation` (varchar, nullable) vào `document_reference`. Ghi nhận trước phần "cái gì", chưa có phần "vì sao" đầy đủ — không tự suy diễn lý do nghiệp vụ ở đây để tránh sai lệch với thiết kế thật khi được cung cấp.

Quan sát kỹ thuật thuần túy (không phải lý do nghiệp vụ, chỉ là điểm khớp sẵn có đáng chú ý): schema hiện tại **không lưu citation đã chuẩn hóa ở dạng riêng** cho cả 2 chiều —
- `target_citation`: candidate của Stage C đã có sẵn field `targetCitation` (chuỗi citation sạch, do LLM tự phân giải — khác `rawText`/`raw_citation_text` vốn là nguyên văn chưa chuẩn hóa) nhưng hiện tại chỉ dùng tạm thời để tra `findDocumentIdByCitation` rồi bỏ đi, không có cột nào giữ lại giá trị này kể cả khi resolve thất bại (tham chiếu treo) lẫn khi thành công.
- `source_citation`: chữ ký `extractAndPersist(documentId, ownCitationId, fullText)` (§1) **đã nhận sẵn `ownCitationId` làm tham số** nhưng đến giờ chưa có nơi nào lưu nó vào `document_reference` — tham số này tồn tại mà chưa từng được dùng để ghi cột nào.

Hai điểm trên chỉ là ghi nhận tình trạng code hiện tại khớp với việc thêm 2 cột này về mặt kỹ thuật, **không phải căn cứ cho quyết định** — chờ người dùng cung cấp thiết kế Stage C đầy đủ trước khi quyết cách 2 cột này được điền/dùng thực tế (vd điền lúc nào, có phục vụ heal dangling-ref hay không, có ảnh hưởng khóa dedup không).

### 4. Kết nối (wiring) — thay thế hoàn toàn bộ trích xuất tất định hiện có, không chạy song song

**4a. Gỡ bỏ đường ghi tất định.** Xóa hẳn, không để lại dead code:
- `document.repository.ts`: `upsertRelations` (~dòng 475), `extractTextReferences`/`extractBodyReferences`/`classifyBodyReference` (~dòng 633, ~794-843), và `CITATION_RE` nếu không còn nơi nào khác dùng. Kéo theo phải dọn luôn phần test tương ứng trong `document.repository.integration.spec.ts` (`describe('upsertRelations'...)`, `describe('extractTextReferences'...)`, và 2 khối "additional coverage" của cả hai) — đây là phần việc không nhỏ, cần tính vào effort.
- `crawl.service.ts`: bỏ lệnh gọi `repo.upsertRelations(documentId, parsed)` và khối try/catch `extractTextReferences` trong cả `syncDocument` (~dòng 279-286) và `updateDocumentByUrl` (~dòng 403-410).
- `congbao-crawl.service.ts`: bỏ lệnh gọi `documentRepo.upsertRelations(documentId, { relations: parsed.relations })` (~dòng 79-81) — **đây là điểm thứ 4, trước đây bị bỏ sót khỏi bản kế hoạch gốc**; theo doc comment của chính file này, congbao có "curated relations graph (11 categories)" riêng, tức cùng diện phải thay thế như vbpl, không phải chỉ vbpl.vn mới cần sửa.
- `chinhphu-crawl.service.ts`: không có gì để gỡ (nguồn này chưa từng gọi 2 hàm trên).
- `vbpl.parser.ts`'s `RELATION_LABEL_MAP` (~dòng 32-177) và `congbao.parser.ts`'s `CONGBAO_RELATION_LABEL_MAP` trở thành dead code sau khi gỡ `upsertRelations` — xóa luôn, sau khi xác nhận không còn chỗ nào khác import chúng.
- **`document.repository.ts`'s logic hợp nhất cũng bị xóa, không chỉ chuyển chỗ:** `isConsolidated`/`consolidatesDocumentId` computation trong `upsertDocument` (~dòng 346-350), 2 field tương ứng trong `values`/`rawSource` (~dòng 368-369, 375-377), và hàm riêng `resolveFirstCitation` (~dòng 530-540, chỉ được dùng cho việc này, an toàn xóa cả hàm). `rawSource`'s shape rút gọn còn `{ fullText, scrapedAt, sourceUrl }` — bỏ `consolidatesRawTitles`/`consolidatedIntoRawTitles`.
- **`vbpl.parser.ts`'s `parseRelations()` (dòng 342-389) bị xóa toàn bộ** — không chỉ nhánh `RELATION_LABEL_MAP`, mà cả nhánh `CONSOLIDATION_LABELS` (dòng 179+) xử lý "Văn bản hợp nhất"/"Văn bản được hợp nhất", vì input của nó (`raw.relations`, từ tab `luoc-do`) không còn tồn tại (xem bullet tiếp theo). Kéo theo xóa `ParsedVbplDocument.relations`/`.consolidation` (`parseVbplPage`, dòng 391-402) và interface `VbplConsolidation` (`vbpl-document.interface.ts` dòng 94, cùng comment "Consolidation... tracked separately" ngay phía trên nó — comment đó phản ánh đúng kiến trúc CŨ, hết hiệu lực sau thay đổi này).
- **Quyết định: dừng luôn việc tải tab `luoc-do` của vbpl.vn — an toàn vì Stage C giờ tự suy ra cả hợp nhất lẫn quan hệ khác từ full text, không cần dữ liệu riêng của tab này nữa.** (Đây là điểm đã chốt lại sau khi phát hiện `parsed.consolidation` cũng nằm chung tab với `relations` — xem lịch sử trao đổi; ban đầu tưởng xóa tab sẽ làm mất tín hiệu hợp nhất, nhưng vì `consolidates` giờ được Stage C trích từ full text độc lập với tab này, rủi ro đó không còn.) `VbplClientService.fetchDocument()` (`vbpl-client.service.ts` dòng 158-201) hiện tải 4 tab mỗi văn bản: full text, `thuoc-tinh`, `luoc-do` (dòng 177-178, `extractRelations` dòng 860), và `hien-thi-pdf` (qua `fetchOriginalDocumentUrls`, dùng cho tải văn bản gốc — không liên quan relations/hợp nhất, **giữ nguyên**). Xóa hẳn đoạn `throttledGoto(withTabQuery(url, 'luoc-do'))` + `extractRelations`, cùng `RawVbplPage.relations`/`RawRelationSection` — còn 3 tab/văn bản thay vì 4, giảm thật một lượt tải có throttle mỗi văn bản (chi phí đáng kể theo các đợt evaluation trước).
  **Lưu ý bất đối xứng với congbao:** `CongbaoClientService.fetchDocumentPage()` (`congbao-client.service.ts` dòng 203-232) lấy relations **cùng lúc** với attributes/download links trong **một** lượt tải trang duy nhất (`extractCongbaoPageData`, theo đúng doc comment của chính file — Lược đồ của congbao render trong cùng DOM, không phải tab riêng như vbpl) — nên không có lượt tải nào để cắt bớt ở phía congbao; xóa `upsertRelations`/`CONGBAO_RELATION_LABEL_MAP` ở đây chỉ là dọn code viết-mà-không-ai-đọc, không tiết kiệm thời gian cào. Có thể bỏ luôn field `relations` khỏi `RawCongbaoPage`/`extractCongbaoPageData` cho gọn, nhưng không bắt buộc vì không có lợi ích hiệu năng. (Congbao không có khái niệm "văn bản hợp nhất" riêng trong 11 hạng mục quan hệ của nó, nên không có phần tương ứng cần dọn ở đây.)

**4b. Đường ghi mới — chỉ chạy khi Gate 3 ("cấu trúc lạ") đã PASS.** Gate 3 là `DocumentNodeRepository.syncNodes()` (`document-node.repository.ts` dòng 120), gọi giống hệt nhau từ cả 4 điểm sync tài liệu; khi `outcome === 'rejected'`, `NodeSyncRejectedError` rollback nguyên transaction bao gồm cả dòng `document` — nên "ngay sau gate, khi Có" dịch chính xác thành điều kiện **`syncResult.outcome === 'synced'`** (tương đương `index_scope: 'full'`), chặt hơn điều kiện `parsed.fullText !== null` của bản nháp trước — loại tự động cả DOC/RTF, seal-reject, và cấu trúc-lạ-reject. Vì lệnh gọi LLM chậm (giây, không phải mili-giây) và không cần rollback cùng document/node, **Stage C phải chạy ngoài transaction**, sau khi transaction của Gate 3 đã commit thành công — khác với `upsertRelations`/`extractTextReferences` cũ vốn chạy *trong* transaction đó.

Vì không còn field nào ở lớp gọi ngoài phân biệt được `synced`/`empty`/`rejected` (return type hiện tại của cả 4 method — `syncDocument`/`updateDocumentByUrl` của `crawl.service.ts`, `syncDocument` của `congbao-crawl.service.ts`/`chinhphu-crawl.service.ts` — chỉ trả `documentId`/`changed`/`skippedReason`, không có outcome của node-sync), cần mở rộng thêm field (vd `nodeSyncOutcome`) trên return type của cả 4 method để lớp gọi biết khi nào nên kích hoạt Stage C. 4 điểm gọi, mỗi điểm một try/catch mới ngay sau khi transaction resolve thành công và `nodeSyncOutcome === 'synced'`:
- `crawl.service.ts` `syncDocument`.
- `crawl.service.ts` `updateDocumentByUrl`.
- `congbao-crawl.service.ts` `syncDocument`.
- `chinhphu-crawl.service.ts` `syncDocument`.

**Dedup đơn giản hơn so với bản nháp trước:** vì không còn đường ghi tất định nào chạy song song, `insertLlmReference` chỉ cần idempotent với chính nó (re-sync `force: true`, hoặc backfill chạy lại lần 2 trên cùng văn bản) — không còn tình huống phải hòa giải LLM-vs-regex bất đồng. Vẫn tổng quát hóa `dedupWhere` (hiện lặp lại giữa `insertReferenceIfNotExists` dòng 542 và `insertReferenceIfNotExistsCheck` dòng 589) thành một hàm private dùng chung làm nền cho `insertLlmReference`, nhưng lý do giờ đơn giản là tái sử dụng, không phải để hòa giải 2 nguồn.

**Backfill:** thêm endpoint mới `POST /sync/refs/extract-llm` (đặt song song với `POST /sync/refs/extract` hiện có, không phải một cờ chế độ (mode flag) gắn vào nó — để giữ nguyên hợp đồng của endpoint hiện có, đúng theo quy ước "một endpoint một việc" đã có). `SyncController.reExtractLlmRefs` → hàm mới `SyncService.reExtractLlmReferences(documentId)`, có cấu trúc y hệt `reExtractTextRefs` (`sync.service.ts` dòng 338-364): nạp `document.rawSource.fullText`, gọi `ReferenceExtractionService.extractAndPersist`, trả về số lượng. Đây là đường dẫn để backfill các văn bản chinhphu.vn một khi có toàn văn từ OCR, không phụ thuộc mạng vào vbpl.vn/chinhphu.vn — và giờ còn là đường **duy nhất** để lấp `document_reference` cho **toàn bộ corpus đã sync từ trước**.

**Quyết định: xóa sạch dữ liệu `document_reference` cũ, tái tạo lại toàn bộ bằng Stage C — không giữ lại gì.** Không chạy song song, không giữ dòng `deterministic` làm lịch sử. Đây là một thao tác migration một lần, thực hiện khi rollout:
1. `DELETE FROM document_reference;` (mọi dòng hiện có đều là `extractionMethod: 'deterministic'`, không có ngoại lệ cần giữ) — thao tác xóa dữ liệu thật trên Postgres, **cần xác nhận trực tiếp ngay trước khi chạy**, không tự động hóa như một phần triển khai code.
2. Chạy `POST /sync/refs/extract-llm` cho **toàn bộ** document đã sync có `rawSource.fullText != null` (bất kể nguồn vbpl/congbao/vanban) — không có network dependency vào vbpl.vn/congbao/vanban vì đọc thẳng từ Postgres.
3. **Không cần thêm endpoint batch mới cho việc này** — coi đây là một đợt backfill một-lần, chạy đúng kỷ luật đã có trong CLAUDE.md's "Running a law-index scrape/backfill pass": liệt kê document id qua `GET /retrieve` (phân trang), chunk ~20 để kiểm tra ổn định rồi ~50/đợt, theo dõi danh sách còn lại qua file CSV tạm giống các đợt backfill trước — không xây một endpoint "sync toàn bộ corpus" chuyên dụng cho một việc chỉ chạy một lần.
4. **Dự trù thời gian thực tế**: mỗi document dài phải chunk (12.000 ký tự/chunk) → nhiều lệnh gọi LLM tuần tự; với quy mô toàn corpus (~3.000+ document theo tình trạng hiện tại), đây là một đợt chạy nhiều ngày, tương tự thời lượng các đợt evaluation `document-processor` trước — không phải một lệnh chạy trong vài phút.

### 5. Cấu hình — cần một migration schema thật (khác với đánh giá ban đầu)

`extractionMethod`/`confidence` đã tồn tại sẵn trên `document_reference` — phần đó đúng như đánh giá ban đầu, không cần gì thêm. Nhưng 2 quyết định sau đổi lại kết luận "không cần migration": đưa "hợp nhất" trở lại làm `reference_type` (xem Bối cảnh), và thêm `source_citation`/`target_citation` (§3). Cần 1 migration Drizzle thật, gồm các việc sau (có thể gộp 1 file hoặc tách theo quyết định nào chốt trước — chưa bắt buộc gộp):
1. Thêm giá trị `'consolidates'` vào `referenceTypeEnum` (`document-reference.schema.ts`) — `ALTER TYPE reference_type ADD VALUE 'consolidates'`.
2. Xóa 2 cột `is_consolidated`/`consolidates_document_id` khỏi bảng `document` (`document.schema.ts`, dòng 76 và 82-84) — `ALTER TABLE document DROP COLUMN is_consolidated, DROP COLUMN consolidates_document_id`.
3. Thêm 2 cột `source_citation varchar`/`target_citation varchar` (nullable) vào `document_reference` (`document-reference.schema.ts`) — `ALTER TABLE document_reference ADD COLUMN source_citation varchar, ADD COLUMN target_citation varchar`. Chưa chốt: có cần index trên 1 hoặc cả 2 cột này không — phụ thuộc cách chúng thực sự được truy vấn, chưa biết vì lý do nghiệp vụ chưa có (xem §3).

**Lưu ý vận hành:** `server/src/persistence/migrations/meta/` hiện đang thiếu snapshot cho 2 migration trước đó (0006, 0007 — xem ghi chú riêng trong CLAUDE.md's Architecture section, "Known gap, found while moving this"), khiến `drizzle-kit`'s last tracked state chỉ dừng ở `0005_snapshot.json`. Chạy `npm run db:generate` cho migration này nhiều khả năng sẽ đề xuất tái tạo luôn các thay đổi của 0006/0007 (index đã tồn tại) như một phần của migration mới — cần rà kỹ file migration sinh ra trước khi áp dụng, tách phần thật (enum + drop column) khỏi phần trùng lặp giả, đúng như cách gap đó đã được xử lý trước đây (xóa migration/snapshot giả, khôi phục `_journal.json`, không áp dụng phần trùng).

Phần cấu hình biến môi trường không đổi so với đánh giá ban đầu (việc phân giải theo tiêu đề phiên bản 1 dùng `ILIKE` thông thường, không cần extension mới):

- `server/package.json`: thêm `"openai"` (khớp phiên bản đã ghim trong `agent-bot/package.json`).
- `server/src/config/env.validation.ts`: `REFERENCE_EXTRACTION_LLM_BASE_URL` (bắt buộc, dạng uri), `REFERENCE_EXTRACTION_LLM_API_KEY` (bắt buộc), `REFERENCE_EXTRACTION_LLM_MODEL` (bắt buộc), `REFERENCE_EXTRACTION_CHUNK_CHARS` (mặc định 12000), `REFERENCE_EXTRACTION_CHUNK_OVERLAP_CHARS` (mặc định 800), `REFERENCE_EXTRACTION_MAX_RETRIES` (mặc định 3), `REFERENCE_EXTRACTION_MIN_CONFIDENCE` (mặc định 0).
- `reference-extraction.config.ts` đọc các biến trên qua `registerAs`, theo đúng mẫu của `crawl.config.ts`.
- **Chính sách ghi dữ liệu**: mặc định `MIN_CONFIDENCE = 0` — ghi tất cả kèm theo điểm confidence thay vì lọc theo ngưỡng; hiện chưa có bên tiêu thụ thực tế nào phụ thuộc vào một ngưỡng confidence cụ thể (`GET /retrieve/references` thậm chí còn chưa expose cột này), nên việc âm thầm loại bỏ các dòng dưới ngưỡng sẽ chỉ che giấu thông tin mà một bên tiêu thụ trong tương lai có thể muốn lọc.

### 6. Phát hiện liên quan trong lúc soạn kế hoạch này: "Căn cứ ban hành" không được lưu vào `document_node`

Phát hiện khi tìm hiểu cách nội dung văn bản được phân tầng, để trả lời câu hỏi liệu Stage C có đủ dữ liệu nguồn cho `has_basis` hay không. Khối "Căn cứ Hiến pháp...; Căn cứ Luật...;" ngay sau tên văn bản (Điều 62, Nghị định 78/2025/NĐ-CP, khái niệm "Căn cứ ban hành văn bản") — nằm trước Điều 1/Chương I — **hiện không được lưu vào bất kỳ `document_node` nào**. `parseDocumentBody`'s vòng lặp chính rơi vào nhánh cuối cùng (`document-node.parser.ts` dòng 1165-1169): mọi dòng xuất hiện trước khi node cấu trúc đầu tiên (Chương/Điều/Phần) được mở đều bị bỏ qua vì `stack` rỗng lúc đó — không có `node_type` nào trong 8 giá trị hiện có (`phan, chuong, muc, tieu_muc, dieu, khoan, diem, phu_luc`) dành cho nó. Nội dung vẫn còn nguyên trong `document.rawSource.fullText` (jsonb thô) — chỉ là vắng mặt trong cây cấu trúc.

**Vì sao thuộc về kế hoạch này, không phải một ticket riêng:** khối "Căn cứ" chính là nơi các tham chiếu loại `has_basis` (§2 — "Căn cứ ban hành" legal-basis relationship) tồn tại trong văn bản nguồn. Stage C đọc thẳng `fullText` (không qua `document_node`) nên **trích xuất document-level `has_basis` không bị chặn ngay bây giờ** — nhưng phân giải xuống cấp node (`sourceNodeId`/`targetNodeId`, đã nêu ở phần Quyết định là bước tiếp theo ngoài phạm vi kế hoạch này) sẽ **vĩnh viễn không có `sourceNodeId` hợp lệ để gắn cho bất kỳ tham chiếu `has_basis` nào**, vì node nguồn của nó không tồn tại — trừ khi sửa từ bây giờ. Sửa cùng đợt với kế hoạch này để tránh phải quay lại đúng chỗ này lần thứ hai khi làm node-level resolution.

**6a. `node_type` mới: `can_cu`.**
- Thêm `can_cu` vào `nodeTypeEnum` (`document-node.schema.ts`) — cần migration schema thật (`ALTER TYPE node_type ADD VALUE 'can_cu'`), có thể gộp chung 1 đợt rollout với migration `consolidates` ở §5, không bắt buộc.
- `document-node.parser.ts`: thêm state mới (mô phỏng `phuLucNode`/`phuLucRawOrdinal`) để gom mọi dòng "Căn cứ ..." + dòng "... ban hành:" theo sau thành **1 node duy nhất** ở root — cùng kiểu "gom text thô, không tách nhỏ" mà `phu_luc`/generic-annex đang dùng.
- **Bắt buộc gate theo vị trí, không chỉ theo từ khóa**: chỉ mở node `can_cu` khi `stack.length === 0 && roots.length === 0` (chưa có node cấu trúc nào từng mở) — mô phỏng chính xác gate `hasOpenedStructuralContent` (dòng 872) đã sửa đúng lỗi letterhead-collision tier-6 trước đây. Bắt buộc vì "Căn cứ" là từ rất phổ biến trong thân văn bản bình thường — xác nhận ngay trong `docs/vn-legal-document-structure.md`'s own text ("Căn cứ vào nội dung bổ sung để xác định...", "Căn cứ vào quá trình xây dựng nội dung...") — match không gate theo vị trí sẽ bắt nhầm liên tục vào các Điều/Khoản ở giữa văn bản.
- Vị trí sắp xếp trong `ordinal`/`path`: node `can_cu` phải luôn đứng trước mọi Chương/Điều — cần một quy ước ordinal riêng (vd `"0"`), vì hiện chưa có giá trị nào quy ước "luôn đứng đầu".
- Test mới bắt buộc trong `document-node.parser.spec.ts`: case xác nhận "Căn cứ" xuất hiện *sau khi* đã mở Điều/Khoản (dùng trong câu văn bình thường) không bị bắt nhầm thành `can_cu` — regression test trực tiếp cho đúng rủi ro vừa nêu, không phải test phụ.

**6b. Endpoint rebuild `document_node` từ `rawSource.fullText` — không phụ thuộc mạng.**
- Khoảng trống có thật, không chỉ phục vụ riêng `can_cu`: `syncNodes()` (`document-node.repository.ts` dòng 120) hiện **chỉ được gọi từ 3 service cào trực tiếp** (`crawl.service.ts`, `congbao-crawl.service.ts`, `chinhphu-crawl.service.ts`) — chưa từng có endpoint đứng riêng gọi nó. Muốn áp dụng một fix parser (như `can_cu` ở trên, hay các fix §12-§19/tier-6 đã làm trước đây) cho văn bản **đã cào từ trước**, cách duy nhất hiện tại là re-sync qua mạng (`force: true`), dù bản thân `syncNodes()` chỉ cần `fullText` — đã nằm sẵn trong Postgres.
- Thêm `POST /sync/nodes/rebuild` (`SyncController`/`SyncService`, cạnh `POST /sync/refs/extract`, cùng "một endpoint một việc") — cấu trúc y hệt `reExtractTextRefs`: nạp `document.rawSource.fullText`, gọi `nodeRepo.syncNodes(documentId, { fullText }, true)`.
- **Bắt buộc truyền `contentChanged: true`, không phải mặc định/`false`**: khác đường sync bình thường, ở đây `document.content_version` không đổi (chỉ code parser đổi, không phải nội dung văn bản) — nếu để `syncNodes`'s gate "skip nếu unchanged" chạy như thường, endpoint sẽ im lặng no-op đúng lúc cần nó nhất.
- Backfill sau khi thêm `can_cu`: chạy endpoint này cho toàn bộ corpus đã sync (cùng nhịp chunk/pacing như backfill `document_reference` ở §4) để mọi văn bản có node `can_cu` mà không cần cào lại mạng.

### 7. Kiểm chứng

Unit test:
- `reference-extraction.parser.spec.ts` — hành vi ranh giới/chồng lấn của `chunkText`, `parseLlmResponse` với đầu vào hợp lệ/có code fence/rác, `dedupeCandidates`.
- `bifrost-reference-extractor.service.spec.ts` — mock client `openai` theo cách các spec của `agent-bot` đang mock `chat.completions.create`; kiểm tra hình dạng request (cách ép kiểu `reasoning_effort`, model, nội dung chunk), đường dẫn retry sửa lỗi khi parse thất bại, và việc thất bại ở lần cuối sẽ ném lỗi.
- `reference-extraction.service.spec.ts` — dùng cổng đã mock, kiểm tra nhánh phân giải theo citation-vs-title, kiểm tra `insertLlmReference` nhận đúng `extractionMethod`/`confidence`.
- Mở rộng `persistence/document.repository.integration.spec.ts` (spec tích hợp hiện có dùng better-sqlite3) với các trường hợp insert/dedup thực tế cho `insertLlmReference` và `findDocumentIdByTitle`.
- **Dọn dẹp, không chỉ thêm mới:** xóa `describe('upsertRelations'...)`, `describe('extractTextReferences'...)` và 2 khối "additional coverage" tương ứng khỏi `document.repository.integration.spec.ts`; xóa các spec mock `upsertRelations`/`extractTextReferences` trong `crawl.service.spec.ts` (dòng ~74, ~76, ~131) và `congbao-crawl.service.spec.ts` (dòng ~42, ~76, ~103), thay bằng assertion cho lệnh gọi `ReferenceExtractionService` mới, gate trên `nodeSyncOutcome === 'synced'`.
- `document-node.parser.spec.ts` (§6a): case dựng cây thật với khối "Căn cứ..." mở đầu → xác nhận 1 node `can_cu` duy nhất, đứng trước Chương/Điều đầu tiên; case bắt buộc riêng xác nhận "Căn cứ" xuất hiện *giữa* thân văn bản (sau khi Điều/Khoản đã mở) không mở lại/không bị hiểu nhầm thành `can_cu`.
- `document-node.repository.integration.spec.ts` (§6b): `syncNodes(documentId, { fullText }, true)` gọi qua endpoint rebuild ghi đè đúng cây mới kể cả khi `content_version` không đổi (xác nhận `contentChanged: true` thực sự bỏ qua gate "skip nếu unchanged").

Kiểm chứng thủ công đầu-cuối, không cần truy cập mạng tới vbpl.vn/vanban.chinhphu.vn (giống lý do `reExtractTextReferences`/`POST /sync/refs/extract` được thiết kế thành các phương thức backfill không phụ thuộc mạng ngay từ đầu):
1. Chọn một văn bản bất kỳ đã được đồng bộ, có `document.rawSource.fullText` khác null, trong Postgres dev cục bộ.
2. Gọi `POST /sync/refs/extract-llm` với `documentId` của văn bản đó — chỉ cần cổng Bifrost cục bộ khả dụng, một phụ thuộc riêng đã hoạt động sẵn, độc lập với các phát hiện về khả năng truy cập vbpl.vn trong phiên làm việc này.
3. Kiểm tra bằng `SELECT * FROM document_reference WHERE source_document_id = '<id>' AND extraction_method = 'llm'` (lưu ý DTO hiện tại của `GET /retrieve/references` chưa expose `confidence`/`extractionMethod` — cần truy vấn SQL trực tiếp trừ khi DTO đó được mở rộng, việc này nằm ngoài phạm vi ở đây).
4. Kiểm tra offline bằng fixture (phản hồi nhanh, không cần gọi model thật): một đoạn văn viết tay gồm một trích dẫn có số hiệu + một tham chiếu chỉ có tên, đưa qua `chunkText`/`parseLlmResponse`/bước phân giải với một phản hồi JSON giả lập viết tay đóng vai LLM.

### Các tệp quan trọng

**Thêm mới:**
- `server/src/persistence/document.repository.ts` (mở rộng: hàm dedup dùng chung, `insertLlmReference`, `findDocumentIdByTitle`)
- `server/src/persistence/schema/document-reference.schema.ts` (**thay đổi thật, không còn "không đổi" như đánh giá ban đầu** — thêm `'consolidates'` vào `referenceTypeEnum`, thêm cột `source_citation`/`target_citation`, xem §5)
- `server/src/persistence/migrations/` (migration Drizzle mới — thêm enum value + drop 2 cột, xem §5's lưu ý về gap snapshot 0006/0007)
- `docs/schema/legal-agent.dbml` (đồng bộ theo — xem mục riêng bên dưới, đã sửa cùng lúc với kế hoạch này)
- `server/src/crawl/crawl.service.ts`, `server/src/crawl/congbao-crawl.service.ts`, `server/src/crawl/chinhphu-crawl.service.ts` (kết nối Stage C sau Gate 3, cả 4 điểm gọi)
- `server/src/sync/sync.controller.ts`, `server/src/sync/sync.service.ts` (endpoint backfill mới + `POST /sync/nodes/rebuild` mới, §6b)
- `server/src/config/env.validation.ts`
- `agent-bot/src/agent/agentService.ts` (mẫu để mô phỏng cho lệnh gọi Bifrost — không sửa)
- `server/src/persistence/schema/document-node.schema.ts` (thêm `'can_cu'` vào `nodeTypeEnum`, §6a — migration riêng, có thể gộp cùng đợt với migration `consolidates`)
- `server/src/crawl/document-node.parser.ts` (node `can_cu` mới, gate theo vị trí — §6a)

**Xóa (thay thế hoàn toàn, xem §4a):**
- `server/src/persistence/document.repository.ts` — `upsertRelations`, `extractTextReferences`/`extractBodyReferences`/`classifyBodyReference`, `CITATION_RE`, logic hợp nhất trong `upsertDocument` (~dòng 346-350, 375-377), `resolveFirstCitation` (~dòng 530-540)
- `server/src/persistence/schema/document.schema.ts` — cột `isConsolidated` (dòng 76), `consolidatesDocumentId` (dòng 82-84)
- `server/src/persistence/document.repository.integration.spec.ts` — các `describe` tương ứng
- `server/src/crawl/crawl.service.ts`, `server/src/crawl/congbao-crawl.service.ts` — lệnh gọi `upsertRelations`/`extractTextReferences` (không phải cả file)
- `server/src/crawl/vbpl.parser.ts` — `RELATION_LABEL_MAP` (~dòng 32-177), `CONSOLIDATION_LABELS` (~dòng 179+), toàn bộ `parseRelations()` (~dòng 342-389); `server/src/crawl/congbao.parser.ts`'s `CONGBAO_RELATION_LABEL_MAP` — cần rà soát không còn nơi nào khác import trước khi xóa
- `server/src/crawl/vbpl-document.interface.ts` — interface `VbplConsolidation` (dòng 94) và field `relations`/`consolidation` trên `ParsedVbplDocument` (dòng 109)
- `server/src/crawl/vbpl-client.service.ts` — bỏ tab `luoc-do` khỏi `fetchDocument()` (dòng 177-178, `extractRelations` dòng 860, `RawVbplPage.relations`/`RawRelationSection`); `vbpl-client.service.spec.ts` (dòng ~210) sửa theo
- Các spec liên quan trong `crawl.service.spec.ts`, `congbao-crawl.service.spec.ts`, `vbpl.parser.spec.ts` (test hợp nhất/relations hiện có)

**Migration một lần (không phải code thường trực):**
- `DELETE FROM document_reference;` trên Postgres dev/prod trước khi backfill lại — thao tác xóa dữ liệu, cần xác nhận riêng ngay trước khi chạy, không gộp vào PR code

### `docs/schema` — đã cập nhật cùng kế hoạch này

- `docs/schema/legal-agent.dbml`: thêm `consolidates` vào `Enum reference_type`, xóa `is_consolidated`/`consolidates_document_id` khỏi bảng `document`, thêm `can_cu` vào `Enum node_type` (§6a), cập nhật các comment lịch sử liên quan (xem diff thật trong file — đã sửa trực tiếp, không chỉ mô tả ở đây).
- `docs/schema/database-design.md` **cố tình không sửa** — đây là bản đề xuất gốc (pre-vbpl.vn-cross-check) mà chính `legal-agent.dbml`'s comment liên tục so sánh ("vs. the original proposal"); sửa nó sẽ phá vỡ ý nghĩa của những so sánh đó. `legal-agent.dbml` mới là bản phản ánh schema sống.
