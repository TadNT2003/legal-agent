# Đề xuất: Tiền xử lý text bằng LLM trước parser `document_node`

**Trạng thái: đề xuất, chưa triển khai.** Chưa có phần nào trong code. Bản tiếng
Anh: `llm-text-preprocessing.md`. Bản tiếng Anh là bản chuẩn.

## 1. Vấn đề

`fullText` của mọi nguồn đều đi qua `text-normalization/legal-text-normalizer.ts`
trước khi tới `parseDocumentBody`. Với text PDF của congbao, profile
`congbao-pdf` làm phần việc nặng nhất. Text layer của PDF có một dòng cho mỗi
dòng *in*, nên profile bỏ header "CÔNG BÁO/Số …" lặp lại ở mỗi trang và nối các
dòng bị ngắt khi in (`reflowHardWrappedLines`, `joinWrappedReferences`). Sau đó
parser chạy theo quy tắc: dòng bắt đầu bằng "Điều N", "Chương II",
"Phụ lục I", … sẽ mở một node.

Quyết định một chỗ xuống dòng là ngắt đoạn thật hay chỉ là ngắt khi in là bài
toán đọc hiểu, và quy tắc cứ thua ở đó. Đã có ba lần sửa liên tiếp, mỗi lần
đúng với những dạng đã biết:

| § (flagged-documents) | Dạng mà quy tắc bỏ sót | Hậu quả |
| - | - | - |
| 31 | "… quy định tại / Điều 5 …" bị ngắt giữa câu | tham chiếu trong câu mở thành một Điều, cây bị cụt |
| 34 | "PHẦN VĂN BẢN …", "phần mềm …" | văn xuôi bị đọc thành tiêu đề Phần |
| 36 | *danh sách* tham chiếu bị ngắt dòng ("Điều 27, Điều 28 …", "Chương III Nghị định này", "Mẫu số 01 / Phụ lục I ban hành kèm theo …") | 30/175 cây bị sai. Một Phụ lục giả nuốt toàn bộ các Điều phía sau (102/2020/NĐ-CP: 7 Điều thay vì 30) |

Sau §36, số liệu trên corpus đã tốt: 173/175 văn bản có dãy Điều 1..N liền
mạch, 2 văn bản bị `detectStructureAnomalies` cảnh báo, 79/83 văn bản có số
Điều bằng lượt OCR 12/12. Nhưng vòng nào cũng lộ ra dạng mà vòng trước không
lường trước: số thứ tự Phụ lục có chữ cái ("Phụ lục IIb"), tên người ký đứng
ngay trước một Phụ lục thật, "Phần A" ở cuối dòng trước. Corpus tiếp theo sẽ
còn mang tới dạng mới. Người đọc nhìn là phân biệt được, vì quyết định nằm ở
nghĩa của câu chứ không phải ở chữ đầu dòng.

## 2. Đề xuất tóm tắt

Giao cho LLM **các quyết định về bố cục**, và chỉ những quyết định đó. Với mỗi
chỗ xuống dòng trong text gốc, model trả lời *nối* hay *ngắt*. Với mỗi dòng
trông giống tiêu đề, model trả lời *là tiêu đề* hay *không phải*. Code áp các
quyết định đó lên text gốc. Model không bao giờ trả về text, nên không thể đổi
một chữ nào của văn bản luật. Parser vẫn giữ rule-based và vai trò không đổi:
vẫn dựng cây từ các mẫu tiêu đề, chỉ là nhận được các dòng sạch hơn, kèm danh
sách các dòng không được mở thành tiêu đề. Bộ chuẩn hoá rule-based hiện tại
được giữ lại làm phương án dự phòng và làm thước đo.

## 3. Mục tiêu và ngoài phạm vi

Mục tiêu:
- Giảm số cây sai trên text PDF congbao mà không phải thêm một regex cho mỗi
  dạng mới.
- Bảo đảm bước tiền xử lý không thể làm thay đổi nội dung pháp lý.
- Cây tái lập được: parse lại một văn bản cho ra cùng cây mà không phải gọi lại
  LLM.
- Đo được bằng chính các chỉ số đang dùng (§6).

Ngoài phạm vi:
- Thay parser, hoặc để LLM tự dựng cây.
- Viết lại, sửa hay "làm sạch" câu chữ, chính tả, số thứ tự.
- Text của vanban.chinhphu.vn: prompt VLM ở Stage B đã tự nối đoạn. Text của
  vbpl.vn: không truy cập được từ môi trường đánh giá (WAF 403). Có thể xét lại
  cả hai sau khi đo xong congbao.
