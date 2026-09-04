# document-processor — kế hoạch triển khai (dịch vụ trích xuất text tài liệu, chỉ hỗ trợ PDF)

## Bối cảnh

Stage A (Phase 0–4 của `docs/plan/stage-a-implementation-plan.vi.md`) đã hoàn thiện về code: cơ chế fallback Gate 2 của `CrawlService` và bước bàn giao vô điều kiện của `ChinhPhuCrawlService` đều đã gọi `DOCUMENT_TEXT_EXTRACTOR`, resolve về 1 queue chạy trên BullMQ (`DocumentProcessorHandoffQueueService`) bọc quanh 1 HTTP client thật (`DocumentProcessorTextExtractorService`) POST tới `{DOCUMENT_PROCESSOR_BASE_URL}/extract` và poll `GET {DOCUMENT_PROCESSOR_BASE_URL}/extract/{jobId}`. **Hiện tại không có gì trả lời URL đó cả.** document-processor — dịch vụ Python/FastAPI riêng làm OCR/VLM mà các tài liệu thiết kế đã mô tả — chưa bao giờ được xây dựng thật; chỉ có các script đánh giá dùng-một-lần nằm trong `sandbox/`.

Kế hoạch này xây dựng dịch vụ đó cho thật, giới hạn đúng phạm vi đã yêu cầu rõ ràng: **chỉ hỗ trợ PDF.** `.docx`/`.doc` bị reject và log giống hệt như `.rtf` hiện đã có — chưa tích hợp textract/markitdown ở giai đoạn này (xem sơ đồ tham chiếu mà kế hoạch này bám theo, `docs/proposal/Luồng xử lí văn bản.jpg` — 2 nhánh `.doc`/`.docx` của sơ đồ đó được gộp vào cùng đường reject-và-log với nhánh `.rtf` của nó, cho lần xây dựng này). Hai lượt khảo sát (1 lượt đọc trực tiếp code và report thật trong `sandbox/extract-tool-resilience/`, 1 lượt đọc các tài liệu quyết định thiết kế còn lại) cộng với 2 bản kế hoạch triển khai độc lập đã hội tụ ở gần như mọi điểm; 2 điểm rẽ nhánh thật sự (cách định tuyến trang, backend lưu job) đã được hỏi trực tiếp và chốt lại bên dưới. Mục tiêu là 1 dịch vụ khớp đúng với hợp đồng (wire contract) *đã có sẵn, đã được test* ở phía TS, tái dùng đúng bằng chứng thực tế dự án đã bỏ công sức có được (prompt/tham số/kiểu retry của VLM đã được kiểm chứng trong `run_vlm_scale_test.py`), và trung thực trong log về phần nào (seal detection, reject định dạng) là heuristic mới chưa được kiểm chứng, chứ không phải đã được chứng minh.

## Hợp đồng giao tiếp (wire contract) — đã cố định, không được thiết kế lại

Đã được cài đặt và test ở phía gọi — document-processor phải khớp đúng y hệt:

