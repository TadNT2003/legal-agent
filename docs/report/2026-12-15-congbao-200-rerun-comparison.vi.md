# Báo cáo: chạy lại 200 citation khi congbao.chinhphu.vn đã hoạt động — so sánh với lượt reload 12/12

**Thời điểm báo cáo: 2026-12-15, 03:30 UTC. Lượt chạy: 2026-12-14, 01:40–08:42 UTC; xử lý tiếp §34 lúc 09:25–09:39 UTC.**

> **Bản tiếng Anh:** [2026-12-15-congbao-200-rerun-comparison.md](2026-12-15-congbao-200-rerun-comparison.md). Bản tiếng Anh là bản chuẩn — nếu hai bản lệch nhau, theo bản tiếng Anh.

[Lượt reload 12/12](2026-12-12-stage-abcd-reload-evaluation.vi.md) chạy bộ 200 citation ([`stage-abc-eval-candidates-200.json`](../monitoring/stage-abc-eval-candidates-200.json)) qua Stage A→B→C→D1 từ một DB rỗng. Lượt đó phát hiện congbao.chinhphu.vn, nguồn thứ hai của cascade, không resolve được citation nào. Vì vậy mọi văn bản đều đi qua vanban.chinhphu.vn và OCR ở Stage B. congbao được sửa ngay trong ngày ([flagged-documents §30](../monitoring/law-index-flagged-documents.md)) và đã được đo trên 50 citation ([báo cáo đo congbao](2026-12-12-congbao-source-measurement.vi.md)).

Báo cáo này chạy lại **đủ 200 citation** theo đúng cách cũ: cùng test stack, DB rỗng, cùng model Stage C. Chênh lệch so với 12/12 vì vậy chính là phần đóng góp của nhánh congbao, cộng với các bản sửa từ đó đến nay. Nội dung gồm: cách chạy, kết quả từng citation so với 12/12, chất lượng cây node, Stage C và D1, tốc độ, và 4 lỗi lượt chạy làm lộ ra (1 lỗi còn mở).

---

## 1. Tóm tắt

| Hạng mục | Reload 12/12 | Lượt này (cuối cùng) | Kết luận |
| --- | --- | --- | --- |
| Tìm thấy | 181/200 | **193/200** | ✅ +12; 7 không tìm thấy ở đâu (trước là 19) |
| `full` (có cây node) | 87 | **175** | ✅ gấp đôi; không citation nào từ `full` bị kém đi |
| `metadata_only` | 94 (62 dấu che, 32 `.doc`/`.rtf`) | **18** (4 dấu che, 14 `.doc`/`.rtf`) | ✅ cả 14 `.doc`/`.rtf` đều từ năm 2010 trở về trước |
| Nguồn | 181 vanban | **172 congbao** (159 PDF, 13 DOCX), 21 vanban | ✅ congbao giờ là nguồn chính; vbpl.vn vẫn 0 (WAF, 403) |
| Số node / reference | 15.824 / 1.774 | **30.740 / 4.027** | ✅ từ số văn bản `full` gấp đôi |
| Tốc độ | ~2,2 phút/citation | **~1,5 phút/citation** | ✅ ít OCR hơn; mỗi citation vẫn mất ~30 giây chờ timeout vbpl.vn |
| Cây node, cùng văn bản ở cả hai lượt | — | 76/84 trùng số Điều | ⚠️ 4 văn bản tụt mạnh, đều từ congbao: lỗi mới §36 (13 văn bản) |
| Lỗi phát hiện | — | §33 tái diễn, §34 và §35 (đã sửa), §36 (còn mở) | §5, §8 |

---

## 2. Code được kiểm thử

Branch `feat/stage-d-reference-healing`, chưa push. Các thay đổi kể từ lượt reload 12/12:

