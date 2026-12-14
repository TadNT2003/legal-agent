# Báo cáo: Đo đóng góp của nguồn congbao.chinhphu.vn — sync lại 50 citation sau khi sửa discovery

**Thời điểm báo cáo: 12/12/2026, 10:30 UTC. Thời gian chạy: 12/12/2026, 05:29–06:04 UTC (10 citation) và 08:16–09:50 UTC (50 citation), cộng thêm lượt sync lại sau các bản sửa §32 lúc 09:59–10:10 UTC.**

> **Bản tiếng Anh:** [2026-12-12-congbao-source-measurement.md](2026-12-12-congbao-source-measurement.md). Bản tiếng Anh là bản chính thức, ưu tiên bản đó nếu có sai khác.

[Đợt đánh giá nạp lại](2026-12-12-stage-abcd-reload-evaluation.vi.md) phát hiện congbao.chinhphu.vn, nguồn thứ hai trong cascade, **không** tìm được citation nào trong 200 citation. Vì vậy mọi văn bản đều đi sang vanban.chinhphu.vn và từ đó qua OCR ở Stage B ([flagged-documents §30](../monitoring/law-index-flagged-documents.md)). Báo cáo này đo phần congbao đóng góp khi nó chạy được. Nội dung gồm:

- các bản sửa congbao và phần chuẩn hóa text làm trong quá trình (§2);
- sync lại 50 citation trên test stack, so với trạng thái chỉ có vanban của chính các citation đó (§3–§5);
- ba lỗi mới lộ ra trong lượt chạy, đều đã sửa (§6);
- những việc còn mở (§7).

---

## 1. Tóm tắt

| Hạng mục | Kết quả | Kết luận |
| --- | --- | --- |
| Nguồn (50 citation) | **41 từ congbao** (38 PDF, 3 DOCX), 7 từ vanban, 2 không tìm thấy ở đâu | ✅ congbao giờ là nguồn chính |
| Có full text | **42/50**, so với **20/50** khi chỉ có vanban | ✅ thêm 22 văn bản có text |
| `metadata_only` | 6, so với 26 | ✅ 5/6 ban hành trước kho lưu của congbao |
| Cây node (20 văn bản `full` ở cả hai trạng thái) | 16 khớp số node, 19 khớp số Điều | ✅ text congbao cho ra cùng cấu trúc với OCR |
| Tốc độ | khoảng 1,9 phút mỗi citation, so với khoảng 2,2 phút đường OCR | ✅ nhanh hơn, không phải chờ hàng đợi OCR |
| Stage D1 | nối lại 166/166 reference đi vào | ✅ |
| Lỗi mới | 3 (NUL trong text PDF, DOCX đánh số tự động, dấu ngoặc kép không đóng) | ✅ đã sửa ([§32](../monitoring/law-index-flagged-documents.md)), các văn bản bị ảnh hưởng đã sync lại |
| Stage C | chạy bằng model khác với mốc so sánh | ⚠️ không so được số reference (§5) |

---

## 2. Code được kiểm tra

Branch `feat/stage-d-reference-healing`, chồng lên code của đợt đánh giá nạp lại:

| Commit | Thay đổi |
| - | - |
| `01e5cd7`, `646d6b9` | sửa bước tìm văn bản và trích text của congbao ([§30](../monitoring/law-index-flagged-documents.md)): giao diện danh sách mới, binary search theo (năm, số), chỉ lấy link tải trong khối của chính văn bản, header Công báo năm 2010–2011 |
| `61cf1eb` | parser nối lại các cross-reference bị ngắt dòng kiểu "…tại / Điều N …" ([§31](../monitoring/law-index-flagged-documents.md)); số thứ tự trong locator Stage C được đổi sang chuỗi |
| `bc2c2c3` | tách phần tiền xử lý text của parser sang `text-normalization/legal-text-normalizer.ts` (không đổi hành vi: cây node giống hệt trên cả 94 văn bản `full` lúc đó) |
| `eecbfab` | profile chuẩn hóa `congbao-pdf`: bóc header chạy theo trang và nối lại các dòng bị ngắt khi in |
| `00ae91b` | PDF congbao lưu kèm text gốc vào `raw_source.originalText`; `POST /sync/text/renormalize` áp dụng lại quy tắc mới mà không cần cào lại |
| `ccd96c5` | ba bản sửa §32 trong lượt chạy này (§6) |