- `POST {baseUrl}/extract` — multipart/form-data: các field text `citation`, `title`, `sourceUrl`, cộng 1 hoặc nhiều field `files` lặp lại (byte thô + filename, **không có Content-Type** — `document-download.service.ts` dựng Blob từ buffer thô, không có MIME type) → `200 {"jobId": string}`.
- `GET {baseUrl}/extract/{jobId}` → `{status: 'pending'|'processing'|'ok'|'rejected'|'error', fullText: string|null, extractionMethod: string|null, reason: string|null, pageProvenance: [{page: number, method: string}]}`.
- **Reject không bao giờ được thể hiện qua 1 lỗi HTTP từ `POST /extract`.** 1 response không phải 2xx ở đó sẽ khiến client TS ném `BadGatewayException` — đúng là điều kích hoạt retry theo cấp số nhân `attempts:3` ở tầng BullMQ của bên gọi (`document-processor-handoff-queue.service.ts`) — retry lại 1 kết quả tất định kiểu "đây là file .docx" 3 lần thì chẳng được gì. `POST /extract` luôn trả về `200 {jobId}` cho bất kỳ multipart body hợp lệ nào; việc reject vì định dạng/con dấu chỉ được thể hiện qua 1 `status:'rejected'` cuối cùng (terminal) từ endpoint poll.
- **Đã xác nhận khi đọc lại `document-processor-text-extractor.service.ts`'s `pollUntilDone`:** cả kết quả terminal do document-processor báo về lẫn việc client tự bỏ cuộc khi hết thời gian poll đều resolve promise bình thường (không bao giờ throw). Nghĩa là retry ở tầng BullMQ bên ngoài về cơ bản chỉ kích hoạt khi có lỗi tầng transport (mạng/HTTP), không phải khi có 1 kết quả xử lý thật — nên rủi ro "nhân đôi retry" giữa 2 tầng là không nhiều. Hệ quả thật sự duy nhất: 1 lần gửi lại do lỗi transport sẽ gọi `POST /extract` lại từ đầu với 1 `jobId` **mới**, không có token nối tiếp nào cả — nên document-processor cần nhận ra "đây là cùng 1 bộ byte file với 1 job đã xử lý (hoặc đang xử lý) từ trước" để khỏi trả tiền VLM lại từ đầu — xem phần Khả năng phục hồi (Resumability) bên dưới.

## Cái gì đã được kiểm chứng (tái dùng gần như nguyên văn) và cái gì thật sự mới

**Tái dùng trực tiếp**, tất cả từ `sandbox/extract-tool-resilience/scripts/run_vlm_scale_test.py` (cấu hình production cuối cùng đã được xác nhận, không phải các lần thử pipeline docling trước đó):
- Gateway: Bifrost (tương thích OpenAI `/v1/chat/completions`), model `SDS-AI/softdream` (tự host qua vLLM) — **đã xác nhận là lựa chọn production cuối cùng**, không chỉ là ứng viên đánh giá. Gemini (cloud) bị loại (âm thầm content-filter các trang có tiêu đề/quốc hiệu chính phủ).
- Tham số request: `max_tokens: 24000`, `temperature: 0.0`, `reasoning_effort: "none"` (cách duy nhất đã xác nhận hoạt động để tắt token "suy nghĩ" ẩn của model này trên deployment này).
- **Request đúng theo từng trang** (1 ảnh trang cho mỗi lần gọi) — gateway tự áp timeout cứng 300s của riêng nó bất kể client đặt gì; trung bình mỗi trang 23-50s (một số outlier 170-225s), an toàn dưới ngưỡng đó, khác với việc gộp nhiều trang vào 1 request.
- Nguyên văn prompt (`run_vlm_scale_test.py:66-110`): phiên âm đúng nguyên văn, nối lại bất kỳ chỗ xuống dòng nào do wrap chữ khi in thành 1 dòng output duy nhất (đúng là cách sửa đã xác nhận cho lỗi 107/2016/QH13 — output của document-processor **không bao giờ** được chứa 1 chỗ xuống dòng giữa câu, nếu không parser phía sau sẽ nhận nhầm ranh giới Điều/Khoản), xử lý tiêu đề 2 cột, bỏ số trang in, bảng biểu diễn dưới dạng HTML `<table>/<tr>/<td>` thật với `colspan`/`rowspan` (không bao giờ dùng bảng Markdown/LaTeX — parser TS hiện tại chỉ nhận diện `^<table\b`/`^<\/table\s*>` neo ở đầu dòng, không nhận gì khác).
- Render trang: `pypdfium2`, `scale=2.0`, PNG, base64.
- Kiểu retry: tóm tắt lỗi có giới hạn độ dài, đã được làm sạch (≤300 ký tự, chỉ lấy `error.type`/`error.message` — đã từng phát hiện 1 lỗi thật theo cách này: response lỗi của gateway có thể echo lại nguyên cả request, kể cả ảnh base64, thành 1 dòng log 33MB nếu stringify thẳng tay).
- `pdf-inspector==0.2.7`: đã xác nhận đáng tin cậy 100% khi phân loại trang nào cần OCR (100/100 tài liệu, 20/20 tài liệu scan được gắn cờ đúng, không bịa nội dung) — nhưng output `.markdown`/bảng của chính nó thì **không đáng tin** (31% tài liệu số hóa "sạch" trong đúng bộ corpus này render ra 1 bảng giả trên đoạn văn bình thường, 10/10 kiểm tra tay xác nhận là false positive). Không bao giờ dùng output markdown/bảng của nó cho bất kỳ việc gì.

