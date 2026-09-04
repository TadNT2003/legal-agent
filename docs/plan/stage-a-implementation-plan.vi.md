# Kế hoạch triển khai pipeline cào dữ liệu Stage A

## Bối cảnh

Thiết kế cuối cùng của Stage A (`docs/proposal/scraping-pipeline-stage-a-design.md`, `.vi.md`) đã chốt: 1 luồng cào theo số hiệu văn bản, đi qua lần lượt vbpl.vn → congbao.chinhphu.vn → vanban.chinhphu.vn, 4 cổng quyết định, quy ước tải file về thư mục `temp/`, và bàn giao cho 1 service Python/FastAPI "document-processor" riêng để trích xuất text bằng OCR/VLM. Chưa có phần nào trong số này tồn tại dưới dạng code điều phối (orchestration) cả — hiện tại, vbpl.vn (`CrawlService`) và vanban.chinhphu.vn (`ChinhPhuCrawlService`) mỗi cái chỉ được sync qua URL nhập tay, congbao chưa có dòng code server nào, không có luồng cascade nào nhận vào 1 số hiệu trần rồi thử lần lượt các nguồn, `DOCUMENT_TEXT_EXTRACTOR` là 1 no-op vĩnh viễn, và không có gì reject 1 văn bản 0-Điều hay log lại có cấu trúc cả. Kế hoạch này sắp xếp trình tự công việc để lấp khoảng trống đó, dựa trên:

- 2 lượt thiết kế độc lập (1 theo hướng triển khai từng giai đoạn/rủi ro thấp, 1 theo hướng kiến trúc đích hoàn chỉnh), được đối chiếu và hợp nhất bên dưới.
- 3 lượt khảo sát code xác nhận chữ ký hàm hiện tại chính xác, cái gì tái dùng được, cái gì còn thiếu (`crawl/`, `persistence/`, `job-queue/`/`download/`/logging).
- Các quyết định rõ ràng đã đưa ra khi 2 lượt thiết kế không thống nhất, hoặc khi 1 lượt rà soát phát hiện ra 1 khoảng trống thật: **(1)** reject "cấu trúc lạ" (0 Điều) phải **không để lại hàng `document` nào cả** trong Postgres — kể cả metadata — nghĩa là các lệnh ghi phải mang tính transactional, không phải "ghi metadata, chỉ bỏ qua cây". **(2)** chính sách "giữ song song output cũ và mới" (Q&A mục 3e) **nằm trong phạm vi**, qua 1 thiết kế bảng shadow cụ thể, không hoãn lại. **(3)** việc bàn giao cho document-processor chạy qua **1 queue BullMQ riêng**, tách biệt khỏi queue bị khóa bởi browser của scraper, do đặc tính thật của document-processor (nhiều phút mỗi văn bản, ~6% tỉ lệ cần retry). **(4)** reject ở Cổng 3 tái dùng field `skippedReason` **đã có sẵn** (xem Phase 1) thay vì tạo field mới song song, vì khi rà soát lại `crawl.service.ts` phát hiện mọi luồng tổng hợp kết quả batch/search-and-sync đều đã kiểm tra đúng field này — nếu tạo field mới, 1 reject trong lúc chạy batch sẽ vô hình với cơ chế báo cáo hiện tại. **(5)** toàn bộ bề mặt controller hợp nhất về **1 điểm vào duy nhất** — số hiệu bắt buộc, năm/cơ quan ban hành tùy chọn — và mọi endpoint theo từng nguồn, theo URL, hay bulk-crawl đều bị xóa bỏ, không giữ lại song song (xem "Hợp nhất endpoint" bên dưới).

Một vướng mắc có sẵn, không liên quan trực tiếp, cũng được phát hiện: chuỗi snapshot migration của Drizzle đã bị gãy (`meta/` chỉ có snapshot tới `0005`, journal đã ở `0007` — đã ghi nhận sẵn trong `docs/monitoring/law-index-flagged-documents.md` §14). Mọi phase bên dưới có thêm cột/bảng đều phụ thuộc vào việc này được sửa trước, nên nó là Phase 0.

## Hợp nhất endpoint (áp dụng xuyên suốt kế hoạch)