| Commit | Thay đổi |
| --- | --- |
| `01e5cd7` … `ccd96c5` | Sửa discovery, trích text và chuẩn hoá `congbao-pdf` của congbao (flagged-documents §30–§32; chi tiết ở [báo cáo đo congbao](2026-12-12-congbao-source-measurement.vi.md) §2) |
| `4f160ae` | compose: Stage C đọc `REFERENCE_EXTRACTION_LLM_*` riêng, nếu thiếu thì dùng cấu hình VLM của Stage B |
| `965940c` | Bước chuyển sang Stage B poll trạng thái job song song với việc chờ QueueEvents ([§33](../monitoring/law-index-flagged-documents.md)); deploy sau khi chunk 1 bị treo |
| `aced8ca` | Số thứ tự tiêu đề kết thúc ở ranh giới từ Unicode; congbao bị Gate 3 từ chối thì cascade thử tiếp vanban ([§34](../monitoring/law-index-flagged-documents.md)); áp dụng sau lượt chạy |
| `6a536be` | Tra cứu số hiệu khớp các cách viết tương đương ([§35](../monitoring/law-index-flagged-documents.md)); sau lượt chạy, chỉ đổi cách tra cứu, không đổi dữ liệu đã lưu |

**Model Stage C: `SDS-AI/softdream` cho mọi văn bản**, giống lượt 12/12, nên số reference của hai lượt so sánh được với nhau (khác với lượt đo 50 citation, vốn dùng model local). Server chỉ được chuyển sang model local sau khi lượt chạy kết thúc.

Môi trường: stack `test-legal-agent` (server ở port 3001). Trước khi chạy, DB được làm rỗng (`TRUNCATE document … CASCADE`, backup ở `test-data/db-backups/test-legal-agent-2026-12-14-before-200-congbao.dump`) và checkpoint trang trong Redis của Stage B bị xoá, nên OCR chạy lại từ đầu.

---

## 3. Cách chạy

`POST /crawl/citation/batch` chia 5 chunk, body gửi từ một script Node.

| Chunk | Citation | Thời gian (UTC) | Synced | Skipped | Không tìm thấy | Heal D1 cuối chunk |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 0–19 | 01:40–01:48 (job 12, 6 citation) rồi treo; 03:40–03:58 (job 13, 14 citation) | 19 | 0 | 1 | 0 |
| 2 | 20–69 | 03:58–05:18 | 46 | 1 | 3 | 12 |
| 3 | 70–119 | 05:19–06:45 | 50 | 0 | 0 | 0 |
| 4 | 120–169 | 06:45–08:13 | 49 | 0 | 1 | 7 |
| 5 | 170–199 | 08:13–08:42 | 22 | 6 | 2 | 0 |
| **Tổng** | 200 | ~5 giờ 05 phút xử lý | **186** | **7** | **7** | **19** |

- **Chunk 1 bị treo** sau 6 citation: một job chuyển sang Stage B đã xong lúc 01:47:51, nhưng job crawl không nhận được sự kiện hoàn thành vì kết nối QueueEvents đã chết mà không báo lỗi ([§33](../monitoring/law-index-flagged-documents.md)). Đã deploy bản sửa (`965940c`), xoá job kẹt khỏi Redis và gửi lại 14 citation còn lại. Khoảng 1 giờ 50 phút bị mất, không tính vào thời gian xử lý. Trong chunk 2–5, kết nối này còn mất thêm khoảng 8 lần; cơ chế poll mới bắt được tất cả.
- **7 citation skipped** đều bị Gate 3 từ chối ("cấu trúc lạ: 0 Điều"): 6 QĐ-TTg ở chunk 5 và 105/2023/QH15 ở chunk 2. Đây là nguồn gốc của §34 (§8).
- **Xử lý tiếp §34 (sau lượt chạy):** deploy bản sửa parser; rebuild 38 văn bản congbao đã lưu có cây node thay đổi (`POST /sync/nodes/rebuild`, 38/38 synced, trích lại 1.247 reference); sync lại 7 citation bị skip (job 18, 7/7 synced). Toàn bộ dùng cùng model Stage C.

**Trừ khi ghi chú khác, các số liệu dưới đây là trạng thái cuối cùng sau bước xử lý tiếp này.** Ở cuối chunk 5, corpus có 186 văn bản (169 `full`, 17 `metadata_only`) và 3.689 reference.