**Thật sự mới, xây từ đầu ở giai đoạn này** (không có code hay cách tiếp cận nào đã kiểm chứng cho bất kỳ điều nào dưới đây — phải nói thẳng điều này trong log):
- **Quyết định định tuyến trang: VLM xử lý mọi trang được chấp nhận, vô điều kiện.** (Điểm rẽ nhánh đã chốt — xem bên dưới.) `pages_needing_ocr`/`is_complex_layout` của `pdf-inspector` chỉ được ghi lại như **metadata mô tả**, không bao giờ dùng để rẽ nhánh hành vi — tránh việc gắn 1 đường trích xuất hoàn toàn chưa được kiểm chứng (pdfplumber, chưa từng được đánh giá với bộ corpus hay parser này ở bất kỳ đâu trong repo) vào đúng bản build đang quyết định cái gì được đưa vào corpus production. Metadata này vẫn được thu thập (rẻ, ~0.18s/tài liệu) chính là để xây dựng bằng chứng cho việc kiểm chứng 1 đường nhanh sau này.
- **Phát hiện con dấu che nội dung: 1 tín hiệu mới duy nhất — chính VLM tự báo cáo**, theo lựa chọn đã chốt rõ ràng lúc lập kế hoạch. Mở rộng prompt đã kiểm chứng thêm 1 dòng đánh dấu cuối cùng, chặt chẽ: `[[SEAL:NONE]]` / `[[SEAL:SIGNATURE_ONLY]]` / `[[SEAL:CONTENT]]`. Parse bằng regex neo vị trí, strip trước khi dùng. Đánh dấu bị thiếu/sai định dạng mặc định về `NONE` nhưng log 1 warning rõ ràng — không bao giờ âm thầm bỏ qua, không bao giờ coi tín hiệu mơ hồ là dương tính. Bất kỳ trang nào có kết quả `CONTENT` sẽ reject **toàn bộ tài liệu**, dừng ngay việc xử lý các trang còn lại (theo đúng tài liệu thiết kế: 1 văn bản pháp luật phải đầy đủ, không được index từng phần).
- **Cổng định dạng**: soi magic-byte (`%PDF-` ở đầu file), không dùng đuôi filename hay Content-Type (vốn không có) của multipart — filename chỉ được dùng để làm rõ *lý do* reject (VD `"DOCX không được hỗ trợ ở giai đoạn hiện tại"` thay vì 1 câu chung chung `"không phải PDF hợp lệ"`). Chỉ cần 1 file không phải PDF trong 1 lần gửi nhiều file là reject cả job, cùng logic tất-cả-hoặc-không-gì như cổng con dấu.
- **Khả năng phục hồi (resumability) của job/trang**: ghi nhớ theo content-hash + checkpoint trên Redis (xem bên dưới) — chưa có tiền lệ nào trong repo này cho câu chuyện phục hồi-sau-crash của 1 dịch vụ thật.

## Các điểm rẽ nhánh đã chốt

