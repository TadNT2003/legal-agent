# Parser `document_node`: tài liệu tham khảo các edge case

**Trạng thái: tài liệu tham khảo sống, không phải nhật ký sự cố.** File này liệt kê các dạng văn bản thực tế mà `document-node.parser.ts` phải xử lý, sắp xếp theo *loại edge case* thay vì theo thời gian phát hiện. Để xem lịch sử phát hiện theo thời gian (khi nào tìm ra, ảnh hưởng bao nhiêu văn bản, số liệu backfill qua từng đợt), xem [`law-index-flagged-documents.md`](law-index-flagged-documents.md) — hầu hết các mục bên dưới đều dẫn chiếu tới mục `§` tương ứng trong file đó. Riêng mục 13–15 được phát hiện qua quá trình đánh giá pipeline VLM/Stage-B (`sandbox/extract-tool-resilience/`), không phải qua một đợt backfill law-index, nên chưa có số thứ tự trong file đó.

**Chú giải trạng thái:**

| Ký hiệu | Ý nghĩa |
| --- | --- |
| ✅ Đã xử lý | Parser đã có logic riêng cho trường hợp này. |
| ⚠️ Khoảng trống đã biết | Đã xác nhận có thật trên ít nhất 1 văn bản thực tế; chưa được xử lý — nội dung bị mất hoặc sai cấu trúc một cách âm thầm, không có exception nào được ném ra. |

**Lớp chặn cuối cùng cho mọi trường hợp:** `dedupeOrdinal` (`document-node.parser.ts`, dòng ~302) thêm hậu tố cho bất kỳ node cùng cấp nào có `ordinal` trùng với 1 node đã mở ở cấp đó — đảm bảo `(document_id, path, node_type)` không trùng nhau trên toàn corpus bất kể nguyên nhân. Cơ chế này không bao giờ sửa được *hình dạng* cây, cũng không gỡ được nội dung đã bị gộp lầm vào sai node — nó chỉ đảm bảo 2 thứ khác nhau không đụng cùng 1 path trong database. Mỗi trường hợp bên dưới đều đã có cách sửa thật ở mức cấu trúc, hoặc rơi xuống lớp chặn này như tuyến phòng thủ cuối cùng.

---

## Tổng quan

