# Tiền xử lý văn bản bằng LLM trước parser `document_node`: báo cáo sandbox

> Bản tiếng Việt của `REPORT.md`. Bản tiếng Anh là bản chuẩn.

Phạm vi: đây là phần đánh giá mà `docs/proposal/llm-text-preprocessing.md` §6 yêu cầu.
Câu hỏi đặt ra: LLM có xác định được chỗ ngắt dòng thật trong text PDF của congbao không
(dòng bị ngắt do khổ giấy hay ngắt thật, heading hay tham chiếu bị ngắt dòng), để parser
dựng cây tốt hơn bộ rule hiện tại (`text-normalization/legal-text-normalizer.ts`, profile
`congbao-pdf`)? Sandbox không sửa gì trong `server/`. Các script vá export của normalizer
và parser đã biên dịch ngay trong bộ nhớ (`lib.js`).

Ngày: 2026-12-15. Corpus: test stack sau lượt chạy lại ngày 2026-12-14.

## Tóm tắt

**Khuyến nghị: không thêm bước tiền xử lý LLM vào pipeline. Sửa hai lỗi rule mà sandbox
tìm ra. Chỉ giữ LLM như một bước sửa cây tùy chọn cho khoảng 2% văn bản có cây dựng từ
rule không qua được phép kiểm tra cấu trúc.**

- **Không thể áp thẳng quyết định của LLM.** Ở cả hai phiên bản prompt, với softdream
  (model tốt hơn trong hai model đã thử), áp thẳng nhãn của model làm hỏng cấu trúc thật
  ở một số văn bản:
  - Prompt v3 trên toàn corpus làm mất heading Điều thật ở 5 văn bản và heading Chương/Mục
    ở 13 văn bản.
  - Prompt v2 nối 934 dòng bắt đầu bằng "1."/"a)" lên dòng trước, nên 56 văn bản mất
    khoản/điểm.
- **Thêm hai chốt chặn bằng code thì LLM không bao giờ làm cây tệ hơn, nhưng cũng hiếm
  khi làm cây tốt hơn.** Hai chốt chặn là:
  - *guard*: không bao giờ nối lên một dòng bắt đầu bằng "1."/"a)"/“Điều N".
  - *safe*: giữ cây rule nếu cây rule đã sạch, trong khi cây LLM không sạch hoặc có ít
    Điều/Chương/Mục hơn.

  Với cả hai chốt chặn, số văn bản có Điều liên tục tăng từ 157 lên 158/159, số văn bản
  khớp số Điều với OCR tăng từ 72 lên 73/76, và không có regression heading nào.

  Toàn bộ phần cải thiện nằm ở hai văn bản mà cây rule vốn đã hỏng (56/2024/QH15 được
  sửa hẳn, 42/2026/NĐ-CP được sửa một phần), cộng ba văn bản mà text của LLM tình cờ né
  được một lỗi rule.
- **Sandbox tìm ra hai lỗi tất định trong bộ rule hiện tại.** Hai lỗi này giải thích phần
  lớn chênh lệch khoản/điểm, và cả hai sửa được mà không cần LLM:
  1. *Khoản giả sinh ra từ số tiền.* Khi PDF ngắt dòng ngay sau dấu ";", dòng bắt đầu bằng
     "100.000.000 đồng đối với …" khớp `KHOAN_PATTERN` thành Khoản 100 (guard §12b chỉ
     loại trường hợp phần còn lại toàn chữ số). 3 văn bản có tổng cộng 33 khoản giả, và
     các khoản giả này nhận 88 điểm thật làm con: 03/2022/NĐ-CP 18, 99/2020/NĐ-CP 14,
     62/2025/NĐ-CP 1.
  2. *Ký tự tab trong dòng khoản.* Dòng như "1. \tQuy hoạch …" bị coi là một hàng bảng
     bị dàn phẳng (§12b), nên khoản không được mở (18/2015/NĐ-CP, 119/2013/NĐ-CP,
     258/2025/NĐ-CP, 29/2021/NĐ-CP, …). Nhánh LLM chỉ tình cờ sửa được lỗi này vì
     `applyJoins` đổi tab thành dấu cách.
- **Chi phí và tốc độ:**
  - softdream: khoảng 19–34 phút thực tế và 72–132 phút LLM cho 159 văn bản (868 cửa
    sổ, khoảng 4,5 triệu token).
  - qwen: chậm hơn khoảng 10 lần (khoảng 49 giây mỗi cửa sổ, so với khoảng 5 giây) và
    không tốt hơn trên cùng các văn bản, nên đã dừng sau 10 văn bản.