---

## 4. Kết quả so với 12/12

**Tổng thể:**

| | Reload 12/12 | Lượt này |
| --- | --- | --- |
| Tìm thấy | 181 | **193** |
| Không tìm thấy | 19 | **7** |
| `full` | 87 | **175** |
| `metadata_only` | 94 | **18** |
| Từ congbao | 0 | **172** (159 PDF, 13 DOCX) |
| Từ vanban | 181 (87 `full` qua OCR) | **21** (3 `full` qua OCR, 18 `metadata_only`) |
| Từ vbpl.vn | 0 | 0 |

**Theo từng citation, 12/12 → hiện tại:**

| 12/12 | Giờ `full` | Giờ `metadata_only` | Giờ không tìm thấy | Tổng |
| --- | --- | --- | --- | --- |
| `full` | 87 | 0 | 0 | 87 |
| `metadata_only` | **76** | 18 | 0 | 94 |
| Không tìm thấy | **12** | 0 | 7 | 19 |

Không citation nào bị kém đi. Có 12 citation không đọc lại được trạng thái 12/12 của từng cái, vì lượt đo 50 citation đã thay dòng của chúng trước khi backup cho lượt này được tạo. Tổng của nhóm này thì vẫn chính xác: lấy tổng trong báo cáo 12/12 trừ đi 188 citation đã biết, ta được 3 `full`, 2 `metadata_only` và 7 không tìm thấy. Cả 12 citation này giờ đều `full`.

**Theo tier:**

| Tier | Ứng viên | 12/12 `full` / `md` / không tìm thấy | Hiện tại `full` / `md` / không tìm thấy | Reference 12/12 → nay |
| --- | --- | --- | --- | --- |
| 2 (Luật / NQ QH) | 35 | 18 / 15 / 2 | **24 / 10 / 1** | 591 → 661 |
| 3 (Pháp lệnh / NQ UBTVQH) | 9 | 0 / 1 / 8 | **5 / 1 / 3** | 0 → 76 |
| 5 (Nghị định) | 119 | 52 / 64 / 3 | **113 / 6 / 0** | 1.024 → 3.019 |
| 6 (Quyết định TTg) | 37 | 17 / 14 / 6 | **33 / 1 / 3** | 159 → 271 |

Tier 3 (văn bản của UBTVQH) từ không có văn bản nào dùng được lên 5 văn bản `full`. Điều này khẳng định phỏng đoán trong báo cáo 12/12 rằng congbao có những văn bản mà vanban phần lớn không có.

**`metadata_only` (18), tất cả đều có nguyên nhân trong log:**

| Nguyên nhân | 12/12 | Hiện tại | Văn bản hiện tại |
| --- | --- | --- | --- |
| VLM báo dấu che nội dung (`Trang N có dấu che nội dung`) | 62 | **4** | 178/2025/QH15, 66.7/2025/NQ-CP, 22/2020/QĐ-TTg, 105/2023/QH15 |
| File đính kèm `.doc` | 30 | **12** | đều từ 2002–2010 |
| File đính kèm `.rtf` | 2 | **2** | 24/2003/QH11, 36/2004/QH11 |

Số lần bị từ chối vì dấu che giảm từ 62 xuống 4, vì giờ văn bản lấy text từ congbao và bỏ qua hẳn Stage B. Lượt này không cho phép đánh giá câu hỏi 12/12 còn bỏ ngỏ: liệu VLM có tự báo dấu che không ổn định giữa các lần chạy hay không. Cả 14 văn bản `.doc`/`.rtf` đều từ năm 2010 trở về trước, và congbao không resolve được văn bản nào trong số đó. Chúng vẫn là `metadata_only`, đúng như thiết kế.

**Không tìm thấy (7):** 75/2019/QH14, 120/2026/UBTVQH15, 04/2023/UBTVQH, 37/2001/PL-UBTVQH10, 16/2021/QĐ-TTg, 08/2010/QĐ-TTg, 31/2010/QĐ-TTg. Mỗi citation đều đã thử hết cả ba nguồn (có log).