1. **Định tuyến trang — VLM cho mọi trang** (không định tuyến theo `pages_needing_ocr`). Mọi trang được chấp nhận đều trả giá qua đường VLM đã kiểm chứng; không có gì được phục vụ từ 1 đường nhanh chưa kiểm chứng trong bản build này.
2. **Nơi lưu job — Redis, tái dùng, trên 1 logical DB index riêng** (VD `redis://redis:6379/1`, khác với index mặc định 0 của BullMQ) — không phải 1 file SQLite mới, không phải cùng DB index với các queue của NestJS. Cách này vẫn giữ được tính chất "không thêm phụ thuộc hạ tầng mới" trong khi vẫn cho keyspace riêng của document-processor sự cách ly thật sự khỏi keyspace của BullMQ.

## Cấu trúc dịch vụ

1 thư mục top-level mới, ngang hàng với `server/`, `agent-bot/`, `legal-mcp/` (1 dịch vụ ứng dụng thật, lâu dài — không phải `sandbox/`, vốn rõ ràng chỉ dùng-rồi-bỏ, cũng không phải `docker/`, vốn chỉ chứa Dockerfile để tùy biến các image có sẵn):

```
document-processor/
├── Dockerfile
├── requirements.txt
├── .env.example              # VLM_BASE_URL / VLM_API_KEY / VLM_MODEL / REDIS_URL / các tham số concurrency
├── app/
│   ├── main.py                # FastAPI() app, GET /healthz, mount router
│   ├── config.py              # pydantic-settings: mọi tham số đều lấy từ env
│   ├── models.py              # SubmitResponse / StatusResponse / PageProvenance — khớp đúng interface TS
│   ├── routes/extract.py      # POST /extract, GET /extract/{job_id}, GET /internal/jobs/{job_id}
│   ├── jobs/
│   │   ├── store.py           # Lưu trên Redis: hash của job + hash checkpoint theo (content_hash, trang), TTL
│   │   └── runner.py          # điều phối classify(chỉ metadata)->render->vlm->seal-check->merge->normalize
│   ├── pipeline/
│   │   ├── format_check.py    # soi magic-byte; dựng lý do reject (theo từng loại đuôi file)
│   │   ├── classify.py        # bọc pdf_inspector.process_pdf -> page_count + metadata mô tả
│   │   ├── vlm_client.py       # render pypdfium2 + gọi Bifrost; port gần như nguyên văn call_vlm()/_safe_error_summary()
│   │   ├── prompt.py            # PROMPT đã kiểm chứng + phần thêm về đánh dấu con dấu
│   │   ├── retry.py               # 3 vòng x 3 lần thử, backoff nội bộ 5s/10s, khoảng cách giữa vòng 5 phút/20 phút
│   │   └── normalize.py             # strip đánh dấu con dấu, strip code fence phòng hờ, neo tag <table> vào đầu dòng, nối các trang
│   └── recovery.py                    # quét lúc khởi động + quét định kỳ (~5 phút) tìm trang bị kẹt ở 'processing'
└── tests/
    ├── unit/                          # format_check, normalize, parse đánh dấu con dấu, job store (fakeredis)
    └── integration/                    # TestClient chạy trên các PDF mẫu thật đã có sẵn trong sandbox/
```

Dependency (`requirements.txt`, cài qua `uv pip install` trong Dockerfile cho nhất quán với công cụ Python hiện có của repo): `fastapi`, `uvicorn[standard]`, `python-multipart`, `pydantic`, `pydantic-settings`, `redis`, `pypdfium2`, `pdf-inspector`, `pillow`, `requests`. Không có `pdfplumber`, không có `docling`, không có `torch` — không cái nào cần thiết cho thiết kế VLM-cho-mọi-trang (`pdfplumber` và bất kỳ bộ phân loại khả-năng-có-bảng nào đều bị hoãn lại có chủ đích, xem bên dưới).

## Pipeline xử lý 1 tài liệu

