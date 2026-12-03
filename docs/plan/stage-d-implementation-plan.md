# Stage D — Dangling reference healing

## Context

Pipeline A(crawl) → B(document-processor OCR) → C(reference-extraction, LLM) đã chạy được và đã đánh giá ở quy mô thật (integration eval 2026-09-22: 3,017/6,476 `document_reference` rows đang dangling, 46.6%). Mảnh còn thiếu duy nhất trong kiến trúc lớn là **Stage D — healing các row dangling này**, hiện mới chỉ có 1 proposal doc chưa thiết kế chi tiết (`docs/proposal/stage-d-dangling-ref-healing.md`).

Research trong phiên này (đọc trực tiếp schema, `document-node.repository.ts`, `reference-extraction.service.ts`, `sync/` hiện có, convention module/job-queue) phát hiện các sự thật quan trọng làm thay đổi thiết kế so với những gì `sync/` hiện đang làm:

1. **Có 3 loại dangling, không phải 1** — đúng như proposal doc: (a) document-level (`target_document_id IS NULL`), (b) node-level (`target_node_id IS NULL` dù `target_document_id` đã đúng — do `document_node` bị rebuild toàn bộ với UUID mới mỗi lần, FK `ON DELETE SET NULL`), (c) cả hai null cùng lúc.
2. **`sync/` hiện có 3 bản cài đặt trùng lặp** của cùng một thuật toán heal document-level (`SyncService.healRefsForTarget`, `syncRefsBulkByCitation`'s inline loop, và `DocumentRepository.healDanglingReferences()` — cái này được `crawl/` tự gọi sau mỗi batch). Cả 3 đều dùng regex `extractCitationFromTitle(raw_citation_text)` thay vì cột `target_citation` đã được Stage C điền sẵn chính xác cho mục đích này (có cả index riêng cho việc này, chưa ai dùng).
3. **Không có cách heal cấp node "rẻ"** — locator `{dieu, khoan, diem}` không được lưu ở đâu cả sau khi resolve, nên heal node-level bắt buộc phải quay lại văn bản NGUỒN và chạy lại LLM extraction cho đúng Điều đó. May mắn là `walkDocumentNodes()` (pure function, `reference-extraction.node-walker.ts`) tái dùng được nguyên vẹn cho việc này nếu truyền vào đúng subset rows.
4. **`insertLlmReference` chỉ insert, không update** — dedup theo 6-field key bao gồm `targetNodeId`. Heal cấp node bằng cách chạy lại extraction suông sẽ tạo **row trùng lặp** thay vì lấp đầy row cũ — bắt buộc phải xoá row dangling cũ trước khi insert row mới.

Mục tiêu: thiết kế + lộ trình hiện thực Stage D theo 2 phase tách biệt rõ ràng theo chi phí/độ rủi ro, tái dùng tối đa code Stage C đã có, không phá vỡ `sync/` hiện tại.

## Thiết kế

Module mới: **`server/src/reference-healing/`** (đặt tên theo domain, không theo "stage-d" — đúng convention hiện có: `crawl/`, `sync/`, `reference-extraction/` đều là tên domain, "Stage A/B/C/D" chỉ là vocabulary của docs, không phải tên module).

### Phase D1 — heal document-level (đồng bộ, rẻ)

Scan `WHERE target_document_id IS NULL AND target_citation IS NOT NULL` (dùng index `document_reference_target_citation_idx` sẵn có, chưa ai dùng) → `findDocumentIdByCitation(target_citation)` (method có sẵn, `document.repository.ts:179-185`) → `UPDATE target_document_id` tại chỗ. Không cần xoá/insert lại vì chỉ sửa 1 cột trên row đã có, không đụng dedup key.

Thay thế cả 3 bản cài đặt trùng lặp nói trên. Row có `target_citation IS NULL` (reference chỉ có tên, không có số hiệu — schema không lưu title nên không có gì để tra rẻ) sẽ rơi qua D2.

### Phase D2 — heal node-level + title-only (bất đồng bộ, dùng LLM)

Xử lý: node-level dangling thật (`target_node_id IS NULL AND target_document_id IS NOT NULL AND source_node_id IS NOT NULL`), title-only document-level dangling (`target_document_id IS NULL AND target_citation IS NULL`), và phần còn sót sau D1.

Thuật toán, theo từng `source_document_id`:
1. Fetch toàn bộ node tree của văn bản NGUỒN 1 lần (`nodeRepo.findAllNodes`, method có sẵn).
2. Với mỗi row dangling, đi ngược từ `source_node_id` qua `parentId` để tìm ancestor gần nhất có `nodeType IN ('dieu','can_cu')` — đây là "unit" đã sinh ra row đó (hàm mới, pure, không phải repository method — xem bên dưới).
3. Gom các row dangling theo unit-root duy nhất cần re-extract.
4. Với mỗi unit-root: lấy subtree (root + toàn bộ descendant) từ tree đã fetch (lọc trong memory, không query thêm), truyền vào **`walkDocumentNodes()` không sửa đổi gì** → được đúng 1 `ReferenceExtractionUnit` tươi.
5. Gọi LLM extractor 1 lần/unit (`LLM_REFERENCE_EXTRACTOR` port có sẵn) → candidates mới.
6. Match candidate mới với row dangling cũ theo `(targetCitation ?? targetTitle, referenceType, changeType)` — **không match theo `rawText`** vì LLM output không deterministic (đã có tiền lệ non-determinism ở Stage B trong chính project này). Với match mà candidate mới resolve được target thật: **xoá row cũ + insert row mới trong 1 transaction** (dùng `withTx` pattern có sẵn, `document.repository.ts:169-177`). Không match hoặc vẫn null: để nguyên, chờ sweep sau — không coi là fail vĩnh viễn.

Chạy qua BullMQ riêng (không gắn vào `job-worker.ts` — union `JobType` ở đó đã đóng, chỉ dành cho `crawl/`, và bản thân codebase đã có tiền lệ "domain khác cần BullMQ thì tự có queue riêng": `document-processor-handoff-queue.*`). Theo shape **fire-and-poll** của `job-queue.service.ts`/`GET /jobs/:jobId` (nhiều LLM call, cần progress), không phải shape **submit-and-await** của `document-processor-handoff` (1 job, latency bounded) — vì D2 xử lý N văn bản × M unit mỗi lần.

### Giải quyết câu hỏi mở của proposal doc

Proposal doc để ngỏ: "case 3 (cả 2 null) có nên tự động thử resolve node ngay sau khi heal document-level thành công hay để sweep riêng?" — **Không cần code đặc biệt cho case 3**: sau khi D1 UPDATE `target_document_id`, row đó tự động trông giống hệt case 2 ở lần scan D2 tiếp theo (query D2 không phân biệt được, và không cần phân biệt). Chỉ cần quyết định vận hành: `DocumentLevelHealService.heal()` sau khi heal xong, thu thập các `sourceDocumentId` vừa đổi và tự enqueue 1 job D2 scoped đúng các văn bản đó — đóng gap case 3 ngay mà không cần sweep toàn corpus.

## File cần tạo/sửa

```
server/src/reference-healing/
  reference-healing.module.ts        # imports: [DbModule, ReferenceExtractionModule]; providers re-declare DocumentRepository/DocumentNodeRepository (đúng convention mọi module top-level khác)
  reference-healing.config.ts        # registerAs('referenceHealing', ...) — queueName, workerConcurrency, chunkSize; reuse jobQueueConfig.redis
  reference-healing.controller.ts    # @ApiTags('reference-healing')
  document-level-heal.service.ts     # D1
  node-level-heal.service.ts         # D2 orchestration (group → ancestor-walk → LLM → match → tx delete+insert)
  node-level-heal-queue.service.ts   # D2 BullMQ Queue wrapper, kiểu job-queue.service.ts
  node-level-heal-worker.ts          # D2 BullMQ Worker, kiểu document-processor-handoff-worker.ts (file shape)
  unit-ancestor-resolver.ts          # pure: findUnitRoot(rows, sourceNodeId), collectUnitSubtree(rows, unitRootId) — tái dùng NodeWalkerInputRow type từ reference-extraction.node-walker.ts
  dto/ (list-dangling-refs*, heal-document-level*, enqueue-node-level-heal.dto.ts, node-heal-job-status-response.dto.ts — theo đúng khuôn class-validator + @ApiProperty của sync/dto/*)
  reference-healing.module.spec.ts   # DI-wiring check, khuôn retrieve.module.spec.ts
  *.service.spec.ts, unit-ancestor-resolver.spec.ts
```

Sửa file có sẵn:
- **`server/src/persistence/document.repository.ts`** — thêm 4 method nhỏ cạnh `healDanglingReferences` (dòng 547): `findDanglingByTargetCitation()`, `updateReferenceTargetDocument(id, targetDocumentId)`, `findDanglingByTargetNode()`, `deleteReferenceById(id)`.
- **`server/src/reference-extraction/reference-extraction.service.ts`** — tách khối resolve target (dòng 148-160) thành method public `resolveCandidateTarget(candidate)`, để D2 gọi lại thay vì chép logic thứ tự citation→title→node.
- **`server/src/app.module.ts`** — thêm `ReferenceHealingModule` + `referenceHealingConfig` vào `load`.
- **`server/src/main.ts`** — thêm `.addTag('reference-healing', ...)`.
- **`server/src/config/env.validation.ts`** — Joi entry cho biến env mới (nếu có, ví dụ `REFERENCE_HEALING_WORKER_CONCURRENCY`).
- **`server/src/crawl/crawl.service.ts`** (4 chỗ gọi `healDanglingReferences()`) + **`document-sync-cascade.service.ts`** (1 chỗ) — chuyển sang gọi `DocumentLevelHealService.heal()`.

Không cần migration — schema đã đủ cột/index cho thiết kế này (`target_citation`, `target_node_id`, `source_node_id`, index trên `target_citation`).

## Endpoint

- `PATCH /reference-healing/document-level` — body `{ citation?: string }` (rỗng = sweep toàn bộ), trả `{ healedReferences, healed[] }`. Cuối hàm, tự enqueue D2 scoped theo các `sourceDocumentId` vừa đổi (đóng case 3).
- `POST /reference-healing/node-level` — body `{ sourceDocumentIds?: string[] }` (rỗng = sweep toàn backlog, chunk nội bộ theo config), trả `{ jobId }` ngay.
- `GET /reference-healing/node-level/:jobId` — poll, DTO giống `JobStatusResponseDto` sẵn có.
- `POST /reference-healing/node-level/:jobId/cancel`.
- `GET /reference-healing/dangling?taxonomy=document|node|both&sourceDocumentId=&referenceType=` — audit list, **phong phú hơn** `sync/refs/dangling` hiện tại (endpoint cũ chỉ show được document-level, cứng `isNull(targetDocumentId)`).

`sync/`'s endpoint cũ **giữ nguyên, không xoá** trong đợt này (đúng tinh thần "coexist" của proposal doc) — chỉ cập nhật mô tả Swagger trỏ sang endpoint mới. Ngoại lệ: `DocumentRepository.healDanglingReferences()` xoá luôn sau khi rewire xong (bước dưới), vì lúc đó nó không còn caller nào và mang sẵn bug regex đã biết — khác với `sync/`'s bản HTTP-facing (vẫn còn reachable, ngoài phạm vi đợt này).

## Test strategy

- Unit spec cho từng service mới, mock repository/LLM port (khuôn `sync.service.spec.ts`'s `jest.fn()` injection style).
- `unit-ancestor-resolver.spec.ts` — pure, không mock, feed row array giả lập.
- Case quan trọng nhất cần test ở `node-level-heal.service.spec.ts`: match+resolve → xoá+insert trong tx; match nhưng vẫn null → không đụng gì; không match → bỏ qua; 2 row cùng 1 unit → cả 2 heal độc lập trong 1 lần gọi LLM.
- Mở rộng `document.repository.integration.spec.ts` (better-sqlite3) cho 4 method repo mới — đặc biệt để bắt lỗi query/index sai mà unit mock không bắt được.
- `reference-healing.module.spec.ts` khuôn `retrieve.module.spec.ts`; override `postgresConfig.KEY`/`DRIZZLE`/`jobQueueConfig.KEY`/`referenceHealingConfig.KEY` vì queue service tạo `Queue`/`Worker` thật trong constructor.

## Thứ tự hiện thực (milestone)

1. Tách `resolveCandidateTarget` khỏi `reference-extraction.service.ts` — refactor thuần, chạy spec cũ để confirm không regression. Rủi ro 0, mở đường cho D2.
2. **D1 trọn vẹn**: repo methods + `DocumentLevelHealService` + endpoint + spec. Không cần Redis/BullMQ. Verify bằng audit endpoint mới trước/sau khi chạy trên backlog thật (~3,000 row) để có baseline số heal được.
3. Rewire 5 call site sang D1, xoá `DocumentRepository.healDanglingReferences()` (dead code sau rewire).
4. `unit-ancestor-resolver.ts` + spec — pure, test độc lập trước khi gắn vào bất cứ gì khác.
5. **D2 core không có queue trước** — `NodeLevelHealService.healBatch(sourceDocumentIds)` như 1 method inject thường, unit test với LLM mock, rồi thử tay trên 2-3 văn bản dangling thật để validate logic match/xoá/insert trước khi bọc BullMQ quanh nó (đây là phần rủi ro cao nhất — heuristic match LLM non-deterministic).
6. Bọc BullMQ: queue/worker/config/DTO/poll endpoint + module spec.
7. Chạy thật trên backlog ~3,000 row theo kỷ luật chunk đã có của project (bắt đầu ~20 văn bản nguồn, sau đó ~50, report giữa các chunk) — coi như 1 đợt backfill, không chạy 1 phát toàn bộ không giám sát.

## Verification

- `npm test -- reference-healing` sau mỗi milestone có spec mới.
- `npm run build` trước khi tin bất kỳ thay đổi nào đã "chạy" (dev server serve compile cũ im lặng — đã ghi trong CLAUDE.md).
- E2E thủ công D1: gọi `GET /reference-healing/dangling?taxonomy=document` lấy count trước → `PATCH /reference-healing/document-level` → gọi lại audit endpoint, confirm count giảm đúng bằng `healedReferences` trả về.
- E2E thủ công D2: chọn 1-2 `source_document_id` biết chắc có node-level dangling (từ audit endpoint `taxonomy=node`) → `POST /reference-healing/node-level` scoped đúng document đó → poll `GET .../:jobId` tới khi `completed` → `SELECT` trực tiếp Postgres xác nhận row cũ đã bị xoá, row mới có `target_node_id` non-null, không có row trùng lặp thừa.
- Sau khi D1+D2 chạy hết trên backlog thật: so `document_reference` dangling-rate trước/sau (báo cáo giống format các report `docs/report/*` đã có trong project), ghi report mới vào `docs/report/` theo đúng convention 2 bản (EN authoritative + .vi.md) nếu muốn giữ lịch sử đánh giá nhất quán với các stage trước.