**Cách viết số hiệu:** 3 citation được lưu dưới cách viết khác với cách viết khi yêu cầu: `04/2023/NĐ-CP` → `4/2023/NĐ-CP`, `15/2011/PL-UBTVQH12` → `15/2011/UBTVQH12`, `2/2020/QĐ-TTg` → `02/2020/QĐ-TTg`. Hai trường hợp đầu là số mà chính văn bản in ra. Việc tra cứu giờ đã khớp được các cách viết khác nhau ([§35](../monitoring/law-index-flagged-documents.md)).

---

## 5. Chất lượng cây node: cùng văn bản, lấy từ OCR và từ text của congbao

84 citation `full` ở cả hai lượt: 81 văn bản giờ lấy text từ congbao, 3 văn bản vẫn từ OCR của vanban. So sánh số Điều:

- **76 trùng khớp**;
- **4 lệch trong khoảng ±3:** 56/2024/QH15 11→12, 14/2022/NĐ-CP 5→6, 147/2025/NĐ-CP 30→31, 89/2013/NĐ-CP 35→34. Chưa đối chiếu với văn bản in;
- **4 tụt mạnh, đều từ congbao:** 51/2014/QH13 133→34, 03/2022/NĐ-CP 51→36, 38/2024/NĐ-CP 55→41, 99/2020/NĐ-CP 65→62.

**Các trường hợp tụt mạnh là một lỗi mới, [§36](../monitoring/law-index-flagged-documents.md) (còn mở).** Text PDF của congbao giữ nguyên chỗ ngắt dòng khi in của các danh sách trích dẫn liệt kê, nên có những dòng bắt đầu bằng "Điều 27, Điều 28 hoặc Điều 29 của Luật này thì …" hoặc "Điều 14; Điều 15; …".
- Pattern tiêu đề Điều nhận nhầm những dòng này là tiêu đề.
- Số thứ tự Điều khi đó bị lùi lại, parser hiểu là đánh số lại từ đầu, và gộp toàn bộ phần sau vào một node phụ lục không tên.
- Quy tắc nối lại trích dẫn bị ngắt dòng của §31 chỉ áp dụng khi dòng trước kết thúc bằng "tại / theo / của / khoản N", không áp dụng sau "Điều 26,".
- Text OCR không bị ngắt dòng kiểu này, nên lượt 12/12 parse đúng các văn bản đó.

Quét toàn bộ 175 văn bản `full` tìm những dòng như vậy, có **13 văn bản congbao bị mất Điều**. Trong đó có 4 văn bản chưa từng `full` trước đây:
- 102/2020/NĐ-CP: lưu được 7 Điều;
- 221/2026/NĐ-CP: lưu được 45 Điều, trong khi text có khoảng 86 dòng tiêu đề;
- 103/2017/NĐ-CP: 26, so với khoảng 53;
- 01/2012/UBTVQH13: 20, so với khoảng 36.

Stage C đã chạy trên các cây sai này. Text đã được trích đầy đủ, nên chỉ cần sửa parser rồi rebuild 13 văn bản, không phải scrape lại.

---

## 6. Stage C và Stage D1

**Reference trong corpus** (theo nhóm của `GET /reference-healing/dangling`):

| Nhóm | 12/12 | Hiện tại |
| --- | --- | --- |
| Tổng | 1.774 | **4.027** |
| Đã resolve | 529 (29,8%) | 823 (20,4%), trong đó 54 trỏ về chính văn bản nguồn |
| `document` (biết citation, văn bản đích chưa có trong corpus) | 587 (33,1%) | 1.374 (34,1%) |
| `title_only` (không có citation; D1 không heal được) | 658 (37,1%) | **1.830 (45,4%)** |
| `node` (cận trên, đầu vào của D2) | 425 | 771 |

Trung vị 14 reference mỗi văn bản `full`, không văn bản `full` nào có 0 reference (12/12: trung vị 14, cũng không văn bản nào có 0). Chỉ 52 trong 4.027 reference nối được tới tận node đích.