**Xóa hoàn toàn** (không phải deprecate song song với endpoint mới — xóa hẳn, ngay trong phase mà endpoint thay thế ra đời, Phase 3):
`POST /crawl/url`, `PUT /crawl/url`, `POST /crawl/chinhphu/url`, `POST`/`PUT /crawl/batch` (theo URL), `POST /crawl/all` (crawl bulk toàn bộ sitemap, chỉ vbpl), `POST /crawl/search` (tìm-rồi-sync, chỉ vbpl).

**Giữ nguyên, không đổi bản chất:** `GET /crawl/search` — tìm kiếm chỉ-đọc, không phải thao tác sync, và đã trở thành 3 chiều ngay trong Phase 3 thay vì vẫn chỉ 1 nguồn. `GET /jobs/:jobId`, `POST /jobs/:jobId/cancel` — polling job chung, không gắn với nguồn hay URL cụ thể nào.

**Mới, là bề mặt sync duy nhất từ giờ trở đi:**
- `POST /crawl/citation` — 1 văn bản: `{ citation: string (bắt buộc), issuingYear?: string, issuingBody?: string, force?: boolean }`. `force` thay thế cho ngữ nghĩa "chỉ update, không tạo mới, bỏ qua cổng content-version" của `PUT /crawl/url` cũ, giờ chỉ là 1 cờ trên cùng 1 hình dạng dùng chung, không cần endpoint thứ 2.
- `POST /crawl/citation/batch` — cùng hình dạng, dạng mảng, đẩy vào job queue và poll qua `/jobs/:jobId` sẵn có — thay thế endpoint batch theo URL cũ.

Các hàm `syncDocument(url)` theo từng nguồn (`CrawlService`, `ChinhPhuCrawlService`, `CongbaoCrawlService` mới) **không bị xóa** — chúng trở thành hàm nội bộ thuần túy, chỉ được gọi bởi bộ điều phối cascade sau khi nó đã tra ra 1 URL trên 1 nguồn cụ thể từ 1 số hiệu. Phase 1 và 2 xây dựng và kiểm chứng các hàm này trực tiếp (test ở mức service, theo đúng phong cách mock thủ công codebase này đã dùng — không cần route HTTP nào để chứng minh), vì bề mặt HTTP theo số hiệu chưa tồn tại cho tới Phase 3, và các route URL cũ cũng chỉ bị xóa đúng ở phase đó, không sớm hơn.

## Phase 0 — Sửa chuỗi snapshot migration (điều kiện tiên quyết, không đổi hành vi)

Đối chiếu lại `server/src/persistence/migrations/meta/0006_snapshot.json` và `0007_snapshot.json` (hiện đang thiếu) với schema thật đã áp dụng qua `0007_add_missing_fk_indexes.sql`, để `npm run db:generate` diff đúng trở lại. Thêm `temp/` và `log/*.jsonl` vào `.gitignore` gốc ngay từ giờ (cả 2 đều cần từ Phase 3/5, làm luôn ở đây cho rẻ).

**Kiểm chứng:** `npm run db:generate` trong `server/` cho ra **diff rỗng** so với schema hiện tại chưa sửa gì. Toàn bộ test suite hiện có vẫn xanh, không đổi code nào.

## Phase 1 — Cổng 3 (reject 0-Điều, có tính transactional) + log JSONL dùng chung

Đây là phần duy nhất của Stage A có ý nghĩa ngay cả với pipeline chỉ-vbpl *hiện tại* (1 văn bản dạng `263/2025/QH15` hiện đang bị index âm thầm với cây rỗng), và mọi phase sau đều tái dùng logger xây ở đây để báo reject/error. Các route `POST /crawl/url`/`PUT /crawl/url`/`POST /crawl/chinhphu/url` hiện tại vẫn còn tồn tại ở thời điểm này trong kế hoạch (chỉ bị xóa ở Phase 3), nên phase này vẫn demo được qua HTTP dù các route đó sẽ bị xóa sau.