Môi trường: stack `test-legal-agent` (server cổng 3001). Stage C dùng model tự host `qwen4-35b-a3b-compact`; các văn bản mốc so sánh được trích xuất bằng model Bifrost trước đó (`SDS-AI/softdream`). **Đính chính (14/12/2026):** bốn văn bản được sync lại hoặc rebuild sau khi sửa lỗi §32 (139/2018/NĐ-CP, 42/2026/NĐ-CP, 14/2022/NĐ-CP, 14/2026/NĐ-CP) chạy Stage C bằng `SDS-AI/softdream`, không phải model local. Container server được tạo lại để deploy bản sửa đã đọc `.env` gốc, mà file này đã được đổi về Bifrost trong lúc chạy chunk A. Stage B (chỉ cần khi rơi xuống vanban) vẫn dùng `SDS-AI/softdream`. vbpl.vn vẫn bị WAF chặn, nên citation nào cũng mất khoảng 30 giây chờ timeout trước.

---

## 3. Quá trình chạy

**Lượt thử 10 citation (05:29–06:04 UTC)** chạy trước, chọn từ các citation đã biết congbao tìm được. Cả 10 được sync từ congbao (7 PDF, 3 DOCX), đều `full`, và D1 nối lại 23 reference. Lượt này làm lộ lỗi parser §31: 5/7 văn bản PDF bị mất Điều vì cross-reference bị ngắt dòng. Lỗi đó và bước nối dòng PDF đã được sửa trước lượt 50 citation.

**Mẫu 50 citation** (`cb50.json`) lấy cách đều trên mẫu 200 citation của đợt nạp lại, bỏ 10 citation của lượt thử:

- theo loại: 29 NĐ-CP, 9 QĐ-TTg, 9 QH, 1 UBTVQH, 1 PL-UBTVQH, 1 NQ-CP;
- theo năm: 32 từ 2018 trở đi, 11 trong 2011–2017, 7 trước 2011.

Trước khi chạy, 46/50 đã có trong DB, tất cả từ vanban.chinhphu.vn (20 `full`, 26 `metadata_only`); 4 citation chưa từng tìm thấy. Repository của congbao không ghi đè văn bản đã lưu từ nguồn khác, nên 46 văn bản này được xóa trước. 166 reference từ văn bản khác trỏ vào chúng được chuyển về dạng dangling cấp văn bản (xóa `target_document_id`, ghi `target_citation`) để D1 nối lại. Trong đó 22 reference trước đây trỏ tới một node cụ thể, sau khi heal chỉ còn trỏ tới văn bản (phần việc của D2).

| Chunk | Citation | Thời gian (UTC) | Sync được | Bỏ qua | Không tìm thấy | D1 heal | Lỗi |
| - | - | - | - | - | - | - | - |
| A | 0–19 | 08:16–08:54 | 20 | 0 | 0 | 74 | 0 |
| B | 20–49 | 08:54–09:50 | 27 | 1 | 2 | 92 | 0 |
| **Tổng** | **50** | **94 phút** | **47** | **1** | **2** | **166** | **0** |

Sau khi deploy các bản sửa §32, hai citation bị ảnh hưởng được sync lại (139/2018/NĐ-CP, 42/2026/NĐ-CP: 2/2 sync được) và hai cây node bị ảnh hưởng được rebuild (14/2022/NĐ-CP, 14/2026/NĐ-CP). Số liệu dưới đây là trạng thái sau bước đó.

---

## 4. Kết quả

### 4.1 Trước và sau

| | Trước (chỉ vanban kèm OCR) | Sau (có congbao) |
| - | - | - |
| Có trong DB | 46 | 48 |
| `full` | 20 | **42** |
| `metadata_only` | 26 | **6** |
| Không tìm thấy ở đâu | 4 | 2 |