**Cùng văn bản: text OCR so với text congbao.** Xét 64 citation `full` ở cả hai lượt mà reference của lượt 12/12 vẫn còn trong backup trước lượt chạy, với cùng một model:
- số reference giảm từ 1.372 xuống 1.204 (−12%); tính trên cả 84 văn bản thì 29 văn bản tăng, 38 giảm, 17 giữ nguyên;
- reference trỏ về chính văn bản nguồn giảm từ 124 xuống 22, còn reference trỏ tới văn bản khác chỉ giảm từ 258 xuống 210.

Như vậy phần giảm chủ yếu là reference tự trỏ ("… của Nghị định này"), loại không có giá trị cho đồ thị. Nhìn chung mức giảm nằm trong độ dao động giữa các lần chạy Stage C mà báo cáo 12/12 đã đo (một lần chạy cộng dồn thêm +51% số dòng; một lần chạy sạch cho 175 so với 179). Không có dấu hiệu text congbao cho kết quả trích kém hơn.

**Tỷ lệ `title_only` tăng từ 37% lên 45%**, nghĩa là nhiều reference hơn nằm ngoài tầm của D1. Chưa điều tra. Nghi vấn là nguồn text khác đi, và tỷ trọng Nghị định lớn hơn (phần "Căn cứ" và các điều khoản sửa đổi của Nghị định hay trích dẫn chỉ bằng tên).

**Văn bản đích còn thiếu được trích dẫn nhiều nhất:** 15/2020/NĐ-CP (41), 135/2025/QH15 (37), 45/2012/NĐ-CP (33), 67/2013/NĐ-CP (33), 49/2018/NĐ-CP (21), 63/2025/QH15 (21).

**D1:**
- các lần heal cuối batch nối được 19 reference trong lượt chạy (12 sau chunk 2, 7 sau chunk 4);
- lần `PATCH /reference-healing/document-level` cuối cùng nối được 0/1.374; các lần chạy sau bước xử lý tiếp §34 và sau khi deploy §35 cũng đều nối được 0;
- không citation dangling nào là biến thể cách viết của một citation đã lưu (đã kiểm tra bằng cách so khớp của §35).

---

## 7. Tốc độ

Khoảng 305 phút xử lý cho 200 citation, tức **~1,5 phút mỗi citation**, so với ~2,2 phút ở lượt 12/12. Stage B giờ chỉ xử lý 21 văn bản (3 văn bản qua OCR). Phần lớn thời gian còn lại dành cho discovery và tải từ congbao, Stage C, và ~30 giây chờ timeout vbpl.vn mà citation nào cũng phải trả trước, tổng cộng khoảng 100 trong 305 phút.

---

## 8. Các lỗi lượt chạy phát hiện

| § | Lỗi | Trạng thái |
| --- | --- | --- |
| [§33](../monitoring/law-index-flagged-documents.md) | Kết nối QueueEvents chết mà không báo lỗi; bước chuyển sang Stage B chờ hết timeout | Đã sửa giữa lượt (poll dự phòng); khoảng 8 lần mất kết nối sau đó đều được bắt; vẫn chưa rõ vì sao kết nối chết |
| [§34](../monitoring/law-index-flagged-documents.md) | `\b` chỉ hiểu ASCII của JS khiến "PHẦN VĂN BẢN …" và văn xuôi như "phần mềm …" bị đọc thành tiêu đề Phần: 6 QĐ-TTg bị Gate 3 từ chối, 38 cây node đã lưu bị sai. PDF scan của 105/2023/QH15 trên congbao bị Gate 3 từ chối mà không thử vanban | Đã sửa và áp dụng |
| [§35](../monitoring/law-index-flagged-documents.md) | Tra cứu số hiệu so khớp chính xác nên không nhận "4/2023" với "04/2023", và `PL-` với UBTVQH không có `PL-` | Đã sửa; không đổi dữ liệu đã lưu |
| [§36](../monitoring/law-index-flagged-documents.md) | Danh sách "Điều N, Điều M …" bị ngắt dòng trong text congbao bị đọc thành tiêu đề; 13 văn bản mất Điều | **Còn mở** |