1. **Kiểm tra định dạng** — soi magic-byte mọi file được gửi lên. Bất kỳ file nào không bắt đầu bằng `%PDF-` → cả job có trạng thái terminal `status:'rejected'`, lý do nêu rõ file nào và có vẻ là định dạng gì.
2. **Content-hash + kiểm tra khả năng tiếp tục** — `content_hash = sha256` trên byte nối liền của mọi file được gửi, theo đúng thứ tự. Tra trạng thái checkpoint trang đã có trong Redis dưới hash này: bất kỳ trang nào đã `done` (từ 1 job trước — kể cả job sinh ra do gửi lại vì lỗi transport) được tái dùng nguyên trạng, không bao giờ gửi lại cho VLM. Đây chính là cơ chế ngăn tầng retry của bên gọi trả tiền lại cho các trang đã xong.
3. **Classify (chỉ lấy metadata)** — gọi `pdf_inspector.process_pdf()` 1 lần cho mỗi file; ghi lại `.page_count` và `.pages_needing_ocr`/`.is_complex_layout` theo từng trang làm metadata log/quan sát. Bọc sao cho bất kỳ exception nào ở đây chỉ bị log rồi bỏ qua, không bao giờ làm fail cả job (không nằm trên đường xử lý chính).
4. **Từng trang (với mọi trang chưa `done`)** — render qua `pypdfium2` (scale 2.0) → PNG → base64 → gọi VLM với prompt đã kiểm chứng + phần thêm đánh dấu con dấu, `max_tokens=24000, temperature=0.0, reasoning_effort="none"`. Ngân sách retry: lần thử 1 ngay lập tức, nếu fail đợi 5s rồi 10s cho lần 2-3 (khớp đúng harness đã kiểm chứng); nếu cả 3 đều fail, trang được xếp lại vào **vòng thứ 2** khoảng 5 phút sau (thêm 1 đợt 3 lần thử), và **vòng thứ 3** khoảng 20 phút sau khi vòng 2 bắt đầu — 1 trang fail cả 3 vòng bị đánh dấu fail vĩnh viễn. Ngân sách mở rộng này là phản ứng trực tiếp trước bằng chứng đã xác nhận (`22-2021-QH15` fail hẳn 1 lần rồi thành công ở lần retry không đổi gì cấu hình) rằng nhóm lỗi này không hoàn toàn tất định. Chạy hoàn toàn ở phía server, không phụ thuộc việc bên gọi có còn đang poll hay không.
5. **Dừng sớm vì con dấu** — ngay khi có 1 trang nào có đánh dấu parse ra là `CONTENT`, dừng xử lý các trang còn lại của job này và chốt `status:'rejected'`.
6. **Chốt kết quả**: nếu có trang bị reject vì con dấu → `rejected`. Nếu không, nếu có trang hết cả 3 vòng retry → `error`. Nếu không → `ok`, `fullText` = kết quả nối các trang theo đúng thứ tự sau khi normalize, `extractionMethod: 'vlm'`.
7. **Normalize** (áp dụng cho từng trang trước khi nối cuối cùng): strip đánh dấu `[[SEAL:...]]`; strip code fence Markdown ở đầu/cuối nếu model lỡ thêm vào dù đã được dặn; ép bất kỳ tag `<table>`/`</table>` nào xuống dòng riêng nếu model lỡ chèn giữa dòng (giảm rủi ro cho regex neo-đầu-dòng của parser trước 1 lỗi định dạng của LLM); nối các trang bằng `"\n\n"`.

## Mô hình job/worker