- **Độ ổn định:** hai lượt v2 giống hệt nhau trùng khớp 98,25% ranh giới dòng, dưới
  ngưỡng 99% mà proposal đặt ra. v3: 97,78% ranh giới và 98,99% dòng ứng viên heading, cũng dưới ngưỡng. Tập văn bản bị mất heading thay đổi giữa hai lượt. Đầu ra của `safe` thì không đổi: 0/159 văn bản khác nhau ở cấp Điều/Chương/Mục giữa hai lượt.

| Toàn corpus, 159 văn bản | Điều liên tục | Chương/Mục đúng thứ tự (số lượng) | bị flag | Số Điều = OCR | khoản / điểm |
| --- | --- | --- | --- | --- | --- |
| rule (hiện tại) | 157 | 159 (456/278) | 2 | 72/76 | 13169 / 11975 |
| softdream v3, áp thẳng | 153 | 149 (436/274) | 1 | 73/76 | 13123 / 11844 |
| softdream v3 + guard | 153 | 149 (436/274) | 1 | 73/76 | 13147 / 11951 |
| **softdream v3 + guard + safe** | **158** | **159 (459/278)** | **1** | **73/76** | **13189 / 11990** |
| softdream v2, áp thẳng | 156 | 157 (457/278) | 1 | 70/76 | 12986 / 11444 |
| softdream v2 + guard + safe | 158 | 159 (459/278) | 1 | 73/76 | 13194 / 11989 |

## Thiết lập

**Corpus:** mọi văn bản congbao trên test stack được trích từ PDF và có
`raw_source.originalText`. Tổng cộng 159 văn bản: 126.049 dòng và 125.890 ranh giới dòng,
tính sau các bước tiền xử lý tất định. Các bước đó gồm sửa lỗi dấu ngoặc kép, chuẩn hóa
NFC, bỏ header chạy "CÔNG BÁO" và bỏ dòng trống, tức là đúng các bước normalizer chạy
trước khi nối dòng.

**Mốc so sánh:**
- Bộ rule như đang chạy (commit 1812060, đã có bản sửa §36).
- Với 76 văn bản: số Điều của lượt OCR ngày 12/12 (`ocr-1212-dieu.json`). Lượt đó lấy văn
  bản từ vanban.chinhphu.vn qua Stage B, nên là một bản đọc độc lập của cùng văn bản.

**Việc model làm:**
- Model gán cho mỗi dòng một nhãn: `C` (nối tiếp dòng trước), `N` (dòng mới) hoặc `H`
  (heading của văn bản này). Model xử lý theo từng cửa sổ 200 dòng, kèm 20 dòng ngữ cảnh;
  prompt nằm trong `buildPrompt` ở `lib.js`.
- Code áp dụng các nhãn. `C` nối dòng đó vào dòng trước. `N` trên một dòng trông giống
  heading trở thành veto heading cho parser.
- Model không bao giờ trả về text. Phép kiểm tra nội dung (so sánh sau khi bỏ khoảng
  trắng) đạt trên mọi văn bản.

**Các phiên bản prompt:**
- v1 yêu cầu trả danh sách chỉ số. Cả hai model đều đưa heading thật vào danh sách
  "không phải heading".
- v2 yêu cầu gán nhãn cho từng dòng.
- v3 thêm các quy tắc: dòng khoản/điểm luôn là `N`, dòng sau một câu đã kết thúc gần như
  luôn là `N`/`H`, và văn bản sửa đổi trong ngoặc kép không bao giờ chứa `H`. Prompt v3
  cũng có một ví dụ mẫu.

**Model** (cấu hình trong `.env` gốc, temperature 0, `reasoning_effort: none`):
- softdream (`SDS-AI/softdream`, model của Stage B/C).
- qwen (`qwen4-35b-a3b-compact`).

**Các biến thể được `evaluate.js` chấm điểm:**
- `llm`: áp thẳng nhãn, veto thay thế `isInlineUnitReference` của rule.
- `llmOr`: veto được OR với `isInlineUnitReference` của rule. Biến thể này cho kết quả
  giống hệt `llm` ở mọi chỗ.
- `guard`: như `llm` nhưng bỏ mọi phép nối lên dòng mở đầu khoản/điểm hoặc dòng mở ngoặc
  kép "“c)"/"“Điều N".
- `safe`: như `guard`, nhưng giữ cây rule khi cây rule sạch còn cây guard không sạch, hoặc
  cây guard có ít Điều, Chương hay Mục hơn. "Sạch" nghĩa là Điều 1..N, Chương I..N, Mục
  1..N dưới mỗi node cha, và không bị `detectStructureAnomalies` flag.