- §37 (văn bản in nối qua nhiều số Công báo): đó là lỗi tải file, không phải lỗi
  bố cục.

## 4. Thiết kế

### 4.1 Vị trí trong pipeline

Các bước deterministic chạy trước, giữ nguyên: sửa dấu nháy, NFC, bỏ header
congbao, bỏ dòng trống. Kết quả là mảng dòng `L[0..n-1]` mà LLM nhìn thấy. Bước
LLM chỉ thay `joinWrappedReferences` và `reflowHardWrappedLines` trong profile
`congbao-pdf`, cùng với phần chặn `isInlineUnitReference` trong parser.

Lời gọi LLM nằm trong luồng cào congbao, **trước** transaction
`upsertDocument → syncNodes`, giống cách Gate 2 làm với vbpl.vn. Không được giữ
một transaction Postgres mở trong lúc chờ LLM.

### 4.2 Câu hỏi gửi cho model

Đầu vào: các dòng của một cửa sổ, mỗi dòng có tiền tố là chỉ số toàn cục:

```
[118] 3. Hồ sơ đề nghị cấp giấy phép gồm các giấy tờ quy định tại
[119] Điều 27, Điều 28 và Điều 29 Nghị định này.
[120] Điều 30. Thời hạn giải quyết
```

Đầu ra: JSON, chỉ có chỉ số:

```json
{ "join": [118], "notHeading": [] }
```

- `join`: chỗ ngắt `i` nghĩa là dòng `i+1` nối tiếp dòng `i`.
- `notHeading`: chỉ số các dòng bắt đầu bằng Điều / Chương / Mục / Phần /
  Tiểu mục / Phụ lục + số thứ tự nhưng không phải tiêu đề (tham chiếu, đoạn
  trích nguyên văn trong văn bản sửa đổi, chỗ trống trong mẫu biểu). Chỉ những
  dòng vẫn còn là đầu dòng sau khi nối mới có ý nghĩa.

Chỉ trả chỉ số, không trả text: đầu ra chỉ vài trăm token mỗi cửa sổ, và bảo
đảm ở §4.3 có được nhờ chính cấu trúc này.

### 4.3 Bảo đảm không đổi nội dung

Code tạo kết quả bằng cách nối các dòng của `L` tại những chỗ ngắt được chọn,
với đúng một dấu cách. Không có thay đổi nào khác có thể xảy ra, vì đầu ra của
model không chứa text. Mỗi văn bản vẫn chạy thêm một kiểm tra rẻ: bỏ hết khoảng
trắng thì đầu vào phải trùng khớp đầu ra. Kiểm tra này thất bại nghĩa là code
của ta có lỗi, không phải model, và khi đó quay về quy tắc.

Kiểm tra đầu ra trước khi áp dụng: JSON hợp lệ, số nguyên trong phạm vi, không
trùng lặp. Nếu sai, gọi lại một lần kèm yêu cầu sửa (cùng cách Stage C làm trong
`BifrostReferenceExtractorService`), rồi mới quay về quy tắc.

### 4.4 Cửa sổ

Trung bình mỗi văn bản 818 dòng, trung vị 550, dài nhất 6.698 dòng (159 văn bản
PDF congbao trên test stack). Cửa sổ khoảng 200 dòng, chồng lấn khoảng 20 dòng
mỗi bên. Mỗi chỗ ngắt được quyết định bởi cửa sổ mà nó nằm xa mép nhất, nên chỗ
ngắt nào cũng có ngữ cảnh ở cả hai phía. Mỗi dòng in trung bình khoảng 57 ký tự,
nên 200 dòng là khoảng 11–12 nghìn ký tự, tức vài nghìn token.

### 4.5 Tái lập: lưu quyết định, không hỏi lại

Kết quả Stage C đã khác nhau giữa các lần chạy (chạy bổ sung thêm +51% dòng,
báo cáo 12/12). Cây node thay đổi sau mỗi lần rebuild còn tệ hơn hiện tại. Vì
vậy quyết định được lưu cùng text, cạnh những gì `raw_source` đang giữ:

```jsonc
"textNormalization": {
  "profile": "congbao-pdf-llm",
  "originalText": "…",            // như hiện tại
  "applied": { … },               // như hiện tại, thêm llmJoins / llmNotHeadings
  "llm": {
    "model": "…", "promptVersion": 1,
    "inputHash": "sha256 của L",  // quyết định chỉ hợp lệ với đúng đầu vào này
    "join": [ … ], "notHeading": [ … ],
    "fallbackReason": null
  }
}
```

`POST /sync/nodes/rebuild` và `POST /sync/text/renormalize` dùng lại quyết định
đã lưu khi `inputHash` và `promptVersion` khớp, không gọi LLM. Chỉ chạy LLM lại
khi có yêu cầu rõ ràng (prompt mới, model mới). Nhờ vậy, mỗi lần "cây thay đổi"
luôn truy ngược được về một lần chạy có chủ đích.

### 4.6 Giao tiếp với parser

Các quy tắc của parser giữ nguyên. `parseDocumentBody` nhận thêm một tập chỉ số
dòng (tuỳ chọn) không được mở thành tiêu đề. Khi có quyết định của LLM, tập này
thay cho `isInlineUnitReference`. Khi không có (nguồn khác, hoặc đã quay về quy
tắc), `isInlineUnitReference` chạy y như hiện tại. `detectStructureAnomalies`
vẫn chạy sau khi parse và vẫn ghi log `gate3/flagged`.

### 4.7 Dự phòng và log

Khi LLM không truy cập được, đầu ra vẫn sai sau khi gọi lại, hoặc kiểm tra bất
biến thất bại, thì quy tắc `congbao-pdf` hiện tại sẽ chạy và văn bản được lưu
kèm `fallbackReason`. Một event của `PipelineLogService` (stage
`text-preprocess`, outcome `fallback_triggered`) giúp theo dõi tỉ lệ này. Việc
dự phòng không bao giờ chặn một lần sync.

### 4.8 Log bất đồng

Mỗi văn bản cũng được chuẩn hoá bằng quy tắc, rồi so sánh quyết định ở từng chỗ
ngắt và từng dòng tiêu đề. Số đếm đưa vào `applied`; các chỗ khác nhau (kèm ±2
dòng ngữ cảnh) ghi ra một file JSONL. File đó là hàng đợi để review: mỗi mục là
LLM đúng, quy tắc đúng, hoặc một dạng mới cần ghi vào flagged-documents.

### 4.9 Cấu hình

Theo pattern sẵn có: một namespace `registerAs` tên `textPreprocessing` kèm các
key Joi, ví dụ `TEXT_PREPROCESS_LLM_ENABLED` (mặc định `false`),
`TEXT_PREPROCESS_LLM_BASE_URL`/`_API_KEY`/`_MODEL` (lấy từ
`REFERENCE_EXTRACTION_LLM_*` nếu không đặt, giống cách các biến đó lấy từ
`DOCUMENT_PROCESSOR_VLM_*`), `TEXT_PREPROCESS_WINDOW_LINES`. Dùng cùng gateway
Bifrost và SDK `openai` như Stage C, với `reasoning_effort: "none"` và
temperature 0.

## 5. Chi phí và độ trễ

Trên corpus hiện tại (159 văn bản PDF congbao, 7,47 triệu ký tự, 130 nghìn
dòng): khoảng 800 cửa sổ tính cả phần chồng lấn. Đầu vào khoảng 9 triệu ký tự
kể cả chồng lấn, tức vài triệu token; đầu ra vài trăm token mỗi cửa sổ. Trung
bình khoảng 5 lần gọi mỗi văn bản, tức thêm từ vài giây đến một phút cho mỗi lần
sync congbao. Con số này nhỏ so với Stage C (một lần gọi mỗi Điều) và nhỏ hơn
nhiều so với Stage B. Parse lại không tốn gì (§4.5).

## 6. Đánh giá: chạy trong sandbox trước

Trước khi sửa server: một script trong `sandbox/` chạy bước LLM trên 159
`originalText` đã lưu và parse từng kết quả bằng parser hiện tại, dùng lại bộ
công cụ đã dùng cho §36.