Trong 22 văn bản `full` tăng thêm, 20 văn bản trước đây là `metadata_only` và 2 văn bản trước đây không tìm thấy (68/2025/UBTVQH15, 79/2010/QĐ-TTg).

### 4.2 Theo nguồn và năm

| Ban hành | Số citation | Từ congbao | `full` |
| - | - | - | - |
| Từ 2018 | 32 | 29 | 30 |
| 2011–2017 | 11 | 11 | 11 |
| Trước 2011 | 7 | 1 | 1 |

congbao tìm được mọi citation trong 2011–2017 và gần hết các citation từ 2018, chỉ trượt 3. Trước 2011, nó chỉ tìm được 79/2010/QĐ-TTg, vì kho lưu của congbao bắt đầu từ khoảng cuối năm 2010.

| Loại | Số citation | Từ congbao | `full` |
| - | - | - | - |
| NĐ-CP | 29 | 26 | 26 |
| QH (Luật) | 9 | 8 | 8 |
| QĐ-TTg | 9 | 6 | 7 |
| UBTVQH | 1 | 1 | 1 |
| PL-UBTVQH | 1 | 0 | 0 |
| NQ-CP | 1 | 0 | 0 |

### 4.3 Những citation congbao không tìm được

| Citation | Kết quả | Lý do |
| - | - | - |
| 81/2006/QH11 | vanban, `metadata_only` | trước kho lưu của congbao; vanban chỉ có file `.doc` |
| 02/2002/PL-UBTVQH11 | vanban, `metadata_only` | trước kho lưu của congbao |
| 67/2010/NĐ-CP, 40/2010/NĐ-CP, 34/2010/NĐ-CP | vanban, `metadata_only` | trước kho lưu của congbao |
| 66.7/2025/NQ-CP | vanban, `metadata_only` | congbao trượt; bản scan trên vanban bị từ chối vì dấu đè lên trang 8 |
| 22/2020/QĐ-TTg | vanban, `full` (OCR) | congbao trượt |
| 16/2021/QĐ-TTg | không tìm thấy | congbao có số 15 và 17 năm 2021 nhưng không có số 16; vanban cũng không có |
| 08/2010/QĐ-TTg | không tìm thấy | trước kho lưu của congbao; vanban không có |

Hai lần trượt với văn bản thập niên 2020 (66.7/2025/NQ-CP, 22/2020/QĐ-TTg) chưa được kiểm tra thủ công: có thể congbao thật sự không có, hoặc bước tìm kiếm bỏ sót (số hiệu có dấu chấm "66.7" khá bất thường).

### 4.4 Cây node

20 văn bản `full` ở cả trước (text OCR) lẫn sau (text congbao):

- **16** văn bản khớp số node và **19** văn bản khớp số Điều.
- 119/2013/NĐ-CP (558 → 557 node), 92/2018/NĐ-CP (144 → 135) và 96/2018/NĐ-CP (200 → 195) lệch vài node Khoản/Điểm nhưng giữ nguyên số Điều. Chưa kiểm tra cây nào đúng.
- 14/2022/NĐ-CP từ 5 lên 6 Điều. Cả hai bản text đều có cùng một dấu ngoặc kép không đóng (§6c); cây OCR mất 1 Điều vì nó, còn cây congbao trước khi sửa mất 5 Điều.

### 4.5 Tốc độ

50 citation mất 94 phút, khoảng 1,9 phút mỗi citation, đã gồm khoảng 30 giây mỗi citation chờ vbpl.vn timeout. Đường OCR trong đợt nạp lại trung bình khoảng 2,2 phút (7 giờ 20 phút cho 200 citation). Khoảng cách có lẽ trông nhỏ hơn thực tế, vì con số trung bình đó gồm nhiều văn bản `.doc`/bị từ chối vì dấu đè kết thúc sớm. Văn bản lấy từ congbao cũng bỏ qua hẳn hàng đợi Stage B, nên thời gian không còn phụ thuộc vào số trang.

### 4.6 Stage D1

Hai chunk heal được 74 + 92 = **166** reference, đúng bằng 166 dòng đi vào đã bị chuyển về dangling trước lượt chạy. Lượt sync lại ở §3 không heal thêm gì (không có reference nào đang chờ các văn bản đó).