1 tiến trình FastAPI duy nhất, **1 uvicorn worker duy nhất** (`--workers 1` — job store dựa trên Redis vẫn cần đúng 1 tiến trình sở hữu executor, nếu không `GET /extract/{jobId}` có thể rơi vào 1 tiến trình chưa từng chạy job đó). `POST /extract` làm kiểm tra định dạng (rẻ) đồng bộ, ghi trạng thái job + trang ban đầu vào Redis, submit việc xử lý tài liệu vào 1 `ThreadPoolExecutor(max_workers=DOCUMENT_PROCESSOR_MAX_CONCURRENT_VLM, mặc định 2)` dùng chung cho cả tiến trình — khớp cả với concurrency đã kiểm chứng của harness lẫn giá trị mặc định `DOCUMENT_PROCESSOR_WORKER_CONCURRENCY` phía NestJS — và trả về `{jobId}` ngay lập tức. Worker lấy trang tiếp theo còn cần xử lý từ **bất kỳ** job nào đang chạy (không nhất thiết theo từng tài liệu một), giúp rút ngắn thời gian thực tế cho tài liệu lớn vì các trang của 1 tài liệu lớn có thể chạy đồng thời với nhau, chỉ bị giới hạn bởi ngưỡng chung. Việc gửi job mới không bao giờ bị từ chối vì hết chỗ — job xếp hàng bền vững trong Redis.

**Khả năng phục hồi**: checkpoint từng trang (status/text/method/vòng-thử) được ghi vào Redis ngay khi mỗi trang xong, khóa theo `(content_hash, page_index)`. Khi tiến trình khởi động, quét mọi trang còn ở trạng thái `processing` (chỉ có thể xảy ra nếu 1 worker chết giữa chừng) và đưa về lại `pending` (đủ điều kiện xử lý tiếp). 1 lượt quét sống mỗi ~5 phút làm điều tương tự cho bất kỳ trang nào kẹt ở `processing` lâu hơn ~400s (ngưỡng cứng 300s của gateway cộng thêm biên độ) — bắt được cả trường hợp worker chết giữa lúc đang chạy dài, không chỉ lúc khởi động lại. Job hash có TTL (VD 24h), được refresh mỗi lần cập nhật, để 1 job mà bên gọi đã bỏ cuộc (xem phần lệch timeout bên dưới) vẫn tra được nếu sau này có ai quay lại kiểm tra.

## Quan sát thêm (an toàn — client TS chỉ ép kiểu `as` không kiểm tra, không validate schema chặt)

Thêm `pagesTotal`, `pagesDone`, `pagesFailed`, `startedAt`, `lastPageCompletedAt`, `etaSeconds` vào mọi response của `GET /extract/{jobId}`, cùng 1 view admin nhỏ `GET /internal/jobs/{jobId}` liệt kê status/vòng-thử/lỗi-gần-nhất theo từng trang (giới hạn độ dài, không bao giờ trả nguyên output model). Phía NestJS bỏ qua các field lạ; việc này biến câu hỏi "vì sao tài liệu X bị reject" thành có thể trả lời được mà không cần đọc lại raw output của VLM.

## Log có cấu trúc

1 file JSON Lines ghi-thêm-dòng duy nhất, `log/document-processor-events.jsonl` (ở gốc project, khớp đúng quy ước của chính `PipelineLogService` — đã được `.gitignore` gốc bao phủ qua `log/*.jsonl`), tuần tự hóa để chỉ 1 writer ghi tại 1 thời điểm, ghi theo kiểu best-effort (lỗi ghi log chỉ được báo cáo, không bao giờ ném ra làm hỏng pipeline đang được quan sát). Mọi điểm gọi log lỗi đều đi qua 1 helper tóm tắt lỗi dùng chung (≤300 ký tự, chỉ lấy field có cấu trúc) — lỗi dòng-log-33MB không được phép tái diễn ở bất kỳ đâu, không chỉ ở chỗ gọi VLM vốn đã từng phát hiện ra nó. Các loại sự kiện: `job_received`, `job_rejected_format`, `page_attempt`, `page_seal_flag`, `job_terminal`, `worker_recovered_stalled_page`.

## Docker / triển khai