**Module mới `server/src/pipeline-log/`** (theo đúng kiểu "tạo thư mục khi khởi tạo" của `LawManifestService`):
- `pipeline-event.interface.ts` — `PipelineLogEvent { timestamp, citation, title, source, stage: 'gate0'|'gate1'|'gate2'|'gate3'|'document-processor', outcome: 'skipped'|'not_found'|'fallback_triggered'|'rejected'|'error'|'ok', reason, runId }`.
- `pipeline-log.config.ts` — `registerAs('pipelineLog', ...)`, `dir` lấy từ `process.env.PIPELINE_LOG_DIR ?? '../log'` (cùng cách `resolve(process.cwd(), ...)` như `lawDownloadConfig`), `fileNamePrefix`.
- `pipeline-log.service.ts` — `PipelineLogService` (`OnModuleInit` tạo thư mục; 1 chuỗi promise `writeQueue` nối tiếp để các lệnh `appendFile` đồng thời không bị chèn dòng lẫn nhau). 1 file dùng chung, `log/stage-a-events.jsonl` — `runId` là mối liên kết giữa các dòng, không tách file theo từng lần chạy.
- `pipeline-log.module.ts` — export `PipelineLogService`, import ở bất kỳ đâu cần log 1 cổng.

**Cổng 3, có tính transactional** (theo quyết định 1 — reject phải không để lại hàng `document` nào, nên việc ghi metadata và ghi cây không thể là 2 bước tách rời) **và tái dùng field báo skip đã có sẵn** (theo quyết định 4):
- `server/src/crawl/document-node.parser.ts` — thêm 1 hàm export thuần túy mới, `countDieuNodes(tree): number` (duyệt đệ quy, đếm `nodeType === 'dieu'`). Không đổi logic parse.
- `server/src/persistence/document-node.repository.ts` — `syncNodes` có kiểu trả về mới `SyncNodesResult = { outcome: 'synced', nodeCount } | { outcome: 'empty' } | { outcome: 'rejected', reason: string }`; khi `countDieuNodes(tree) === 0` cho 1 loại văn bản bắt buộc phải có Điều, trả `rejected` **trước khi insert bất kỳ gì**.
- `server/src/crawl/crawl.service.ts` (`syncDocument`, `updateDocumentByUrl`) và `chinhphu-crawl.service.ts` (`syncDocument`) — bọc chuỗi `upsertDocument → upsertRelations → extractTextReferences → syncNodes` hiện có trong `this.db.transaction(async (tx) => {...})`. Kết quả `rejected` của `syncNodes` ném ra 1 lỗi đánh dấu riêng (VD `class NodeSyncRejectedError extends Error` mang theo lý do) bên trong transaction, khiến Drizzle tự động rollback; hàm ngoài bắt đúng lỗi đó và trả về đúng hình dạng **đã có sẵn** `SyncDocumentResult`/`UpdateDocumentByUrlResult` — `{ documentId: null, changed: false, skippedReason: reason }` — giống hệt cách các trường hợp skip hiện tại (sai scope, trùng citation) đang trả về, **không phải** 1 cặp field `rejected`/`reason` mới. Đây chính là điều khiến mọi luồng tổng hợp batch/search-and-sync hiện có (`crawl.service.ts` khoảng dòng 314/367/424/428, tất cả đều đã kiểm tra `result.skippedReason`) tự động nhận được 1 reject của Cổng 3 miễn phí, không cần đổi gì thêm ngoài đúng chỗ quyết định kết quả. Đây là thay đổi thực sự "động chạm" nhất trong phase này — nó đổi ranh giới transaction của cả 2 hàm sync hiện có, không chỉ thêm 1 điều kiện kiểm tra.

**Kiểm chứng:** sync lại `263/2025/QH15` qua `POST /crawl/url` (vẫn còn tồn tại ở bước này) cho ra **0 hàng** ở cả `document` và `document_node` cho số hiệu đó (xác nhận bằng query trực tiếp, không chỉ nhìn response API), response có `skippedReason`, và đúng 1 dòng mới trong `log/stage-a-events.jsonl`. `document-node.repository.spec.ts` và `crawl.service.spec.ts` có thêm case cho đường 0-Điều; thêm 1 case `*.integration.spec.ts` chạy trên schema SQLite test để chứng minh transaction thực sự rollback (không chỉ object kết quả trong bộ nhớ trông đúng).