---

## 5. Stage C chạy bằng model khác

20 văn bản `full` ở cả hai trạng thái có 396 reference trước và **733** sau:

| | Trước | Sau |
| - | - | - |
| Tổng | 396 | 733 |
| Đã resolve | 158 | 170 |
| Title-only | 123 | 404 |

Phần tăng gần như toàn bộ là dòng title-only. Đây là ảnh hưởng của model, không phải của text: lượt thử đã cho thấy `qwen4-35b-a3b-compact` sinh nhiều dòng title-only hơn hẳn (63% so với 37%) và gắn nhãn `implements` cho nhiều câu tự trỏ về chính văn bản hoặc câu nội dung bình thường. Cộng với độ dao động giữa các lần chạy (+51% khi chạy lại y hệt, [§28](../monitoring/law-index-flagged-documents.md)), **số reference trong báo cáo này không nói được gì về text congbao so với text OCR**. Muốn so công bằng thì phải chạy cả hai bản text qua cùng một model.

Không đếm được cảnh báo Stage C của lượt 50 citation: container server được tạo lại để deploy bản sửa §32, nên log Docker đã mất. Trong lượt sync lại sau khi sửa: 1 lỗi parse (retry thành công), 1 candidate sai định dạng bị loại, 0 unit bị mất, 0 lỗi lưu.

---

## 6. Lỗi mới lộ ra trong lượt chạy ([§32](../monitoring/law-index-flagged-documents.md))

| | Văn bản | Triệu chứng | Cách sửa |
| - | - | - | - |
| a | 139/2018/NĐ-CP | Lớp text của PDF có ký tự NUL; Postgres từ chối insert `jsonb`, cascade rơi xuống vanban, OCR từ chối vì dấu đè → `metadata_only` | Bỏ ký tự NUL khỏi text congbao trước khi lưu |
| b | 42/2026/NĐ-CP | DOCX đánh số Điều bằng numbering tự động của Word, `mammoth` làm mất; text parse ra 0 Điều, Gate 3 từ chối, không lưu gì | Nếu parse thử text DOCX không ra Điều nào và có PDF thì dùng PDF |
| c | 14/2022/NĐ-CP | PDF công bố không đóng ngoặc một đoạn trích sửa đổi (Điều 120 của nghị định bị sửa), nên phần chặn trích dẫn nuốt mất Điều 2–6 | Đoạn trích đang mở sẽ kết thúc khi gặp tiêu đề Điều kế tiếp của chính văn bản (Điều cuối + 1, sau một dòng kết thúc câu) |

Bản sửa (b) kiểm tra bằng chính tiêu chí đếm Điều của Gate 3 thay vì tìm "Điều 1.", vì phụ lục của 42/2026 có các mẫu quyết định với Điều 1–4 riêng. Cả 6 văn bản DOCX trên test stack vẫn qua được kiểm tra này.

Bản sửa (c) được kiểm chứng bằng diff cây node trên 148 text (114 văn bản `full` của test stack cộng 34 text congbao lấy trực tiếp): đúng 2 cây thay đổi, cả hai đều thành đúng số Điều. 14/2022/NĐ-CP từ 1 lên 6 Điều, 14/2026/NĐ-CP từ 128 lên 139 (Điều 103–113 của nó bị nuốt theo cùng cách).

Sau khi sync lại: 139/2018 là `full` từ PDF congbao (29 Điều); 42/2026 là `full` từ PDF (16 Điều, sau dòng log "DOCX text parses to 0 Điều" báo chuyển sang PDF); 14/2022 có 6 Điều và 14/2026 có 139 Điều.

---

## 7. Việc còn mở