1 service `document-processor` mới trong `docker-compose.yml` gốc, port trong container là 8000, map ra **host port 8008** (service `chromadb` hiện tại đã chiếm host port 8000 — 1 xung đột thật, đã xác nhận, với giá trị mặc định hiện tại của `document-processor.config.ts`). `depends_on: redis` (healthy). Thêm `DOCUMENT_PROCESSOR_VLM_BASE_URL`/`DOCUMENT_PROCESSOR_VLM_API_KEY`/`DOCUMENT_PROCESSOR_VLM_MODEL` vào `.env.example` gốc, theo đúng tên đã được kiểm chứng trong `sandbox/extract-tool-resilience/.env` (không bao giờ commit, cùng cách xử lý `.gitignore`) — đây là lần đầu tiên credential của gateway Bifrost chuyển ra khỏi 1 `.env` chỉ nằm trong sandbox. Cần xác minh lúc build xem wheel của `pdf-inspector` có cần gì thêm ngoài base image `python:3.13-slim` hay không, và xác minh container có thực sự với tới được địa chỉ thật của gateway hay không (trong cấu hình sandbox nó là 1 IP LAN, không phải `localhost`) — cả 2 điều này được đánh dấu là rủi ro thật, chưa xác minh, không được coi là mặc nhiên đúng.

**Các thay đổi cấu hình bắt buộc ở phía NestJS hiện có** (code Stage A đã xây xong, không thuộc phạm vi bản build này, nhưng phải làm trước khi document-processor chạy thật với traffic thật):
- `server/.env` (và `.env.example`, hiện đang thiếu hẳn khối `DOCUMENT_PROCESSOR_*` từ Phase 4 — 1 khoảng trống có sẵn mà đợt triển khai này nên khép lại): đặt `DOCUMENT_PROCESSOR_BASE_URL=http://localhost:8008`.
- Nâng `DOCUMENT_PROCESSOR_TIMEOUT_MS` từ giá trị mặc định 10 phút lên gấp nhiều lần trường hợp tệ nhất đã quan sát được — 1 tài liệu 163 trang thật đã mất ~100 phút chỉ riêng cho VLM khi đánh giá; **đề xuất ≥3 giờ (`10800000`)**. Nếu không, bên gọi sẽ nhận nhầm 1 tài liệu lớn đang xử lý hợp lệ thành `error` và sẽ không tự động quay lại kiểm tra sau đó (đã xác nhận: đường bỏ-cuộc-khi-hết-thời-gian-poll resolve bình thường, không retry) — bản ghi job của document-processor vẫn đúng và tra được bất kể việc đó, nhưng không có gì phía bên gọi quay lại kiểm tra. 1 lượt đối chiếu định kỳ ở phía Stage A là 1 việc hợp lý để làm tiếp theo nhưng nằm ngoài phạm vi bản build này.

## Cái gì bị hoãn lại, và vì sao

| Hoãn lại | Vì sao |
|---|---|
| Hỗ trợ `.docx`/`.doc`/textract/markitdown | Phạm vi đã chốt rõ ràng cho giai đoạn này — reject giống hệt `.rtf` |
| pdfplumber / bất kỳ đường trích xuất nào không qua VLM | Theo đúng điểm rẽ nhánh đã chốt — chưa có bằng chứng đánh giá nào ở bất kỳ đâu trong repo; không đưa vào đường quyết định-vào-corpus ở giai đoạn này |
| Bộ phân loại khả-năng-có-bảng (`detect_table_gridlines.py` hoặc tương tự) | Chưa từng được kiểm chứng như 1 bộ phân loại theo từng trang thật (chỉ từng dùng để xếp hạng tài liệu lúc chọn mẫu); dù sao cũng không cần thiết vì mọi trang đã đi qua đúng 1 prompt VLM xử lý bảng thống nhất |
| Tín hiệu phát hiện con dấu thứ 2 (CV/heuristic) | Đã chọn rõ ràng dùng 1 tín hiệu VLM-tự-báo-cáo duy nhất thay vì xây thêm 1 lớp kiểm tra riêng |
| Task queue thật (RQ/Celery) | Checkpoint theo từng trang trên Redis đã để sẵn đường nâng cấp sạch nếu khối lượng công việc đòi hỏi; chưa cần thiết cho 1 bản MVP 1-tiến-trình ở quy mô hiện tại |
| Kiểm tra chéo hallucination số hiệu văn bản | 1 rủi ro thật, đã được nêu tên, còn bỏ ngỏ từ chuỗi đánh giá trước đó — là 1 hướng điều tra riêng, không chặn bản build này |