## Phase 2 — congbao.chinhphu.vn như 1 service nội bộ độc lập (không có route controller)

Kiểm chứng các ẩn số thật của congbao (parse PDF có lớp text thật, 11 hạng mục quan hệ, xử lý khác biệt giai đoạn DOCX/DOC) như 1 service độc lập, gọi trực tiếp `CongbaoCrawlService.syncDocument(url)` trong test — **không thêm route tạm `POST /crawl/congbao/url`** nào cả, vì các route controller theo từng nguồn đang bị xóa bỏ hoàn toàn, không phải xóa dần sau này; xây 1 route ở đây chỉ để xóa nó ở Phase 3 là công sức thừa.

**File mới, theo đúng bộ 4 file của vanban (`chinhphu-*`):**
`server/src/crawl/congbao-client.service.ts`, `congbao.parser.ts`, `congbao-document.interface.ts`, `congbao-crawl.service.ts`, `server/src/persistence/congbao-document.repository.ts` — kèm 1 `*.spec.ts` cho mỗi file, theo đúng phong cách mock thủ công của `chinhphu-crawl.service.spec.ts`. (Chưa cần DTO mới ở phase này — chúng sẽ ra đời ở Phase 3 như 1 phần của hình dạng dùng chung theo số hiệu, không phải 1 cặp riêng theo từng nguồn.)

**1 điểm tái dùng thật, không phải bộ ghi quan hệ thứ 3:** mở rộng tham số của `DocumentRepository.upsertRelations` từ kiểu cụ thể `ParsedVbplDocument` (đã xác nhận đang bị gán kiểu hẹp như vậy, `document.repository.ts:398-400`) sang 1 interface cấu trúc tối giản (`RelationSource { relations: VbplRelation[] }`) mà nó đã thỏa mãn sẵn. `CongbaoCrawlService` gọi thẳng `documentRepo.upsertRelations(documentId, { relations: parsed.relations })` — tái dùng logic khử trùng lặp/hàn gắn thay vì viết lại.

**Kết nối:** đăng ký các provider mới trong `crawl.module.ts`. Không đổi gì ở controller trong phase này.

**Kiểm chứng:** 1 test tích hợp khởi tạo `CongbaoCrawlService` trực tiếp và gọi `.syncDocument(url congbao thật)` — cho ra 1 hàng `document` có quan hệ đã điền (bộ phân loại 11 hạng mục ánh xạ vào enum `VbplReferenceType` có sẵn, không tạo enum mới) và tự động chạy qua Cổng 3 của Phase 1 miễn phí (không phụ thuộc nguồn).

## Phase 3 — Bộ điều phối cascade + hoán đổi endpoint

Chỉ cần ghép 3 luồng sync đã được chứng minh độc lập. Đây cũng là phase thực hiện việc hợp nhất endpoint đã mô tả ở trên — bề mặt cũ và mới không tồn tại song song qua 1 lần release.

