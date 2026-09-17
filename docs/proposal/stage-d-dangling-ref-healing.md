# Stage D — Dangling reference healing (ghi nhận sự tồn tại, chưa thiết kế chi tiết)

**Trạng thái: chỉ ghi nhận, chưa lên kế hoạch chi tiết.** Xem `docs/plan/reference-extraction-plan.vi.md` §6b (endpoint rebuild `document_node`) và mục "Đề xuất sửa" trong lịch sử trao đổi về healing cho bối cảnh liên quan. Xem thêm `docs/proposal/Luồng trích xuất liên kết văn bản.jpg`, ô "Luồng heal refs (Stage D)".

## Là gì

Bản revamp của module chữa tham chiếu treo hiện có (`server/src/sync/`'s `PATCH /sync/refs/document|all|batch`, `GET /sync/refs/dangling`) — xử lý các `document_reference` có `target_document_id IS NULL`, phát sinh khi văn bản đích chưa được cào tại thời điểm Stage C trích xuất tham chiếu (vấn đề trình tự cào, không phải lỗi trích xuất).

## Vị trí kiến trúc

- **Không phải một service tách rời** như `document-processor` (Stage B, Python/FastAPI, container riêng) — Stage D là **một module riêng trong `server`** (NestJS), đứng ngang hàng `crawl/`, `persistence/`, `sync/`, `job-queue/`, `opensearch/`.
- **Có endpoint riêng, tách khỏi `sync/` hiện có** — dù luồng xử lý đầy đủ sau này sẽ bao gồm cả `sync/` (nơi các endpoint heal cũ vẫn còn cho tới khi Stage D thay thế) — để phục vụ được cả việc đánh giá (evaluation) độc lập lẫn sửa lỗi hệ thống về sau, không phụ thuộc vào việc `sync/` có đang chạy đúng hay không.

## Còn để ngỏ

Thiết kế chi tiết (module code, luồng xử lý, hình dạng endpoint cụ thể, cách tích hợp với `findDocumentIdByTitle`/`target_citation`) chưa được lên — sẽ bổ sung khi có thiết kế đầy đủ.