| Chỉ số | Quy tắc hiện tại (sau §36) | Ngưỡng cho bước LLM |
| - | - | - |
| Dãy Điều 1..N liền mạch | 173/175 | ≥ 173, không văn bản nào tệ đi |
| Bị `detectStructureAnomalies` cảnh báo | 2 | ≤ 2 |
| Số Điều bằng lượt OCR 12/12 | 79/83 | ≥ 79 |
| Bộ hồi quy: các văn bản §31/§34/§36 | đã sửa hết | vẫn đúng hết |
| Review tay các chỗ bất đồng | — | LLM đúng ở phần lớn rõ rệt; hiểu được mọi chỗ quy tắc đúng |
| Độ ổn định giữa 2 lần chạy (cùng model) | — | ≥ 99% chỗ ngắt giống nhau |
| Tỉ lệ dự phòng | — | ghi lại kèm nguyên nhân |

Đạt các con số trên chưa chứng minh LLM tốt hơn quy tắc trên *corpus này*, vì
quy tắc được chỉnh trên chính các văn bản này. Phần quyết định là review các chỗ
bất đồng: nó cho thấy LLM có xử lý được những dạng mà quy tắc chưa từng gặp hay
không. Phép thử thật là lô văn bản chưa thấy tiếp theo (danh sách ứng viên vòng
2 ở `docs/monitoring/stage-abc-eval-round2-candidates-200.*`). Chạy cả hai cách
trên lô đó và so sánh các cảnh báo.

## 7. Rủi ro

- **Chất lượng model.** Model tự host khoảng 27B có thể đánh giá sai các danh
  sách liệt kê dài hoặc bảng. Giảm thiểu bằng ngưỡng ở §6, cơ chế dự phòng và
  log bất đồng. Việc chọn model (`SDS-AI/softdream` hay Qwen) là một phần của
  sandbox.
- **Tính không tất định.** Giảm thiểu bằng cách lưu quyết định (§4.5). Đo bằng
  chỉ số độ ổn định.
- **Mép cửa sổ.** Một chỗ ngắt nằm vắt qua mép cửa sổ sẽ thiếu ngữ cảnh. Giảm
  thiểu bằng phần chồng lấn và quy tắc "quyết định ở cửa sổ mà nó nằm giữa
  nhất".
- **Đoạn trích nguyên văn trong văn bản sửa đổi.** Các dòng như "Điều 34a. …"
  nằm trong khối trích dẫn sửa đổi (42/2026/NĐ-CP) là tiêu đề thật, nhưng *của
  văn bản khác*. Danh sách `notHeading` bao được trường hợp này, nhưng đây là ca
  khó nhất cho cả quy tắc lẫn model. Cần theo dõi riêng khi đánh giá.
- **Prompt injection từ nội dung văn bản.** Tác động thấp nhờ chính cấu trúc:
  đầu ra là một danh sách số nguyên, đầu ra sai thì quay về quy tắc.
- **Độ trễ khi cào trực tiếp và tải lên gateway.** Stage A có thêm một phụ thuộc
  vào LLM. Feature flag mặc định tắt, và cơ chế dự phòng giữ cho sync vẫn chạy
  được khi gateway sập.

## 8. Lộ trình

1. **Sandbox** (§6) trên corpus của test stack, sau đó trên mẫu vòng 2. Điểm ra
   quyết định: chỉ làm tiếp nếu đạt ngưỡng.
2. **Module trong server**, sau flag `TEXT_PREPROCESS_LLM_ENABLED=false`, chỉ áp
   dụng cho PDF congbao, có lưu quyết định, dự phòng và log bất đồng. Unit test
   phần áp dụng, kiểm tra và bất biến bằng đầu ra model đã ghi lại (không gọi LLM
   thật trong test).
3. **Áp dụng lên test stack** bằng `POST /sync/text/renormalize` trên một danh
   sách văn bản đã review (route này chạy lại rebuild node và Stage C).
4. **Xét các nguồn khác** chỉ khi có số liệu: text OCR của vanban nếu log bất
   đồng cho thấy VLM nối đoạn không đáng tin; vbpl.vn khi truy cập được.

## 9. Câu hỏi còn mở

1. Dùng model nào? Một prompt có đủ cho cả hai loại quyết định, hay nên tách nối
   dòng và nhận diện tiêu đề thành hai lượt?
2. `notHeading` của LLM nên *thay* `isInlineUnitReference` (như đề xuất) hay
   OR với nó? Thay thế thì chỉ có một nguồn sự thật. OR an toàn hơn khi LLM chưa
   được kiểm chứng, nhưng mang các điểm mù của quy tắc quay trở lại.
3. Có giữ quy tắc chạy song song trên mọi văn bản mãi mãi (để có log bất đồng),
   hay chỉ trong giai đoạn đánh giá?