- **Mới:** `server/src/crawl/document-sync-cascade.service.ts` — `DocumentSyncCascadeService.syncByCitation({citation, issuingYear?, issuingBody?, force?}, runId)`. Thử vbpl → congbao → vanban theo thứ tự, qua 1 hàm mới thêm vào mỗi service hiện có (`syncDocumentByCitation`, bọc quanh việc tìm kiếm riêng của service đó + `syncDocument(url)` sẵn có, giờ đã thuần nội bộ — vbpl qua `CrawlService.searchDocuments` (đã xác nhận tồn tại), congbao qua 1 `CongbaoDiscoveryService.resolveCitationUrl` mới (binary search trên các trang danh mục sắp theo ngày, dùng năm nhúng trong số hiệu, theo `congbao-source-evaluation.md` — đây là chỗ định dạng của congbao khác biệt thật sự so với 2 nguồn kia và cần bộ fixture test riêng), vanban qua `ChinhPhuSearchService.search` (đã xác nhận tồn tại)). Dừng ở lần khớp đầu tiên; chỉ báo "không tìm thấy" (terminal) sau khi cả 3 đều trượt.
- **Cổng 0, thực sự pre-scrape, giờ là đường duy nhất (không cần suy nghĩ về ngoại lệ cho endpoint theo URL nữa):** `DocumentRepository.checkCitationGate(citation)` mới — 1 `SELECT` chỉ theo số hiệu (không cần cào) để cắt ngắn toàn bộ cascade khi đã có 1 hàng không-`con_hieu_luc` dưới số hiệu này. Chạy trên mọi lệnh gọi, vì giờ mọi lệnh gọi đều đi qua đúng 1 endpoint này.
- **DTO mới + route controller:** `dto/cascade-sync-document.dto.ts` — đúng hình dạng `{citation, issuingYear?, issuingBody?, force?}` dùng chung (chính là input "thống nhất ở điểm vào") cho cả 2 route mới bên dưới. `dto/batch-cascade-sync-document.dto.ts` bọc nó thành `{ citations: CascadeSyncDocumentDto[] }`.
- **Thay đổi controller, tất cả trong phase này:**
  - Thêm `POST /crawl/citation` → `DocumentSyncCascadeService.syncByCitation`.
  - Thêm `POST /crawl/citation/batch` → đẩy vào job queue sẵn có (`jobQueue.addJob({ type: 'cascadeSyncBatch', citations })`), trả về `{ jobId, status: 'pending' }`, poll qua `GET /jobs/:jobId` sẵn có. `job-types.ts` thêm case `'cascadeSyncBatch'`; switch của `job-worker.ts` thêm case gọi `DocumentSyncCascadeService.syncByCitationsBatch` (mới, try/catch từng item + progress, cùng hình dạng với hàm batch hiện có của `CrawlService`).
  - **Xóa** `POST /crawl/url`, `PUT /crawl/url`, `POST /crawl/chinhphu/url`, `POST`/`PUT /crawl/batch`, `POST /crawl/all`, `POST /crawl/search` (biến thể tìm-rồi-sync — `GET /crawl/search`, chỉ đọc, vẫn giữ).
- **`FallbackSearchService` trở thành 3 chiều:** chèn congbao giữa vbpl và vanban trong `GET /crawl/search` (fallback chỉ-đọc) luôn, dùng chung `CongbaoDiscoveryService` — chỉ kích hoạt khi từ khóa có dạng số hiệu (congbao không có tìm kiếm tự do), ghi rõ đây là điều kiện hẹp hơn có chủ đích.

**Kiểm chứng:** `POST /crawl/citation` với 1 số hiệu chỉ có ở vbpl trả về `{source: 'vbpl.vn', ...}`; 1 số hiệu sau 2010, không có ở vbpl, rơi xuống congbao; 1 số hiệu "Không số" trước 1976 chỉ có ở vanban rơi qua cả 2; 1 số hiệu không có ở nguồn nào trả về "không tìm thấy" (terminal). Sync lại với `force: true` bỏ qua được cổng content-version trên 1 số hiệu đã sync trước đó. `citation-cascade.service.spec.ts` mock cả 3 adapter theo nguồn và xác nhận thứ tự rơi, dừng ở lần khớp đầu, và cổng 0 cắt ngắn trước khi bất kỳ adapter nào được gọi. 1 bản cập nhật test/e2e controller xác nhận các route đã xóa giờ trả 404 và 2 route mới đã được kết nối.

## Phase 4 — Mở rộng `DocumentTextExtractor`, tải về `temp/`, queue document-processor riêng

Nửa khó hơn — cơ chế fallback-tải-về của Cổng 2 và việc bàn giao document-processor thật qua queue.

**Mở rộng port tại chỗ**, `server/src/crawl/document-text-extractor.ts`:
```ts
export type ExtractionStatus = 'ok' | 'rejected' | 'error';
export interface DocumentTextExtractionInput {
  citation: string; title: string; sourceUrl: string;
  localFilePaths: string[]; // Stage A luôn tự tải byte về trước —
} // token đã ký của congbao sẽ hết hạn nếu để việc này cho ai khác làm sau.
export interface ExtractedDocumentText {
  fullText: string | null; extractionMethod: string | null;
  status: ExtractionStatus; reason: string | null; // lý do của chính document-processor —
  pageProvenance: Array<{ page: number; method: string }>; // Stage A không bao giờ tự suy luận lại (đúng phạm vi của Cổng 3).
}
```
`NullDocumentTextExtractor` trả về `status: 'ok'` vô điều kiện (giữ nguyên hành vi no-op hiện tại).