## Các lượt chạy

| Lượt | Model / prompt | Phạm vi | Thời gian thực | Phút LLM | Token (prompt + completion) |
| --- | --- | --- | --- | --- | --- |
| sd-a | softdream v2 | 159 | 34,1 phút | 132,4 | 3,84M + 0,65M |
| sd-b | softdream v2 (lặp lại) | 159 | 23,1 phút | — | — |
| sd3-a | softdream v3 | 159 | 18,6 phút | 72,5 | 4,13M + 0,65M |
| sd3-b | softdream v3 (lặp lại) | 159 | 21,0 phút | — | — |
| sd3-hard | softdream v3 | 20 văn bản khó | 5,2 phút | 17,6 | 1,04M + 0,17M |
| qw-a | qwen v2 | dừng ở khoảng 71 | — | — | — |
| qw3-hard | qwen v3 | 10 văn bản đầu trong 20 văn bản khó | 21,5 phút | 69,4 | 0,44M + 0,07M |

Trong các lượt v3, không cửa sổ nào phải fallback hay phải thử lại. Nhóm "20 văn bản khó"
(`data/hard20.txt`) gồm các văn bản mà rule và OCR lệch nhau, các văn bản có nhiều phép
nối của rule nhất, và các văn bản sửa đổi lớn nhất.

## Kết quả

### 1. Áp thẳng nhãn thì model làm mất heading thật

Prompt v3 sửa được nhóm văn bản khó: số văn bản có Điều liên tục tăng từ 18 lên 19/20,
số văn bản khớp OCR tăng từ 9 lên 10/11, và chỉ có 2 thay đổi trên cây, cả hai đều là cải
thiện. Nhưng trên toàn corpus, cùng prompt đó lại làm mất heading thật ở những văn bản mà
rule vốn đã xử lý đúng.

- Mất Điều:
  - 01/2022/UBTVQH15: 48 → 43. Dòng "Điều 36. Người có quyền khiếu nại, kiến nghị, kháng
    nghị đối với quyết" bị gán `N`, có lẽ vì tiêu đề bị ngắt dòng kết thúc giống một
    tham chiếu.
  - 11/2020/NĐ-CP: 11 → 9. Điều 6 và Điều 7 bị nối lên dòng trước.
  - 175/2025/NĐ-CP: mất Điều 1.
  - 32/2012/QĐ-TTg: mất Điều 1.
  - 4/2023/NĐ-CP: mất Điều 4.

  Ở ba văn bản cuối, tiêu đề bắt đầu bằng "Sửa đổi …", "Phê duyệt …" hoặc "Bãi bỏ …" và
  kết thúc bằng "… ngày".
- Mất Chương/Mục (13 văn bản). Ví dụ: 39/2018/NĐ-CP, nơi "Chương I" và "Chương II" bị gán
  `N`; 118/2014/NĐ-CP, Chương giảm từ 6 xuống 2; 51/2021/NĐ-CP, từ 5 xuống 2. Nếu chỉ kiểm
  tra tính liên tục của Điều thì lỗi này bị che. Ba văn bản chỉ mất Chương hoặc Mục cuối
  cùng, nên dãy số vẫn trông liên tục:
  - 01/2012/UBTVQH13
  - 129/2020/NĐ-CP
  - 96/2018/NĐ-CP

  Vì vậy `safe` so sánh cả số lượng heading.
- Một khối văn bản sửa đổi trong ngoặc kép bị hỏng: ở khoản 16 của 14/2022/NĐ-CP, "như
  sau:" bị nối với "“c) …". Parser vì thế không còn nhận ra dấu ngoặc kép, và các điểm
  được sửa đổi d) … l) trở thành điểm của khoản 16. `guard` hiện đã chặn phép nối lên
  dòng mở ngoặc kép.

v2 mắc lỗi theo chiều ngược lại. Nó nối 934 dòng khoản/điểm lên dòng trước (ví dụ mọi
dòng "a) … k)" trong 03/2022/NĐ-CP), nên 56 văn bản mất khoản/điểm, nhưng làm mất ít
heading hơn. Khi áp `guard` và `safe`, v2 và v3 cho cùng các con số chính. Prompt ít quan
trọng hơn các chốt chặn.

### 2. Phần LLM thực sự đóng góp, sau khi qua chốt chặn

`safe` giữ cây LLM ở mọi văn bản mà cây đó không làm mất cấu trúc:

- v3: cây guard khác cây rule ở 29 văn bản, và `safe` hoàn lại cây rule ở 18 văn bản.
- v2: khác ở 17 văn bản, hoàn lại 4.

| Văn bản | Rule | Có LLM (safe) | Lý do |
| --- | --- | --- | --- |
| 56/2024/QH15 | 12 Điều, không liên tục | 11, liên tục (= OCR) | veto heading trên một tham chiếu bị ngắt dòng |
| 42/2026/NĐ-CP | 53 Điều, không liên tục, 2 Chương, bị flag | 73, không liên tục, 5 Chương, không bị flag | khôi phục Chương III–V. Các Điều 34a/b/c trong ngoặc kép vẫn làm dãy Điều không liên tục. qwen cũng xử lý được chúng trong lượt smoke test v2 |
| 03/2022/NĐ-CP, 99/2020/NĐ-CP | 18 / 14 khoản giả do số tiền | không còn | LLM nối dòng số tiền bị ngắt (lỗi rule 1) |
| 18/2015, 119/2013, 258/2025, 29/2021, 50/2024 … | mỗi văn bản mất 1 khoản/điểm | lấy lại được | `applyJoins` đổi tab thành dấu cách (lỗi rule 2) |

Chỉ hai dòng đầu của bảng thực sự cần đến phán đoán của LLM. Các dòng còn lại là lỗi rule:
một bản sửa tất định sẽ khắc phục chúng trên mọi văn bản, không chỉ ở những văn bản LLM
tình cờ chạm tới.

Trong corpus có ba văn bản mà cây rule không qua được phép kiểm tra cấu trúc:
211/2025/QH15, 42/2026/NĐ-CP và 56/2024/QH15. Chỉ chạy LLM trên ba văn bản này tốn 49 cửa
sổ thay vì 868 (5,6%), mà vẫn thu được toàn bộ phần cải thiện cần đến phán đoán ở trên.

### 3. Nối dòng: LLM nối thiếu các chỗ ngắt dòng thật trong phần thân

| | sd-a (v2) | sd3-a (v3) |
| --- | --- | --- |
| Ranh giới dòng trùng với rule | 87,98% | 90,09% |
| Chỉ LLM nối | 14517 | 9710 |
| Chỉ rule nối | 621 | 2765 |

Phần lớn các chỗ chỉ LLM nối nằm trong phụ lục: bảng và biểu mẫu, nơi nối hay không đều
không ảnh hưởng tới cây. Trong phần thân, đọc tay một mẫu cho thấy các chỗ chỉ LLM nối
phần lớn là đúng; đó là các danh sách tham chiếu bị ngắt dòng trong 14/2022/NĐ-CP mà rule
bỏ sót. Các chỗ chỉ rule nối cũng phần lớn là đúng: các dòng bị ngắt thật như "Hồ sơ gồm:"
và văn bản Điều trong ngoặc kép mà v3 không nối. Vì vậy, xét tổng thể, text do v3 tạo ra
không sạch hơn text của rule. Nối thiếu không làm hỏng cây, nhưng để lại nhiều chỗ xuống
dòng cứng hơn bên trong text của node.

### 4. qwen so với softdream

Trên cùng 10 văn bản khó, với prompt v3:

| | softdream | qwen |
| --- | --- | --- |
| Điều liên tục, áp thẳng | 10/10 | 9/10 (03/2022/NĐ-CP mất Điều 7) |
| Phép nối lên dòng khoản/điểm | 96 | 320 |
| Ranh giới dòng trùng với rule | 91,91% | 86,42% |
| Phút LLM, 85 cửa sổ | 7,0 | 69,4 |

Với `safe`, cả hai model đều cho ra cây rule trên 10 văn bản này. Trong lượt smoke test
v2, qwen xử lý văn bản sửa đổi trong ngoặc kép tốt hơn (42/2026/NĐ-CP ra 70 Điều liên
tục). Ở đây qwen không tốt hơn, và với thời gian gấp khoảng 10 lần thì không đáng chạy ở
quy mô cả corpus.

### 5. Độ ổn định

Hai lượt chạy giống hệt nhau ở temperature 0:

| | Ranh giới dòng | Dòng ứng viên heading |
| --- | --- | --- |
| v2 | 98,25% | 99,29% |
| v3 | 97,78% | 98,99% |

Cả hai đều dưới ngưỡng 99% của proposal, và v3 kém ổn định hơn v2. Sự thiếu ổn định
rơi đúng vào những quyết định quan trọng:

- Cây guard của hai lượt v3 khác nhau ở cấp Điều/Chương/Mục tại 15 văn bản.
- sd3-b làm mất heading ở những văn bản mà sd3-a vẫn giữ được: 01/2012/UBTVQH13 (Điều
  20 → 19), 235/2025/NĐ-CP, 161/2016/NĐ-CP, 166/2016/NĐ-CP và 102/2017/NĐ-CP.
- Ngược lại, sd3-b giữ được một số văn bản mà sd3-a làm mất: 32/2012/QĐ-TTg,
  4/2023/NĐ-CP và 39/2018/NĐ-CP.

Kết quả `safe` thì giống nhau ở cả hai lượt: 158/159 văn bản có Điều liên tục, 73/76
văn bản khớp OCR, Chương/Mục 459/278. Không văn bản nào khác nhau ở cấp heading. Có một
văn bản lệch số điểm: 01/2012/NĐ-CP, 30 so với 26 điểm, và đó là các điểm trùng a)/b)
vốn đã mơ hồ trong phần văn bản trong ngoặc kép. Ở sd3-b, cây guard khác cây rule ở 23
văn bản và `safe` hoàn lại cây rule ở 13 văn bản. Như vậy, chính các chốt chặn chứ không
phải model làm cho kết quả tái lập được.

## Khuyến nghị

1. **Sửa hai lỗi rule trong `server/`**, mỗi lỗi kèm một regression test và một mục trong
   `docs/monitoring/law-index-flagged-documents.md`:
   - Ở nhánh KHOAN, loại dòng có số thứ tự đi liền sau là một nhóm hàng nghìn
     (`^\d{1,3}(\.\d{3})+`), để "100.000.000 đồng" không bao giờ thành Khoản 100.
   - Trong profile `congbao-pdf`, đổi tab thành dấu cách trên các dòng bắt đầu bằng ký
     hiệu khoản/điểm, hoặc chỉnh rule tab §12b để không áp dụng cho các dòng đó.

   Sau đó đo lại: chạy `node self-check.js`, và chạy `evaluate.js` so với `sd3-a` sau khi
   build lại `server/dist`. Riêng lỗi 1 đã loại được 33 khoản giả và trả 88 điểm về đúng
   khoản.
2. **Không chạy LLM trên mọi văn bản.** Bước LLM cho từng văn bản như proposal đề xuất sẽ
   tốn khoảng 870 cửa sổ cho mỗi 159 văn bản, cần cả hai chốt chặn bằng code mới an toàn,
   và chỉ cải thiện 2 văn bản.
3. **Nếu dùng LLM, hãy dùng nó làm bước sửa cây.** Chỉ chạy khi cây rule không qua phép
   kiểm tra cấu trúc (khoảng 2% số văn bản PDF congbao ở đây), chỉ giữ kết quả nếu nó qua
   được cùng phép kiểm tra đó, và ghi log phần còn lại để review tay. Cách này cần:
   - phần lưu trữ `raw_source.textNormalization.llm` trong proposal;
   - đường dẫn veto trong parser;
   - hai chốt chặn từ sandbox này (`guardJoins` và quy tắc `safe` trong `evaluate.js`).

   Nó không cần một pipeline chạy theo từng cửa sổ trên cả corpus.
4. Dùng softdream. qwen chậm hơn và không tốt hơn.

## Cập nhật 2026-12-17: đã sửa cả hai lỗi rule

Sửa trong `document-node.parser.ts` (flagged-documents §38 và §39). Trên 175 full text
đã lưu, parser bỏ 38 khoản giả ở 5 văn bản và mở thêm 9 khoản thật ở 6 văn bản. Con số
này lớn hơn mức 33 khoản ở 3 văn bản nêu trên, vì phép đếm ở đây bỏ sót các khoản giả
trùng số với khoản khác (lưu thành "1_2") và chạy trên text đã chuẩn hóa lại. Các số
liệu "rule" trong báo cáo này là trước khi sửa.

## Chạy lại

Xem `README.md`. Các con số ở trên lấy từ:
- `node evaluate.js sd3-a sd3-b`
- `node evaluate.js sd-a sd-b`
- `node evaluate.js sd3-hard`
- `node evaluate.js qw3-hard` và `node evaluate.js sd3-hard-q10`, trong đó `sd3-hard-q10`
  là các file kết quả của sd3-hard cho đúng 10 văn bản mà qw3-hard đã chạy xong.

Dùng `node inspect-doc.js <run> <citation>` để xem một văn bản, và
`node disagree-sample.js <run>` để lấy mẫu đọc tay.