## File then chốt

- `server/src/text-extraction/document-processor-text-extractor.service.ts`, `document-processor.config.ts` — đúng hợp đồng document-processor phải khớp.
- `server/src/job-queue/document-processor-handoff-queue.service.ts` — xác nhận ngữ nghĩa retry kiểu resolve-không-throw, dẫn tới thiết kế khả năng phục hồi.
- `sandbox/extract-tool-resilience/scripts/run_vlm_scale_test.py` — prompt, tham số request, và kiểu retry cần port sang.
- `server/src/crawl/document-node.parser.ts` — đúng hợp đồng bảng/xuống-dòng mà parser tiêu thụ (`HTML_TABLE_OPEN`/`CLOSE`, yêu cầu không xuống dòng giữa câu từ vụ 107/2016/QH13).
- `docker-compose.yml`, `server/.env.example` — nơi dịch vụ mới và cấu hình mới sẽ nằm.
- `docs/proposal/scraping-pipeline-stage-a-design.md` §3–§6 — hợp đồng thẩm quyền về việc chia reject/error và hình dạng output.

## Kiểm chứng

1. **Test đơn vị**: phát hiện định dạng qua magic-byte (kể cả trường hợp tất-cả-hoặc-không-gì khi gửi nhiều file), parse đánh dấu con dấu (cả 3 giá trị cộng trường hợp thiếu/sai định dạng → `NONE` + có log warning), normalize (strip code fence, neo tag bảng vào đầu dòng), job store trên Redis qua `fakeredis` (tạo → checkpoint từng trang → chốt kết quả → TTL; xác nhận cách ly DB-index khỏi key của BullMQ).
2. **Test tích hợp, dùng PDF mẫu thật đã có sẵn trong repo** (không cần fixture mới): 1 tài liệu scan 1 trang từ `sandbox/extract-tool-resilience/samples/pdf-inspector/`, và — làm baseline hồi quy — `107-2016-QH13_luat-thue-xuat-khau-thue-nhap-khau.pdf` từ `sandbox/extract-tool-resilience/samples/docling/`. Gửi qua `TestClient` của FastAPI, poll tới trạng thái cuối, rồi đưa `fullText` trả về qua `parseDocumentBody()` thật (qua 1 harness Node nhỏ) — xác nhận đúng kết quả 22 Điều/5 Chương đã biết trước, và grep riêng câu trích dẫn chéo đã biết để xác nhận nó không bao giờ bị tách qua 2 dòng.
3. **Diễn tập khả năng phục hồi**: kill tiến trình giữa chừng lúc đang xử lý 1 tài liệu nhiều trang, khởi động lại, xác nhận nó tiếp tục từ trang kế tiếp còn dang dở chứ không phải từ trang 1.
4. **Kiểm tra thủ công đầu-cuối**: `docker compose up redis document-processor`, trỏ `DOCUMENT_PROCESSOR_BASE_URL` trong `server/.env` vào port mới, kích hoạt 1 lượt sync thật cho vanban.chinhphu.vn với 1 số hiệu có file đính kèm PDF dạng scan qua đúng đường crawl thật, và xác nhận nó vào tới Postgres dưới dạng `ok`/`rejected` đầu-cuối — không chỉ chạy qua mock trong spec test của NestJS.
5. **Triển khai theo từng đợt nhỏ**: sau khi đã kiểm chứng, chạy với các đợt nhỏ (100–200) trên bộ corpus thật gồm 3.338 tài liệu trước khi chạy đợt lớn hơn, rà lại log JSONL giữa các đợt.