**Module mới `server/src/text-extraction/`:**
- `document-download.service.ts` — `downloadAll(citation, title, fileUrls, fetcher): Promise<string[]>`. Tái dùng `slugify`/`citationSlug`/`buildLawFolderName` của `download/filename.util.ts` để đặt tên 1 folder phẳng cho mỗi văn bản dưới `temp/` mới (không chia tier, khác `laws/`). Cần thêm 1 shape `FileFetcher` nhỏ cho client của mỗi nguồn (`VbplClientService` cần thêm hàm `fetchFile` — đã xác nhận hiện chưa có).
- `document-processor.config.ts` — `registerAs('documentProcessor', ...)` (base URL, timeout, khoảng poll, thư mục `temp/`).
- `document-processor-text-extractor.service.ts` — `DocumentTextExtractor` thật: POST tới document-processor, nhận job id, poll tới khi có trạng thái cuối hoặc chạm ngưỡng timeout riêng.
- `text-extraction.module.ts` — cung cấp `DOCUMENT_TEXT_EXTRACTOR` (thay `NullDocumentTextExtractor`, đúng điểm swap mà chính docstring của port đã hứa từ trước) + `DocumentDownloadService`.

**Queue riêng, chạy bất đồng bộ** (theo quyết định 3), theo đúng hình dạng `JobQueueService`/`JobWorkerService` của `job-queue/` nhưng là 1 instance riêng: `server/src/job-queue/document-processor-handoff-queue.service.ts`, `document-processor-handoff-worker.ts`. Nhánh Cổng 2 của `CrawlService` (thử parse text của chính vbpl, kiểm tra `detectDuplicateOrdinals` — 1 hàm export mới cạnh `countDieuNodes`, tự động loại trừ trường hợp trích dẫn trong ngoặc kép vì các dòng bị ẩn đó không bao giờ chạm tới `dedupeOrdinal`/`openNode` — hoặc `fullText` null kèm `originalDocumentUrls` có giá trị) và document-processor vô điều kiện của congbao/vanban giờ đẩy vào queue này và chờ kết quả job (vẫn giữ nguyên hợp đồng HTTP đồng bộ của `POST /crawl/citation`, nhưng có thêm retry/backoff của queue cho tỉ lệ lỗi tạm thời ~6% của document-processor — khác với kiểu `/jobs/:jobId` của batch, vốn là bắn-rồi-poll; ở đây queue chỉ dùng để tăng độ bền nội bộ, không làm cho endpoint trở thành bất đồng bộ).

**Kiểm chứng:** 1 văn bản vbpl fixture mà bản parse thử khớp 1 hậu tố `dedupeOrdinal` không thuộc trường hợp trích dẫn sẽ kích hoạt tải về `temp/` và gọi qua queue mới tới 1 extractor **giả lập** (test double) — chứng minh được toàn bộ mà không cần document-processor thật. `document-node.parser.spec.ts` có thêm case cho `detectDuplicateOrdinals`, gồm 1 fixture trích dẫn để chứng minh không có false positive. `document-processor-handoff-worker.spec.ts` theo đúng khuôn `job-worker.spec.ts`.

## Phase 5 — Lưu trữ song song theo phiên bản (Q&A mục 3e)

Theo quyết định 2. **Giữ nguyên `document.citationId` là unique** (bỏ ràng buộc này sẽ lan ra mọi FK, tìm kiếm, và các projector tương lai) — thay vào đó, định tuyến 1 va chạm khác phiên bản pipeline vào 1 bảng shadow, giữ nguyên hàng chính thức cho tới khi được đối chiếu.

