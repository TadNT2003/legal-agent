# Stage D — Dangling reference healing (ghi nhận sự tồn tại, chưa thiết kế chi tiết)

**Trạng thái: chỉ ghi nhận, chưa lên kế hoạch chi tiết.** Xem `docs/plan/reference-extraction-plan.vi.md` §3 (mục "Dangling reference" + mục `ON DELETE`) và §6b (endpoint rebuild `document_node`, nay tự gọi Stage C ngay sau rebuild) cho bối cảnh liên quan. Xem thêm `docs/proposal/Luồng trích xuất liên kết văn bản.jpg`, ô "Luồng heal refs (Stage D)".

## Là gì

Bản revamp của module chữa tham chiếu treo hiện có (`server/src/sync/`'s `PATCH /sync/refs/document|all|batch`, `GET /sync/refs/dangling`). **Phải thiết kế cho 2 loại dangling khác nhau, không phải 1** (phát hiện khi rà soát `reference-extraction-plan.vi.md`, xem §3 của plan đó):

1. **Dangling cấp document** (loại đã biết từ đầu) — `target_document_id IS NULL`, phát sinh khi văn bản đích chưa được cào tại thời điểm Stage C trích xuất tham chiếu (vấn đề trình tự cào, không phải lỗi trích xuất). Heal bằng `target_citation` (luôn được Stage C điền sẵn, kể cả khi dangling — không cần suy ra lại từ `raw_citation_text`) + `findDocumentIdByCitation`, hoặc `findDocumentIdByTitle` cho tham chiếu chỉ có tên.
2. **Dangling cấp node** (loại mới phát hiện) — `target_document_id` VẪN ĐÚNG (văn bản đích có thật, đã resolve), chỉ `target_node_id` bị `NULL` do `ON DELETE SET NULL` khi cây `document_node` của văn bản đích bị dựng lại (re-sync nội dung đổi, hoặc `POST /sync/nodes/rebuild`) — UUID node cũ mất hiệu lực, không phải do trình tự cào. **Cơ chế heal khác hẳn loại 1**: không tra `target_citation` (document đã đúng, không cần) — phải quay lại **văn bản NGUỒN** của dòng reference đó, cho Stage C chạy lại đúng phần trích xuất (Điều tương ứng) để tự resolve lại `target_node_id` khớp cây mới của văn bản đích. Không thể dùng chung query "quét `target_document_id IS NULL`" của loại 1 — phải quét riêng theo `target_node_id IS NULL AND target_document_id IS NOT NULL`.

## Vị trí kiến trúc

- **Không phải một service tách rời** như `document-processor` (Stage B, Python/FastAPI, container riêng) — Stage D là **một module riêng trong `server`** (NestJS), đứng ngang hàng `crawl/`, `persistence/`, `sync/`, `job-queue/`, `opensearch/`.
- **Có endpoint riêng, tách khỏi `sync/` hiện có** — dù luồng xử lý đầy đủ sau này sẽ bao gồm cả `sync/` (nơi các endpoint heal cũ vẫn còn cho tới khi Stage D thay thế) — để phục vụ được cả việc đánh giá (evaluation) độc lập lẫn sửa lỗi hệ thống về sau, không phụ thuộc vào việc `sync/` có đang chạy đúng hay không.

## Còn để ngỏ

Thiết kế chi tiết (module code, luồng xử lý, hình dạng endpoint cụ thể, cách tích hợp với `findDocumentIdByTitle`/`target_citation`, và cơ chế riêng cho loại dangling cấp node ở trên — bao gồm việc tìm lại đúng "văn bản nguồn" của 1 dòng dangling cấp node để yêu cầu Stage C chạy lại) chưa được lên — sẽ bổ sung khi có thiết kế đầy đủ.