**Cũng còn mở, chưa ghi thành lỗi:**

- congbao không resolve được 6 citation từ giai đoạn 2018–2025 mà lẽ ra nó phải có: 69/2018/QH14, 115/2020/QH14, 09/2020/QĐ-TTg, 22/2020/QĐ-TTg, 178/2025/QH15, 66.7/2025/NQ-CP. Ba văn bản đầu được OCR từ vanban; ba văn bản sau là `metadata_only` do bị từ chối vì dấu che. 66.7 có dấu chấm trong số hiệu. Các trường hợp còn lại chưa điều tra.
- Trong 4/166 văn bản congbao, Quy chế/Quy định ban hành kèm theo bị bỏ mất. PDF congbao đặt tiêu đề cơ quan và Quốc hiệu của phần kèm theo trên cùng một dòng, nên parser không mở lại sau chữ ký (mục "Related, not fixed" của §34).

---

## 9. Khuyến nghị

1. **Sửa §36 trước, rồi rebuild 13 văn bản.** Đây là lỗi duy nhất còn làm sai cây node đã lưu, và nó ảnh hưởng tới congbao, nay là nguồn chính. Text đã được lưu sẵn, nên chỉ cần đổi parser rồi chạy `POST /sync/nodes/rebuild` (hoặc `POST /sync/text/renormalize`). Gộp luôn trường hợp phụ lục có tiêu đề bị gộp dòng (4 văn bản) vào cùng lượt này.
2. **Sau đó dùng bộ mẫu này làm baseline hồi quy.** Gồm 175 văn bản `full` từ một lượt chạy tái lập được trên DB rỗng, có kết quả theo từng citation. Mọi thay đổi parser đều kiểm tra được bằng cách parse lại text đã lưu và so cây node, như đã làm cho §34 và §36. Nên đưa phép so số Điều với một nguồn text độc lập (OCR) thành bước kiểm tra chuẩn.
3. **Xem 6 trường hợp congbao bỏ sót (§8)** trước lượt backfill tiếp theo. Mỗi trường hợp tốn một lượt OCR, hoặc thành `metadata_only`.
4. **Tìm hiểu vì sao `title_only` tăng lên 45%** trước khi xây Stage D2. Theo thiết kế, những reference này nằm ngoài tầm của cả D1 lẫn D2.
5. **Chẩn đoán vì sao kết nối QueueEvents của §33 chết.** Cơ chế dự phòng che được lỗi, nhưng mỗi lần mất kết nối vẫn tốn một chu kỳ poll.
6. **Ngừng chờ timeout vbpl.vn khi nó còn bị chặn:** khoảng một phần ba thời gian xử lý của lượt này dành cho một nguồn lần nào cũng trả 403. Chỉ cần một circuit breaker ngắn hoặc một công tắc cấu hình. vbpl.vn vẫn chưa từng được kiểm chứng đầu-cuối.

---

## File liên quan

- [`2026-12-12-stage-abcd-reload-evaluation.vi.md`](2026-12-12-stage-abcd-reload-evaluation.vi.md): lượt chạy được so sánh
- [`2026-12-12-congbao-source-measurement.vi.md`](2026-12-12-congbao-source-measurement.vi.md): lượt đo congbao trên 50 citation
- [`../monitoring/law-index-flagged-documents.md`](../monitoring/law-index-flagged-documents.md): §30–§36
- [`../monitoring/stage-abc-eval-candidates-200.md`](../monitoring/stage-abc-eval-candidates-200.md): bộ mẫu
- `test-data/db-backups/test-legal-agent-2026-12-14-before-200-congbao.dump`: DB trước lượt chạy này (corpus 12/12 cộng các thay đổi của lượt đo 50 citation)
- `test-data/log/stage-a-events.jsonl`: các sự kiện gate, fallback và từ chối theo từng citation