1. **Hai lần congbao trượt với văn bản thập niên 2020** (66.7/2025/NQ-CP, 22/2020/QĐ-TTg): kiểm tra thủ công xem congbao có các văn bản này không.
2. **Ba chỗ lệch số node nhỏ** so với cây OCR (§4.4): xác định cây nào đúng.
3. **So sánh model Stage C:** chạy cùng một tập văn bản, cùng một bản text, qua cả hai model trước khi kết luận về độ chính xác của model local.
4. **`POST /sync/nodes/rebuild` với văn bản lớn** bị cắt sau 300 giây do request timeout mặc định của Node. Server vẫn xử lý xong nhưng người gọi không nhận được response.
5. **Toàn bộ mẫu 200 citation** chưa được chạy lại khi congbao đã hoạt động. Mẫu 50 citation này mới chiếm một phần tư.
6. **211/2025/QH15**: text PDF bị xáo thứ tự dòng nên vẫn parse sai ([§31](../monitoring/law-index-flagged-documents.md)).

---

## Phụ lục: kết quả từng citation

Số liệu node ghi theo dạng `node / Điều / reference`.

| # | Citation | Năm | Trước (vanban) | Sau |
| - | - | - | - | - |
| 1 | 40/2019/QH14 | 2019 | full, 335 / 41 / 29 | congbao pdf — full, 335 / 41 / 58 |
| 2 | 56/2017/QH14 | 2017 | full, 36 / 4 / 12 | congbao pdf — full, 36 / 4 / 12 |
| 3 | 22/2012/QH13 | 2012 | metadata_only | congbao pdf — full, 373 / 66 / 51 |
| 4 | 94/2015/QH13 | 2015 | full, 452 / 73 / 26 | congbao pdf — full, 452 / 73 / 78 |
| 5 | 82/2025/QH15 | 2025 | full, 44 / 2 / 24 | congbao pdf — full, 44 / 2 / 36 |
| 6 | 81/2006/QH11 | 2006 | metadata_only | vanban — metadata_only |
| 7 | 65/2020/QH14 | 2020 | full, 38 / 2 / 36 | congbao pdf — full, 38 / 2 / 29 |
| 8 | 192/2025/QH15 | 2025 | metadata_only | congbao pdf — full, 8 / 3 / 11 |
| 9 | 14/2012/QH13 | 2012 | metadata_only | congbao pdf — full, 195 / 41 / 19 |
| 10 | 68/2025/UBTVQH15 | 2025 | không tìm thấy | congbao pdf — full, 4 / 3 / 8 |
| 11 | 02/2002/PL-UBTVQH11 | 2002 | metadata_only | vanban — metadata_only |
| 12 | 54/2017/NĐ-CP | 2017 | metadata_only | congbao pdf — full, 401 / 42 / 98 |
| 13 | 67/2010/NĐ-CP | 2010 | metadata_only | vanban — metadata_only |
| 14 | 37/2025/NĐ-CP | 2025 | full, 132 / 6 / 5 | congbao pdf — full, 132 / 6 / 9 |
| 15 | 40/2010/NĐ-CP | 2010 | metadata_only | vanban — metadata_only |
| 16 | 258/2025/NĐ-CP | 2025 | metadata_only | congbao pdf — full, 256 / 28 / 64 |
| 17 | 34/2010/NĐ-CP | 2010 | metadata_only | vanban — metadata_only |
| 18 | 123/2016/NĐ-CP | 2016 | full, 185 / 32 / 6 | congbao pdf — full, 185 / 32 / 45 |
| 19 | 60/2025/NĐ-CP | 2025 | metadata_only | congbao pdf — full, 24 / 3 / 20 |
| 20 | 39/2018/NĐ-CP | 2018 | metadata_only | congbao pdf — full, 77 / 17 / 18 |
| 21 | 01/2019/NĐ-CP | 2019 | metadata_only | congbao pdf — full, 159 / 21 / 50 |
| 22 | 119/2013/NĐ-CP | 2013 | full, 558 / 46 / 29 | congbao pdf — full, 557 / 46 / 70 |
| 23 | 42/2026/NĐ-CP | 2026 | metadata_only | congbao pdf — full, 153 / 16 / 51 |
| 24 | 102/2017/NĐ-CP | 2017 | full, 419 / 70 / 37 | congbao pdf — full, 419 / 70 / 61 |
| 25 | 66.7/2025/NQ-CP | 2025 | metadata_only | vanban — metadata_only |
| 26 | 92/2018/NĐ-CP | 2018 | full, 144 / 25 / 29 | congbao pdf — full, 135 / 25 / 37 |
| 27 | 152/2026/NĐ-CP | 2026 | metadata_only | congbao docx — full, 242 / 30 / 68 |
| 28 | 15/2018/NĐ-CP | 2018 | metadata_only | congbao pdf — full, 155 / 18 / 34 |
| 29 | 52/2015/NĐ-CP | 2015 | full, 152 / 28 / 7 | congbao pdf — full, 152 / 28 / 39 |
| 30 | 42/2018/NĐ-CP | 2018 | full, 11 / 2 / 8 | congbao pdf — full, 11 / 2 / 12 |
| 31 | 96/2018/NĐ-CP | 2018 | full, 200 / 22 / 32 | congbao pdf — full, 195 / 22 / 48 |
| 32 | 61/2022/NĐ-CP | 2022 | full, 59 / 5 / 6 | congbao pdf — full, 59 / 5 / 17 |
| 33 | 212/2025/NĐ-CP | 2025 | metadata_only | congbao pdf — full, 198 / 24 / 72 |
| 34 | 14/2022/NĐ-CP | 2022 | full, 148 / 5 / 47 | congbao pdf — full, 198 / 6 / 81 |
| 35 | 78/2026/NĐ-CP | 2026 | metadata_only | congbao docx — full, 59 / 6 / 29 |
| 36 | 115/2016/NĐ-CP | 2016 | full, 38 / 4 / 19 | congbao pdf — full, 38 / 4 / 17 |
| 37 | 11/2020/NĐ-CP | 2020 | metadata_only | congbao pdf — full, 242 / 11 / 31 |
| 38 | 175/2025/NĐ-CP | 2025 | metadata_only | congbao pdf — full, 24 / 2 / 29 |
| 39 | 139/2018/NĐ-CP | 2018 | metadata_only | congbao pdf — full, 192 / 29 / 12 |
| 40 | 25/2025/NĐ-CP | 2025 | full, 156 / 5 / 5 | congbao pdf — full, 156 / 5 / 9 |
| 41 | 129/2020/NĐ-CP | 2020 | full, 230 / 36 / 24 | congbao pdf — full, 230 / 36 / 59 |
| 42 | 16/2021/QĐ-TTg | 2021 | không tìm thấy | không tìm thấy |
| 43 | 32/2012/QĐ-TTg | 2012 | metadata_only | congbao pdf — full, 65 / 4 / 8 |
| 44 | 04/2025/QĐ-TTg | 2025 | full, 23 / 8 / 9 | congbao pdf — full, 23 / 8 / 9 |
| 45 | 22/2020/QĐ-TTg | 2020 | metadata_only | vanban — full, 20 / 6 / 14 |
| 46 | 52/2025/QĐ-TTg | 2025 | metadata_only | congbao docx — full, 105 / 23 / 32 |
| 47 | 79/2010/QĐ-TTg | 2010 | không tìm thấy | congbao pdf — full, 4 / 3 / 4 |
| 48 | 08/2010/QĐ-TTg | 2010 | không tìm thấy | không tìm thấy |
| 49 | 38/2018/QĐ-TTg | 2018 | full, 4 / 3 / 6 | congbao pdf — full, 4 / 3 / 7 |
| 50 | 11/2025/QĐ-TTg | 2025 | metadata_only | congbao pdf — full, 4 / 3 / 9 |

---

## File liên quan

- Mẫu và snapshot (file tạm, không commit): `cb50.json` (50 citation), `cb50-before.json` (trạng thái từng văn bản trước lượt chạy), `cb50-final.txt` (trạng thái sau).
- [`law-index-flagged-documents.md`](../monitoring/law-index-flagged-documents.md) §30–§32 và file CSV đi kèm.
- [`2026-12-12-stage-abcd-reload-evaluation.vi.md`](2026-12-12-stage-abcd-reload-evaluation.vi.md): mốc so sánh mà các văn bản này được lấy từ đó.
- Code: `server/src/crawl/congbao-*.ts`, `server/src/crawl/document-node.parser.ts`, `server/src/text-normalization/legal-text-normalizer.ts`, `server/src/sync/sync.service.ts` (`renormalizeText`).