| # | Edge case | Trạng thái | Ví dụ |
| --- | --- | --- | --- |
| [1](#1-dấu-câu-sau-điều-không-đồng-nhất) | Dấu câu sau "Điều" không đồng nhất (không dấu, dấu hai chấm, hoặc dấu chấm) | ✅ Đã xử lý | `04/1998/QH10` |
| [2](#2-một-số-văn-bản-trước-1990-dùng-dấu-gạch-ngang-thay-vì-dấu-chấm-làm-dấu-phân-cách-khoản) | Một số văn bản trước 1990 dùng dấu gạch ngang thay vì dấu chấm làm dấu phân cách Khoản | ✅ Đã xử lý | `73-CP` |
| [3](#3-dữ-liệu-bảng-bị-làm-phẳng-đọc-nhầm-thành-khoản) | Dữ liệu bảng bị làm phẳng, đọc nhầm thành Khoản | ✅ Đã xử lý | `17/2006/NQ-CP`, `20/2006/NQ-CP` |
| [4](#4-từ-vựng-tiêu-đề-bảng-kích-hoạt-chế-độ-ẩn-toàn-bộ) | Từ vựng tiêu đề bảng kích hoạt chế độ ẩn toàn bộ | ✅ Đã xử lý | `20/2006/NQ-CP` |
| [5](#5-phụ-lục-không-tự-xưng-là-phụ-lục) | Phụ lục không tự xưng là "Phụ lục" | ✅ Đã xử lý | `46/2026/TT-BXD` |
| [6](#6-khối-chữ-ký-không-có-tiền-tố-tmktthay-mặt) | Khối chữ ký không có tiền tố `TM./KT./THAY MẶT` | ✅ Đã xử lý | `128/2020/QH14` |
| [7](#7-nhóm-đề-mục-ngoài-chưa-được-mô-hình-hóa-abc-hoặc-iiiiii) | Nhóm đề mục ngoài chưa được mô hình hóa (A./B./C. hoặc I./II./III.) | ⚠️ Khoảng trống đã biết | `174-CP`, `487-NQ/QHK4`, `55-CP` |
| [8](#8-văn-bản-trích-dẫn-trong-ngoặc-kép-mang-theo-số-thứ-tự-của-văn-bản-gốc) | Văn bản trích dẫn trong ngoặc kép mang theo số thứ tự của văn bản gốc | ✅ Đã xử lý | (toàn corpus, §7/§12c) |
| [9](#9-chú-thích-sửa-đổi-làm-trùng-lặp-hoặc-đảo-thứ-tự-nội-dung) | Chú thích sửa đổi làm trùng lặp hoặc đảo thứ tự nội dung | ✅ Đã xử lý | `47/2024/QH15`, `133/2016/NĐ-CP` |
| [10](#10-cặp-thứ-tự-dđ-bị-lỗi-do-chính-quá-trình-số-hóa-của-vbplvn) | Cặp thứ tự d)/đ) bị lỗi do chính quá trình số hóa của vbpl.vn | ✅ Đã xử lý | `113/2025/NĐ-CP` |
| [11](#11-biến-thể-unicode-nfdnfc-cho-cùng-1-đoạn-text-có-dấu) | Biến thể Unicode NFD/NFC cho cùng 1 đoạn text có dấu | ✅ Đã xử lý | 171 văn bản trên toàn corpus |
| [12](#12-header-phụ-lục-bị-lặp-lại) | Header Phụ lục bị lặp lại | ✅ Đã xử lý | (đợt audit Phase 0) |
| [13](#13-câu-trích-dẫn-chéo-xuống-dòng-đúng-ngay-tại-điều-n) | Câu trích dẫn chéo xuống dòng đúng ngay tại "Điều N" | ✅ Đã xử lý | `107/2016/QH13` |
| [14](#14-văn-bản-có-nội-dung-chính-không-có-điều-bao-ngoài) | Văn bản có nội dung chính không có Điều bao ngoài | ⚠️ Khoảng trống đã biết | `263/2025/QH15` |
| [15](#15-từ-vựng-nhận-diện-tiêu-đề-phụ-lục-chưa-bao-phủ-biểu-thuế) | Từ vựng nhận diện tiêu đề Phụ lục chưa bao phủ "Biểu thuế" | ✅ Đã xử lý | `107/2016/QH13` |

---

## 1. Dấu câu sau "Điều" không đồng nhất

| | |
| --- | --- |
| **Trạng thái** | ✅ Đã xử lý |
| **Pattern** | `DIEU_KHOAN_PATTERN`, `document-node.parser.ts:108` |
| **Ví dụ** | `04/1998/QH10` — 0 node → 37 node sau khi sửa |
| **Lịch sử** | [`law-index-flagged-documents.md` §2](law-index-flagged-documents.md#2-điều-header-without-a-period--zero-nodes) |

Các luật sửa đổi, bổ sung cũ (kiểm tra thực tế trong khoảng 1997–2014) viết "Điều 1" trần, "Điều 1: <tiêu đề>", hoặc "Điều 1 <tiêu đề>" — không đảm bảo có dấu câu sau số. Dấu phân cách được để tùy chọn (`[.:]?`), không bắt buộc. Đánh đổi được chấp nhận có chủ đích: điều này khiến 1 câu trích dẫn chéo nằm ở *đầu dòng* ("Điều 5 của Luật này quy định...") dễ bị đọc nhầm hơn một chút — xem mục 13 bên dưới, nơi cái giá của đánh đổi này đã xảy ra thật.

---

## 2. Một số văn bản trước 1990 dùng dấu gạch ngang thay vì dấu chấm làm dấu phân cách Khoản

| | |
| --- | --- |
| **Trạng thái** | ✅ Đã xử lý |
| **Pattern** | `KHOAN_PATTERN`, `document-node.parser.ts:119` |
| **Ví dụ** | `73-CP` — "2- Những người nước ngoài...", "3- Những đối tượng..." |
| **Lịch sử** | [`law-index-flagged-documents.md` §19](law-index-flagged-documents.md#19-some-older-documents-use-a-hyphen-instead-of-a-period-as-the-khoản-separator) |

Cả 2 dạng dấu chấm và dấu gạch ngang đều được chấp nhận, nhưng dạng gạch ngang yêu cầu có ít nhất 1 khoảng trắng theo sau — nếu không, một khoảng số liền trong câu ("3-4 người") sẽ bị đọc nhầm thành Khoản 3 giả. Trước khi sửa, dạng này không được nhận diện nên toàn bộ tiêu đề Khoản không khớp, nội dung của nó (kể cả danh sách Điểm riêng) bị gộp lầm vào Khoản trước đó vẫn đang mở.

---

## 3. Dữ liệu bảng bị làm phẳng, đọc nhầm thành Khoản

| | |
| --- | --- |
| **Trạng thái** | ✅ Đã xử lý |
| **Hàm** | `looksLikeTableFragment`, `document-node.parser.ts` |
| **Ví dụ** | `17/2006/NQ-CP`; `20/2006/NQ-CP` — "1.1.1[tab]Đất trồng cây hàng năm[tab]58.745,60[tab]..." |
| **Lịch sử** | [`law-index-flagged-documents.md` §12b](law-index-flagged-documents.md#12-duplicate-document_node-paths--phase-0-of-the-opensearch-projector-plan-three-distinct-causes) |

Các bảng dữ liệu nhúng (thống kê sử dụng đất, khung thuế, biểu thuế) bị cào phẳng thành text thường, và các ô số của chúng ("3.451" - dấu chấm phân cách hàng nghìn kiểu Việt Nam) hoặc mã phân loại thập phân ("1.2.2") khớp với dạng "<số>." của `KHOAN_PATTERN`. Nhận diện qua 2 dấu hiệu: có kí tự tab trong dòng (văn bản pháp luật tiếng Việt cào từ nguồn này không bao giờ phân cách bằng tab), hoặc phần còn lại sau khi khớp `KHOAN_PATTERN` chỉ toàn chữ số/dấu chấm phẩy. Có 1 trong 2 dấu hiệu này thì dòng đó bị ẩn thành text thường trên node đang mở, thay vì mở ra 1 Khoản giả.

Đã điều chỉnh cho text PDF của congbao ([§38/§39](law-index-flagged-documents.md#38-a-wrapped-amount-at-a-line-start-100000000-đồng--read-as-khoản-100)): dòng bắt đầu bằng nhóm hàng nghìn ("100.000.000 đồng đối với …") bị ẩn kể cả khi sau số còn có chữ; còn dòng có tab vẫn mở Khoản nếu `isTabbedKhoanProse` thấy ký hiệu "N. " đúng số thứ tự kế tiếp và các tab trông giống tab căn đều chữ, không phải cột bảng.

Xác nhận thực tế trên `20/2006/NQ-CP`, Điều 1 và Điều 2: 1 bảng phân loại đất lồng tới 4 cấp ("2.2.4.10") bị ẩn hoàn toàn, không có node giả nào đụng nhau — nhưng toàn bộ bảng (riêng Điều 1 đã có 4 bảng con khác nhau) sụp thành 1 khối text không phân biệt được, không khôi phục lại được cấu trúc cột/hàng. Cùng văn bản này còn có 1 lỗi cào dữ liệu thật, độc lập với parser: dòng 693 ghi "hứ tự" thay vì "Thứ tự" (mất chữ "T" đầu), xác nhận việc làm phẳng bảng của vbpl.vn không nhất quán ngay trong cùng 1 văn bản — 1 bảng cào ra dạng mỗi dòng 1 hàng phân cách bằng tab, bảng kế tiếp lại ra dạng mỗi dòng 1 ô, không có tab nào cả.

---

## 4. Từ vựng tiêu đề bảng kích hoạt chế độ ẩn toàn bộ

| | |
| --- | --- |
| **Trạng thái** | ✅ Đã xử lý (chỉ ẩn đi, không dựng lại cấu trúc) |
| **Hàm** | `isTableHeader`, `TABLE_HEADER_PATTERN`/`TABLE_HEADER_ABBREV_PATTERN`, `document-node.parser.ts:210-220` |
| **Ví dụ** | `20/2006/NQ-CP` |
| **Lịch sử** | [`law-index-flagged-documents.md` §12b](law-index-flagged-documents.md#12-duplicate-document_node-paths--phase-0-of-the-opensearch-projector-plan-three-distinct-causes) |

Một dòng tiêu đề bảng đứng riêng ("Thứ tự", "Đơn vị tính", "Số thứ tự", "Loại đất", "Bậc", hoặc "STT"/"TT" phân biệt hoa thường) bật cờ `inTable`; mọi dòng sau đó — bất kể hình dạng — bị gộp thành text thường vào node đang mở, cho tới khi gặp 1 tiêu đề cấp container (Chương/Điều/Mục) làm reset cờ này. Từ vựng được thu thập từ các văn bản thực tế bị ảnh hưởng, không đầy đủ — 1 bảng không dùng từ nào trong số này sẽ rơi xuống lớp chặn `dedupeOrdinal` (đảm bảo không trùng path, nhưng không thực sự bị ẩn).

Đây là đánh đổi toàn phần, không phải một phần: trên `20/2006/NQ-CP`, Điều 1 (4.954 kí tự, 4 bảng con khác nhau) và Điều 2 (7.125 kí tự, ~1.900 dòng gốc) đều sụp thành 1 node duy nhất, **không** có node con nào — tiêu đề cột, cấp bậc hàng, và việc Điều 1 có tới 4 bảng riêng biệt đều không khôi phục được từ cấu trúc lưu trữ, chỉ có thể đọc lại từng chữ trong `text_content`.

---

## 5. Phụ lục không tự xưng là "Phụ lục"

| | |
| --- | --- |
| **Trạng thái** | ✅ Đã xử lý |
| **Pattern** | `ANNEX_RESTART_PATTERN`, `document-node.parser.ts:163` |
| **Ví dụ** | `46/2026/TT-BXD` — phụ lục QCVN ~145KB, từ 0% lên 96% được cào |
| **Lịch sử** | [`law-index-flagged-documents.md` §1`](law-index-flagged-documents.md#1-annex-content-dropped-by-footer-strip-logic) |

Một quy chuẩn kỹ thuật QCVN hoặc phụ lục dạng "Biểu số"/"Mẫu số" đính kèm sau khối chữ ký không phải lúc nào cũng ghi "Phụ lục" — có thể lặp lại quốc hiệu, hoặc mở đầu bằng 1 dòng mã kiểu "QCVN 01:2026/BXD" đứng riêng. Cả 2 dạng đều được nhận diện là dấu hiệu mở lại nội dung khi đã ở chế độ ẩn footer. Chỉ khớp khi dòng đó khớp *toàn bộ*, không phải tiền tố — cùng cụm từ xuất hiện giữa câu trong nội dung phụ lục thật (VD: QCVN tự trích dẫn chính nó) sẽ không kích hoạt lại.

---

## 6. Khối chữ ký không có tiền tố `TM./KT./THAY MẶT`

| | |
| --- | --- |
| **Trạng thái** | ✅ Đã xử lý |
| **Pattern** | `SIGNATURE_TITLE_PATTERN`, `document-node.parser.ts:194` |
| **Ví dụ** | `128/2020/QH14` — "CHỦ TỊCH QUỐC HỘI" / "Nguyễn Thị Kim Ngân", không có tiền tố nào |
| **Lịch sử** | `sandbox/extract-tool-resilience/DOCLING_VLM_REPORT.md`, tìm ra qua đợt đánh giá pipeline VLM (không phải qua đợt backfill law-index) |

Dấu hiệu footer chuẩn ("Nơi nhận:" / "TM./KT. <chức danh>" / "THAY MẶT") không kích hoạt với 1 Nghị quyết do người đứng đầu cơ quan ký thẳng, không qua chuỗi ủy quyền — nội dung đi thẳng từ Khoản thực chất cuối cùng sang 1 dòng chức danh viết hoa toàn bộ đứng riêng, rồi tới tên người ký. Bỏ sót trường hợp này khiến chế độ ẩn footer không bao giờ kích hoạt: dòng chữ ký *và mọi bảng phía sau nó* (4 bảng phụ lục, trong trường hợp đã xác nhận) bị gộp âm thầm thành text thường vào Khoản thực chất cuối cùng thay vì được tách riêng. Chỉ có "CHỦ TỊCH QUỐC HỘI" được xác nhận trực tiếp trên nội dung thật; các chức danh tương tự (Chủ tịch nước, Thủ tướng, Bộ trưởng, Tổng thư ký...) là suy diễn hợp lý nhưng chưa được xác nhận độc lập.

---

## 7. Nhóm đề mục ngoài chưa được mô hình hóa (A./B./C. hoặc I./II./III.)

| | |
| --- | --- |
| **Trạng thái** | ⚠️ Khoảng trống đã biết |
| **Pattern đã nhận diện, chưa sửa** | `GROUP_MARKER_PATTERN`, `document-node.parser.ts:241` |
| **Ví dụ** | `174-CP` (nhóm A–G, bỏ qua F); `487-NQ/QHK4` (1974) và `55-CP` (1993, vẫn `con_hieu_luc`) — nhóm ngành nghề theo số La Mã, mỗi nhóm tự khởi động lại danh sách "1./2./3." riêng |
| **Lịch sử** | [`law-index-flagged-documents.md` §17`](law-index-flagged-documents.md#17-a-root-level-điềuchương-whose-ordinal-duplicates-an-existing-sibling-is-a-duplicatedre-attached-block-not-a-genuine-collision--partial-fix-for-the-nested-list-restart-bucket) |

Một số nghị định/quyết định hành chính, thuế cũ nhóm nội dung đánh số kiểu Khoản dưới 1 tiêu đề nhóm mà parser hoàn toàn không có khái niệm — 1 chữ cái viết hoa đơn, hoặc số La Mã, dấu phân cách có thể là dấu chấm hoặc (xác nhận trên biểu thuế đính kèm của `487-NQ/QHK4`) dấu gạch ngang. Danh sách đánh số của nhóm *đầu tiên* được parse như cấu trúc thật; mọi nhóm sau đó đụng số với nhóm đầu và rơi xuống lớp chặn `dedupeOrdinal` — không trùng path trong database, nhưng bản thân việc phân nhóm thì hoàn toàn không thấy được trong cây.

---

## 8. Văn bản trích dẫn trong ngoặc kép mang theo số thứ tự của văn bản gốc

| | |
| --- | --- |
| **Trạng thái** | ✅ Đã xử lý (chỉ ẩn đi, không dựng lại cây lồng nhau — quyết định phạm vi có chủ đích) |
| **Pattern** | `CITING_VERB_PATTERN`/`isCitingColon`, `document-node.parser.ts:243-258` |
| **Lịch sử** | [`law-index-flagged-documents.md` §7`](law-index-flagged-documents.md#7-quoted-multi-khoản-replacement-text-mis-nested) / [§12c](law-index-flagged-documents.md#12-duplicate-document_node-paths--phase-0-of-the-opensearch-projector-plan-three-distinct-causes) |

Một câu dẫn ("sửa đổi, bổ sung ... như sau:", hoặc mở rộng hơn — bất kỳ động từ dẫn nào trước dấu 2 chấm, kể cả không có "như sau") theo sau bởi 1 khối trích dẫn ở *dòng kế tiếp* mang theo số thứ tự Điều/Khoản của **văn bản được trích dẫn**, độc lập với và đụng độ với cấu trúc của chính văn bản đang đọc. Cả dấu ngoặc kép thẳng (`"`) và cong (`" "`) đều được theo dõi qua `updateQuoteDepth` (`document-node.parser.ts:285`). Điều kiện động từ dẫn chỉ là lớp an toàn rẻ tiền, không phải điều kiện chính — điều kiện thật là có dấu ngoặc kép thật sự ở dòng kế tiếp; khớp nhầm ở bước này không tốn gì vì vẫn rơi về parse bình thường. Quyết định phạm vi có chủ đích: chỉ ẩn thành text thường trên node của văn bản đang trích dẫn, không dựng lại thành cây con lồng nhau riêng — việc dựng lại đầy đủ đã được loại khỏi phạm vi một cách rõ ràng.

---

## 9. Chú thích sửa đổi làm trùng lặp hoặc đảo thứ tự nội dung

| | |
| --- | --- |
| **Trạng thái** | ✅ Đã xử lý |
| **Tập hợp** | `AMENDMENT_ANNOTATION_LINES`, `document-node.parser.ts:280` |
| **Ví dụ** | `47/2024/QH15` (nội dung sửa đổi đặt sai vị trí); `133/2016/NĐ-CP` (Điểm a bị bãi bỏ) |
| **Lịch sử** | [`law-index-flagged-documents.md` §15`](law-index-flagged-documents.md#15-vbplvns-điều-khoản-được-sửa-đổi-bổ-sung-amendment-annotation-rendering-duplicates-and-reorders-khoản-content--a-5th-distinct-cause-of-the-12-symptom-found-via-the-opensearch-projector) |

Chú thích riêng của vbpl.vn ("Điều khoản được sửa đổi, bổ sung" / "Điều khoản được bãi bỏ") đôi khi đứng trước nội dung mà vị trí thật thuộc về 1 Điều *trước đó*, nhưng lại bị dàn phẳng vào ngay sau nội dung thật của 1 Điều *sau đó* — 1 lỗi thứ tự có sẵn trong nguồn, không phải do quá trình cào của dự án này tạo ra. Cách sửa có chủ đích thu hẹp phạm vi: chỉ ẩn 1 Khoản nếu nó thực sự sẽ đụng độ với 1 sibling đã có, và chỉ khi ngay trước đó là đúng dòng chú thích này. Một Khoản có chú thích nhưng đặt đúng vị trí — đa số áp đảo các trường hợp — không bị ảnh hưởng.

---

## 10. Cặp thứ tự d)/đ) bị lỗi do chính quá trình số hóa của vbpl.vn

| | |
| --- | --- |
| **Trạng thái** | ✅ Đã xử lý |
| **Ví dụ** | `113/2025/NĐ-CP` — 5 lần xuất hiện riêng biệt trong cùng 1 văn bản |
| **Lịch sử** | [`law-index-flagged-documents.md` §18`](law-index-flagged-documents.md#18-vbplvns-digitized-text-sometimes-garbles-the-dđ-ordinal-pair-specifically) |

Chính văn bản đã số hóa của vbpl.vn làm lỗi riêng cặp thứ tự này — xuất hiện 2 lần "d)" ở nơi lẽ ra phải có "đ)", hoặc ngược lại. Xác nhận trên 23+ văn bản.

---

## 11. Biến thể Unicode NFD/NFC cho cùng 1 đoạn text có dấu

| | |
| --- | --- |
| **Trạng thái** | ✅ Đã xử lý |
| **Ví dụ** | 171/3.338 văn bản trên toàn corpus (5,1%) |
| **Lịch sử** | [`law-index-flagged-documents.md` §16`](law-index-flagged-documents.md#16-some-documents-scraped-text-is-unicode-nfd-instead-of-nfc-silently-breaking-every-diacritic-pattern-match) |

Một số văn bản có text đã cào ở dạng Unicode NFD (tổ hợp - chữ cái gốc + dấu riêng) thay vì NFC (đã ghép sẵn) — nhìn giống hệt nhau, nhưng mọi pattern nhạy với dấu trong parser đều âm thầm không khớp trên input dạng NFD vì chuỗi byte khác nhau. Xác nhận qua `normalize(fullText, NFC) <> fullText`; chỉ 38/171 có triệu chứng *nhìn thấy được* (1 va chạm), số còn lại không có dấu hiệu gì cho tới khi được chuẩn hóa.

---

## 12. Header Phụ lục bị lặp lại

| | |
| --- | --- |
| **Trạng thái** | ✅ Đã xử lý |
| **Lịch sử** | [`law-index-flagged-documents.md` §12`](law-index-flagged-documents.md#12-duplicate-document_node-paths--phase-0-of-the-opensearch-projector-plan-three-distinct-causes) (nguyên nhân "a" của đợt audit Phase 0) |

Header Phụ lục xuất hiện 2 lần trong text đã cào tạo ra 2 node sibling đụng nhau. Đây là 1 trong 3 nguyên nhân gốc tìm được trong đợt audit Phase 0 về path trùng lặp (636 văn bản trong phạm vi ban đầu); đã sửa cùng lúc với nguyên nhân b (mục 3 ở trên) và c (mục 8).

---

## 13. Câu trích dẫn chéo xuống dòng đúng ngay tại "Điều N"

| | |
| --- | --- |
| **Trạng thái** | ✅ Đã xử lý — sửa tại nguồn (prompt), không sửa trong parser |
| **Ví dụ** | `107/2016/QH13` (Luật Thuế xuất khẩu, thuế nhập khẩu) |
| **Tìm thấy** | 2026-08-17, khi đối chiếu output của pipeline VLM/Stage-B (`sandbox/extract-tool-resilience/outputs/VLM/`) với file PDF gốc |

Một câu hoàn toàn bình thường — "...theo quy định tại khoản 1 Điều 5 và khoản 1\nĐiều 6 của Luật này." — tình cờ xuống dòng đúng vào chỗ khiến "Điều 6" rơi xuống đầu 1 dòng vật lý riêng. `DIEU_KHOAN_PATTERN` chỉ neo vào đầu dòng (`^Điều\s+(\d+)`), không phân biệt được với đầu câu, nên đọc nhầm đây là 1 tiêu đề "Điều 6" thứ hai, trùng lặp. Rủi ro này đã được dự đoán và chấp nhận có chủ đích trong comment code của mục 1 ở trên ("1 câu trích dẫn chéo nằm ở đầu dòng... dễ bị đọc nhầm hơn một chút... Chấp nhận tạm thời") — đây chính là cái giá của đánh đổi đó xảy ra thật trên 1 văn bản có trong corpus.

**Hậu quả, đã xác nhận với văn bản gốc:** lỗi đọc nhầm này lan rộng. Mọi thứ từ điểm đó trở đi — Điều 7 thật ("Thuế đối với hàng hóa nhập khẩu áp dụng hạn ngạch thuế quan"), Điều 8, Điều 9 ("Thời hạn nộp thuế"), Điều 10 ("Nguyên tắc ban hành biểu thuế, thuế suất"), Điều 11 ("Thẩm quyền ban hành biểu thuế, thuế suất"), và cả phụ lục biểu thuế 211 dòng theo mã HS thật — đều bị gộp chung vào 1 node cuối cùng được gắn loại `phu_luc`, `heading: null`, dài 61.452 kí tự. Nội dung số trong bảng thuế, một khi đã nằm trong khối này, vẫn đúng từng chữ (đã kiểm tra chéo các dòng 203–211 với bản scan gốc, kể cả các ô `rowspan`) — lỗi này làm sai *cấu trúc* cây, không làm sai *nội dung* bảng. Nhưng 5 Điều luật thuế thật, có giá trị pháp lý, bị gắn nhầm thành phụ lục thay vì điều khoản quy phạm — có thể làm lệch mọi bước chunking/truy hồi sau này vốn coi `phu_luc` khác với `dieu`/`khoan`.

**Cách sửa, áp dụng ở prompt VLM, không sửa trong parser:** nguyên nhân gốc là bước transcribe tái tạo lại đúng chỗ xuống dòng của *trang in* như thể đó là 1 dòng thật. `PROMPT` trong `scripts/run_vlm_scale_test.py` được đổi từ "giữ nguyên dòng xuống tự nhiên của trang... đúng chỗ nó xuống trên trang" sang chỉ dẫn rõ ràng: gộp lại mọi chỗ xuống dòng do wrap trong 1 câu/đoạn logic thành 1 dòng output duy nhất, chỉ thực sự xuống dòng khi gặp ranh giới Điều/Khoản/Điểm hoặc đoạn văn thật - nêu đích danh hình dạng "Điều 6 của Luật này" này làm ví dụ về thứ không được để thành 1 dòng riêng. Có chủ đích không vá trong parser: `DIEU_KHOAN_PATTERN` vẫn không phân biệt được đầu dòng với đầu câu, nên bất kỳ nguồn nào khác tái tạo lại wrap của layout in ấn (1 prompt VLM khác, 1 công cụ OCR khác) vẫn sẽ dính lỗi này. Rủi ro phía parser được ghi lại, không phải đã loại bỏ.

**Đã xác nhận lại ngày 2026-08-17** bằng cách transcribe lại `107/2016/QH13` với prompt đã sửa, rồi chạy lại `parseDocumentBody()` thật: khôi phục đủ 22 Điều (trước đó chỉ 6), trải qua đủ 5 Chương, với Khoản/Điểm lồng nhau đúng xuyên suốt. Việc sửa lỗi này lại làm lộ ra mục 15 bên dưới - xem mục đó.

---

## 14. Văn bản có nội dung chính không có Điều bao ngoài

| | |
| --- | --- |
| **Trạng thái** | ⚠️ Khoảng trống đã biết |
| **Ví dụ** | `263/2025/QH15` — "Về tiếp tục thực hiện các nghị quyết của Quốc hội khóa XIV và khóa XV về giám sát chuyên đề và chất vấn" |
| **Tìm thấy** | `sandbox/extract-tool-resilience/DOCLING_VLM_REPORT.md`; xác nhận độc lập lại với bản transcript trong cuộc trò chuyện này |

Toàn bộ nội dung chính của Nghị quyết này nằm dưới dạng các mục đánh số trần ngay dưới "QUYẾT NGHỊ:" — "1. Quốc hội ghi nhận, đánh giá cao nỗ lực của Chính phủ...", sau đó chia nhỏ thành "2.1. Lĩnh vực tài chính", "2.2. Lĩnh vực ngân hàng"... — không có Điều bao ngoài ở bất kỳ đâu trong văn bản. `KHOAN_PATTERN` chỉ được kiểm tra khi parser đang ở trong 1 container Điều/Khoản/Điểm đã mở (`document-node.parser.ts`, vòng lặp chính, kiểm tra `stackTopLevel` quanh dòng 904); vì văn bản này không bao giờ mở container nào, mọi dòng trong số đó rơi vào trường hợp cuối cùng "không có container nào đang mở, không có chỗ để gắn vào" và bị rơi rụng âm thầm.

**Phạm vi chính xác đã xác nhận:** dòng 25–319 của transcript (295 dòng) — toàn bộ phần nội dung thực chất của nghị quyết — không bao giờ vào được cây. "PHỤ LỤC" bắt đầu ở dòng 320 và parse đúng (việc nhận diện Phụ lục không cần container đang mở như việc nhận diện Khoản), đó là lý do cây kết quả không rỗng hoàn toàn — nó chỉ chứa đúng 1 node `phu_luc` và không gì khác. Không có exception nào được ném ra; dấu hiệu duy nhất là 1 cây có 0 node Điều cho 1 loại văn bản lẽ ra phải có.

**Chưa được sửa.** Chưa biết dạng này phổ biến tới đâu trên toàn corpus — mới gặp 1 lần trong mẫu 50 văn bản, chưa khảo sát hệ thống. Cần quyết định: mở rộng parser để có phương án dự phòng cho nội dung dạng số trần dưới "QUYẾT NGHỊ:", hay tối thiểu đánh dấu các văn bản có dạng này để rà soát thủ công thay vì để bị đánh index thiếu một cách âm thầm.

---

## 15. Từ vựng nhận diện tiêu đề Phụ lục chưa bao phủ "Biểu thuế"

| | |
| --- | --- |
| **Trạng thái** | ✅ Đã xử lý |
| **Pattern** | `ANNEX_RESTART_PATTERN`, `document-node.parser.ts:163` |
| **Ví dụ** | `107/2016/QH13` — "BIỂU THUẾ XUẤT KHẨU" |
| **Tìm thấy** | 2026-08-17, ngay sau khi sửa mục 13 ở trên — bị mục 13 che khuất cho tới lúc đó |

Một dạng tiêu đề phụ lục thứ 2, khác với mục 5: phụ lục biểu thuế của Luật này có tiêu đề "BIỂU THUẾ XUẤT KHẨU" / "BIỂU THUẾ NHẬP KHẨU ƯU ĐÃI" — không khớp với "Phụ lục" theo nghĩa đen, cũng không khớp bất kỳ từ vựng nào có sẵn của `ANNEX_RESTART_PATTERN` ("Biểu số"/"Biểu mẫu"/"Mẫu số"/"QCVN"/"TCVN"). Trước khi mục 13 được sửa, điều này chưa từng gây vấn đề — bảng thuế đã bị (đọc sai và) gộp vào trước đó do lỗi xuống dòng, nên parser chưa bao giờ thực sự chạy tới khối chữ ký thật hay tiêu đề phụ lục thật. Khi mục 13 được sửa và văn bản chảy đúng tới cuối thật, khối chữ ký thật ("CHỦ TỊCH QUỐC HỘI", không tiền tố - cùng dạng với mục 6) kích hoạt đúng chế độ ẩn footer lần đầu tiên, nhưng "BIỂU THUẾ XUẤT KHẨU" lại không khớp gì để mở lại - nên toàn bộ bảng thuế ~61.000 kí tự bị rơi rụng âm thầm. Đây là 1 hồi quy thật so với kết quả cũ (dù cũ bị lỗi nhưng ít nhất còn giữ nội dung), phát hiện được ngay nhờ chạy lại script so sánh cây thay vì mặc định cho rằng sửa mục 13 chắc chắn là cải thiện.

**Cách sửa:** thêm `Biểu\s+thuế\s*.{0,40}` làm 1 lựa chọn mới trong `ANNEX_RESTART_PATTERN`. Có chủ đích *không* dùng lại dạng hậu tố mã chữ-số như các lựa chọn QCVN/TCVN/Biểu số (`[\dA-ZĐ][\dA-ZĐ.:/-]*`) — các tiêu đề biểu thuế này là cụm từ tiếng Việt đầy đủ ("... ƯU ĐÃI ĐẶC BIỆT"), không phải mã, nên dùng lại dạng "phần đuôi bất kỳ, giới hạn độ dài" đã có sẵn ở `TABLE_HEADER_PATTERN` trong cùng file thì hợp lý hơn.

**Đã xác nhận lại ngày 2026-08-17:** parse lại đúng bản transcript đã sửa, thu được 1 node `phu_luc` duy nhất (40.285 kí tự) trải hết toàn bộ biểu thuế cho tới đúng dòng cuối cùng thật của văn bản, tách bạch rõ ràng khỏi Điều 7–Điều 22 nay đã được khôi phục đúng. Toàn bộ 53 test hiện có của parser vẫn pass (`npm test -- document-node.parser`).