- `document.schema.ts` thêm `pipelineVersion` (text, mặc định `'legacy'`), `nodeSyncOutcome`/`nodeSyncRejectReason`.
- **Bảng mới** `server/src/persistence/schema/document-candidate.schema.ts` (`document_candidate`: citation_id **không** unique, source, pipeline_version, run_id, payload jsonb, node_tree jsonb, pipeline_outcome, reject_reason, status `pending|approved|discarded`).
- **Mới** `server/src/persistence/document-candidate.repository.ts` — `insertCandidate`, `listPendingByCitation`, `promote` (nơi duy nhất 1 hàng chính thức bị ghi đè rõ ràng — do quyết định, không âm thầm), `discard`.
- **Định tuyến**, thêm 1 lần vào `DocumentRepository`, gọi bởi cả 3 `upsertDocument` (vbpl/congbao/vanban) trước khi mỗi cái tự ghi: `resolveWriteTarget(citation)` → `{target: 'document'}` cho 1 lần sync lại cùng thế hệ pipeline (đường đi hiện có, đã qua kiểm chứng, dựa trên content_version, không đổi) hoặc `{target: 'candidate', supersedesDocumentId}` khi `pipelineVersion` của hàng hiện có khác `CURRENT_PIPELINE_VERSION` (`server/src/persistence/pipeline-version.ts`, 1 hằng số export duy nhất).

**Kiểm chứng:** sync lại 1 số hiệu đã index dưới `pipelineVersion: 'legacy'` qua cascade mới sẽ ghi vào `document_candidate`, không phải `document` — hàng hiện có chứng minh được là không bị đụng tới (cùng `updated_at`, cùng nội dung). 1 test tích hợp mới chạy `promote` từ đầu tới cuối (candidate → hàng `document`/`document_node` thật, dữ liệu hàng cũ chỉ bị thay thế sau khi có lệnh gọi rõ ràng).

---

## Ghi chú xuyên suốt

- **Thêm config** (Phase 1 cho `pipelineLogConfig`, Phase 4 cho `documentProcessorConfig`): cả 2 đều theo đúng pattern `registerAs` + Joi + mảng `load[]` của `app.module.ts` sẵn có (VD `crawlConfig`, `lawDownloadConfig`) — biến môi trường mới có `.default(...)` trong `env.validation.ts`, giống mọi key hiện có.
- **Phong cách test**: các file `*.spec.ts` trong codebase này dùng mock thủ công `jest.Mocked<T>` (không dùng `TestingModule`) cho test service/repository, và 1 bộ `schema/sqlite-schema.ts` + `*.integration.spec.ts` song song để kiểm tra hành vi transaction thật — cả tuyên bố rollback-transactional của Phase 1 lẫn `promote` của Phase 5 đều cần lớp integration này để đáng tin, không chỉ test đơn vị với repository giả lập.
- **`sqlite-schema.ts` phải được cập nhật đồng bộ** với mọi thay đổi ở `document.schema.ts`/bảng mới (Phase 1 và 5) — đây là schema mà bộ test tích hợp thực sự chạy trên đó.
- **Các bên gọi API** của những endpoint bị xóa (bất kỳ caller ngoài, script, hay tài liệu Swagger/OpenAPI tại `/api`) cần chuyển sang `POST /crawl/citation`/`/crawl/citation/batch` — kế hoạch này không có giai đoạn deprecate song song; Phase 3 xóa route cũ và thêm route mới trong cùng 1 lần thay đổi.

## File then chốt

- `server/src/crawl/crawl.controller.ts` — mất 6 route, thêm 2 route, tất cả trong Phase 3.
- `server/src/crawl/crawl.service.ts`, `chinhphu-crawl.service.ts` — cả 2 hàm sync đều được viết lại theo hướng transactional (Phase 1) và gọi Cổng 2/queue document-processor (Phase 4).
- `server/src/persistence/document-node.repository.ts` — điểm chốt duy nhất của Cổng 3 (Phase 1).
- `server/src/persistence/document.repository.ts` — cổng chống trùng citation (Phase 3), mở rộng `upsertRelations` (Phase 2), định tuyến ghi (Phase 5).
- `server/src/crawl/document-text-extractor.ts` — port đã mở rộng mà mọi nguồn đều dùng giống hệt nhau (Phase 4).
- `server/src/crawl/crawl.module.ts` — provider mới của mọi phase đều đăng ký ở đây.
- `server/src/persistence/migrations/meta/_journal.json` — điều kiện tiên quyết cần sửa của Phase 0.
- `docs/proposal/congbao-source-evaluation.md` — thuật toán binary-search/token/quan hệ mà service congbao ở Phase 2/3 phải khớp chính xác.
