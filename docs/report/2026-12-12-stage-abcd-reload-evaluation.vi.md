# Báo cáo: Đánh giá nạp lại Stage A→B→C→D1 — mẫu 200 citation đợt 22/09, từ database trống

**Thời điểm báo cáo: 12/12/2026, 04:30 UTC. Thời gian chạy: 11/12/2026, 03:52–11:12 UTC.**

> **Bản tiếng Anh:** [2026-12-12-stage-abcd-reload-evaluation.md](2026-12-12-stage-abcd-reload-evaluation.md). Bản tiếng Anh là bản chính thức, ưu tiên bản đó nếu có sai khác.

Báo cáo này chạy lại mẫu 200 citation của [đợt đánh giá tích hợp 22/09](2026-09-22-stage-abc-integration-evaluation.vi.md) ([`stage-abc-eval-candidates-200.json`](../monitoring/stage-abc-eval-candidates-200.json)) qua toàn bộ pipeline: Stage A (crawl) → Stage B (OCR bằng `document-processor`) → Stage C (trích xuất reference bằng LLM) → Stage D1 (heal reference dangling ở cấp văn bản, mới xây). Đợt chạy dùng stack `test-legal-agent` dựng lại từ đầu, database **trống**. Còn đợt 22/09 thì nạp cùng 200 citation này lên trên một corpus sẵn có 399 văn bản.

Đợt chạy có ba mục tiêu:

- kiểm chứng Stage D1 ([`stage-d-implementation-plan.md`](../plan/stage-d-implementation-plan.md), milestone 1–3) trên dữ liệu thật;
- đo lại A→B→C sau các bản sửa Stage C làm trong cùng ngày;
- tạo một corpus sạch để xây Stage D2.

Báo cáo gồm: code được chạy, quá trình chạy, kết quả cuối cùng, chất lượng Stage C, một thí nghiệm chạy lại Stage C, và một lỗi mới phát hiện: nhánh congbao.chinhphu.vn không resolve được citation nào trong 200.

---

## 1. Tổng quan nhanh

| Hạng mục | Kết quả | Phát hiện chính | Kết luận |
| --- | --- | --- | --- |
| Chạy đủ 5 chunk | **181/200 sync được (90,5%)**, 19 không tìm thấy, 0 lỗi pipeline | Khoảng 7 giờ 20 phút; mọi citation không sync được đều có nguyên nhân trong log | ✅ Hoàn thành |
| Nguồn văn bản | **181/181 từ vanban.chinhphu.vn**, 0 từ congbao, 0 từ vbpl.vn | vbpl.vn vẫn bị WAF chặn như trước. **congbao.chinhphu.vn trượt cả 200**: parser trang listing không còn khớp HTML của site, và cửa sổ tìm kiếm của discovery quá hẹp (§6) | ❌ Lỗi mới, chưa sửa: [flagged-documents §30](../monitoring/law-index-flagged-documents.md) |
| `metadata_only` | 94/181 (52%): 62 bị từ chối vì dấu đè lên nội dung, 30 file `.doc`, 2 file `.rtf` | 100% có nguyên nhân trong log; số văn bản bị từ chối vì dấu đè nhiều hơn 22/09 là 15, trên cùng tập citation | ✅ Đã giải thích; ⚠️ độ dao động của seal vẫn còn mở (§7) |
| Stage C | 1.774 reference từ 87 văn bản có full text (trung vị 14, không văn bản nào ra 0) | Số lần retry vì lỗi parse giảm từ 16 (chunk 1, parser cũ) xuống 1 trong cả chunk 2–5; sau khi sửa không mất unit nào | ✅ Bản sửa có hiệu quả ([§29](../monitoring/law-index-flagged-documents.md)) |
| Thí nghiệm chạy lại Stage C | Chạy lại kiểu cộng dồn thêm **51%** số dòng (179 → 270) | 32 dòng trùng về nghĩa (chủ yếu đổi `reference_type`) và 59 reference lần đầu bỏ sót | ⚠️ Stage C không ổn định giữa các lần chạy (§8) |
| Stage D1 | Heal 10 reference trong lúc chạy; lần cuối heal 0 trên 587 dòng ứng viên | Không citation dangling nào chỉ khác cách viết so với một văn bản đã có trong corpus | ✅ Hoạt động đúng thiết kế; hiện chưa còn gì để heal |

---

## 2. Code được chạy

Branch `feat/stage-d-reference-healing`, chưa push. Các commit liên quan, đều làm ngày 11/12/2026:

| Commit | Thay đổi |
| --- | --- |
| `49f6794` | Tách `resolveCandidateTarget` ra khỏi Stage C để D1 dùng lại (milestone 1) |
| `1f4afce` | Stage D1: `PATCH /reference-healing/document-level`, `GET /reference-healing/dangling` (milestone 2) |
| `821853e` | Sửa dedup key của Stage C: reference chưa resolve trỏ tới các văn bản đích khác nhau bị bỏ mất ([§28](../monitoring/law-index-flagged-documents.md)) |
| `5f36f16` | Bước heal cuối batch trong `crawl/` chuyển sang dùng D1; xóa hàm heal cũ dò citation bằng regex (milestone 3) |
| `11add54` | Parser của Stage C: tách được mảng JSON bị bọc thêm nội dung, kiểm tra từng candidate ([§29](../monitoring/law-index-flagged-documents.md)). **Deploy giữa chunk 1 và chunk 2** |

Trước khi chạy: 830/830 unit test đạt; đã chạy migration trên Postgres 17 trống; đã smoke test D1 trên database trống.

---

## 3. Quá trình chạy

Gọi `POST /crawl/citation/batch` theo 5 chunk. Một driver Node theo dõi tiến độ và gửi body bằng `fetch`, không truyền qua tham số dòng lệnh của curl (xem ghi chú UTF-8 trong CLAUDE.md).

| Chunk | Citation | Thời gian (UTC) | Sync được | Không tìm thấy | D1 heal cuối chunk |
| --- | --- | --- | --- | --- | --- |
| 1 | 0–19 | 03:52–04:28 | 18 | 2 | 0 |
| 2 | 20–69 | 04:30–06:36 | 41 | 9 | 9 |
| 3 | 70–119 | 06:36–08:37 | 49 | 1 | 0 |
| 4 | 120–169 | 08:37–10:44 | 48 | 2 | 0 |
| 5 | 170–199 | 10:45–11:12 | 25 | 5 | 1 |
| **Tổng** | 200 | khoảng 7 giờ 20 phút | **181** | **19** | **10** |

Trung bình khoảng 2,2 phút mỗi citation, phần lớn là thời gian OCR của Stage B. Lần chờ lâu nhất là một PDF 100 trang (14/2026/NĐ-CP), tốc độ khoảng 49 trang mỗi 3,5 phút. Ngoài ra, citation nào cũng mất khoảng 30 giây chờ Playwright trên vbpl.vn timeout rồi mới chuyển sang nguồn tiếp theo.

**Can thiệp giữa chừng:** chunk 1 chạy với parser cũ của Stage C. Sau khi chunk 1 xong, bản sửa `11add54` được deploy. Với 10 văn bản có full text của chunk 1, tôi xóa reference đi ra của chúng (270 dòng; 16 reference từ văn bản khác trỏ vào vẫn giữ nguyên), rồi trích xuất lại một lần bằng parser mới. **Vì vậy mọi văn bản trong corpus cuối cùng đều qua đúng một lượt Stage C, cùng một parser.**

---

## 4. Kết quả cuối cùng

**Corpus:** 181 văn bản (87 `full`, 94 `metadata_only`), 15.824 dòng `document_node`, 1.774 dòng `document_reference`.

**Theo tier:**

| Tier | Ứng viên | Sync được | `full` | `metadata_only` | Không tìm thấy | Reference |
| --- | --- | --- | --- | --- | --- | --- |
| 2 (Luật / NQ QH) | 35 | 33 | 18 | 15 | 2 | 591 |
| 3 (Pháp lệnh / NQ UBTVQH) | 9 | 1 | 0 | 1 | **8** | 0 |
| 5 (Nghị định) | 119 | 116 | 52 | 64 | 3 | 1.024 |
| 6 (Quyết định TTg) | 37 | 31 | 17 | 14 | 6 | 159 |

**Reference, chia theo các nhóm audit của D1:**

| Nhóm | Số dòng | Ý nghĩa |
| --- | --- | --- |
| Đã resolve | 529 (29,8%) | Đã có `target_document_id` |
| `document` | 587 (33,1%) | Biết citation đích nhưng văn bản đó chưa có trong corpus; D1 sẽ heal khi nó được nạp |
| `title_only` | 658 (37,1%) | Không có cả id lẫn citation đích; D1 không heal được |
| `node` (cận trên) | 425 | Đã có văn bản đích nhưng chưa có node đích; đây là đầu vào của Stage D2. Chỉ là cận trên, vì reference không hề nhắc tới node nào cũng có dạng lưu trữ y hệt |

Các văn bản đích còn thiếu được nhắc tới nhiều nhất: 15/2020/NĐ-CP (39 reference), 67/2013/NĐ-CP (33), 50/2014/QH13 (15), 163/2013/NĐ-CP (13) và 20/2021/NĐ-CP (13). Nạp các văn bản này trước sẽ resolve được nhiều dòng dangling nhất trên mỗi văn bản thêm vào.

**Không tìm thấy (19):** 8 thuộc tier 3 (NQ UBTVQH và Pháp lệnh), 6 thuộc tier 6 (QĐ-TTg, chủ yếu năm 2010–2011), 3 thuộc tier 5 (46/2012, 70/2015 và 04/2023/NĐ-CP), 2 thuộc tier 2 (75/2019/QH14 và 142/2025/QH15). Cả 19 đều trượt ở cả ba nguồn.

---

## 5. So với đợt 22/09/2026

Cùng 200 citation, nhưng corpus khác nhau: đợt 22/09 bắt đầu với 399 văn bản sẵn có, đợt này bắt đầu từ 0.

| | 22/09/2026 | 11/12/2026 |
| --- | --- | --- |
| Sync được | 185 | 181 |
| Không tìm thấy | 15 (tier 3: 4) | 19 (tier 3: **8**) |
| File `.doc`/`.rtf` | 33 | 32 |
| Bị từ chối vì dấu đè lên nội dung | 47 | **62** |
| Tỉ lệ `metadata_only` trên số đã sync | 43% | 52% |
| Tỉ lệ dangling | 46,6% (trên toàn corpus 584 văn bản) | 70,2% |

- **Tỉ lệ dangling không so trực tiếp được.** Corpus dựng từ database trống có ít văn bản đích hơn nhiều để resolve; con số của 22/09 còn tính cả 399 văn bản cũ.
- **Tier 3 tụt từ 5 xuống 1 văn bản sync được, và có thêm 15 văn bản bị từ chối vì dấu đè.** Cả hai đều khớp với giả thuyết nhánh congbao đã hoạt động, ít nhất một phần, vào 22/09 nhưng giờ thì không. congbao cung cấp text DOCX/PDF trích xuất trực tiếp, không cần OCR và không có bước kiểm tra dấu đè, và có các văn bản của UBTVQH mà vanban.chinhphu.vn phần lớn không có. Các báo cáo trước chưa từng tách kết quả theo nguồn, nên giờ không xác nhận lại được (§6). Cách giải thích còn lại cho chênh lệch dấu đè, tức VLM cho kết quả không ổn định, cũng chưa loại trừ được (§7).

---

## 6. Lỗi mới: congbao.chinhphu.vn không resolve được citation nào trong 200

`log/stage-a-events.jsonl` (của test stack, nằm ở `test-data/log/`) ghi `congbao.chinhphu.vn did not find "…" — falling through to the next source` cho **cả 200 citation**. Bản thân site vẫn truy cập được: HTTP 200 cả từ máy host lẫn từ container server. Có hai lỗi độc lập trên đường đi của `CongbaoDiscoveryService`:

1. **Parser trang listing không còn khớp HTML của site.** `parseCongbaoListingPage` đọc từng mục từ phần tử có `[data-url]`, kỳ vọng text của chính phần tử đó chứa `Ký hiệu:` và `Ban hành:`. Sau khi site đổi giao diện, mỗi mục được bọc trong `div.item--vb`, và `data-url` chỉ còn nằm trên nút chia sẻ và nút copy link, có text là "Chia sẻ văn bản" / "Copy link chi tiết". Vì vậy trang nào cũng parse ra **0 mục**, và discovery trả "không tìm thấy" sau một lần GET cho mỗi category. Đã tái hiện trên trang listing thật `nghi-dinh-l1`: 277 trang, mỗi trang 10 mục, parse ra 0.
2. **Cửa sổ tìm kiếm quá hẹp, kể cả khi parser chạy đúng.** Binary search dừng ở trang đầu tiên mà mục đầu trang có cùng *năm* với citation, rồi chỉ quét ±2 trang. Với 10 mục mỗi trang, Nghị định của một năm giờ trải trên khoảng 40 trang. Khi vá parser trong script probe (chưa sửa code), **6/6 Nghị định và QĐ-TTg lấy mẫu vẫn không tìm thấy**, kể cả 429/2026/NĐ-CP nằm ngay trang 1. Trường hợp duy nhất tìm thấy là một Luật, vì category Luật nhỏ. [Thiết kế ban đầu](../proposal/congbao-source-evaluation.md) binary search theo đầy đủ *ngày* ban hành, còn code chỉ biết năm.

**Không rõ congbao hỏng từ khi nào,** vì chưa báo cáo nào tách kết quả Stage A theo nguồn.

**Ảnh hưởng:** khi congbao không hoạt động, văn bản nào cũng phải lấy từ vanban.chinhphu.vn, tức là đều phải OCR. Đây là nguyên nhân dẫn tới cả 94 văn bản `metadata_only` trong đợt này (62 do dấu đè, 32 file `.doc`/`.rtf`). Nó cũng có nghĩa là mọi văn bản congbao có đều bị đưa qua VLM thay vì lấy text trích xuất trực tiếp. Bao nhiêu văn bản như vậy thì chỉ biết được khi discovery chạy lại được.

> **Cập nhật trong ngày:** lỗi đã được sửa sau khi viết báo cáo này, xem [flagged-documents §30](../monitoring/law-index-flagged-documents.md). Bản sửa xử lý luôn ba cách viết riêng của congbao phát hiện khi thử trên site thật. Kiểm tra trên site thật với 39/200 citation: tìm thấy 19/20 citation trước đây đã sync được, và 12/19 citation trước đây không tìm thấy. Mọi số liệu trong báo cáo này đều đo trước khi sửa.

**Chưa sửa trong đợt này.** Đã ghi ở [flagged-documents §30](../monitoring/law-index-flagged-documents.md). Hướng sửa:
- parse theo khối `.item--vb`, giữ layout cũ làm phương án dự phòng;
- trong phạm vi một năm, tìm theo số hiệu hoặc ngày ban hành thay vì dừng ở bất kỳ trang nào cùng năm, hoặc quét hết các trang của năm đó khi không dùng được số hiệu;
- thêm test hồi quy dùng HTML hiện tại.

---

## 7. Nguyên nhân `metadata_only`

Cả 94 văn bản đều có nguyên nhân ghi trong `stage-a-events.jsonl`. Cả 94 đều trượt congbao (§6) rồi rơi xuống vanban.chinhphu.vn, và không văn bản nào lỗi do hạ tầng:

| Nguyên nhân | Số lượng | Bản chất |
| --- | --- | --- |
| VLM tự báo có dấu đè lên nội dung ở một trang nào đó (`Trang N có dấu che nội dung`) | 62 | Cơ chế an toàn đã thiết kế sẵn |
| File đính kèm `.doc` | 30 | Nằm ngoài phạm vi chỉ-PDF của `document-processor` |
| File đính kèm `.rtf` | 2 | Như trên |

Đợt 22/09 có 47 văn bản bị từ chối vì dấu đè trên cùng tập citation. Hai cách giải thích, có thể cùng đúng, vẫn còn để mở:
- các văn bản trước đây lấy từ congbao giờ phải đi qua OCR (§6);
- VLM tự báo dấu đè không ổn định giữa các lần chạy, cùng loại với lỗi đang mở trong `docs/report/2026-09-19-stage-c-backfill-evaluation.md` §6.

Có thể tách bạch hai cách giải thích này sau khi sửa congbao: OCR lại 62 văn bản và đếm xem bao nhiêu văn bản đổi kết quả.

---

## 8. Chất lượng Stage C

**Bản sửa parser (`11add54`):**

| Chunk | Parser | Retry vì lỗi parse | Unit bị mất | Candidate bị loại khi kiểm tra | Lỗi INSERT |
| --- | --- | --- | --- | --- | --- |
| 1 | cũ | 16 | 1 | — | 1 (NOT NULL của `reference_type`) |
| 2 | mới | 1 | 0 | 10 | 0 |
| 3 | mới | 0 | 0 | 4 | 0 |
| 4 | mới | 0 | 0 | 1 | 0 |
| 5 | mới | 0 | 0 | 2 | 0 |

Lỗi parse còn lại là JSON hỏng thật (thiếu dấu `,`), đúng là trường hợp vòng retry được thiết kế để xử lý. 17 candidate bị loại đều thiếu `referenceType` hợp lệ; với parser cũ, chúng sẽ làm INSERT bị lỗi.

**Thí nghiệm chạy lại trên 10 văn bản của chunk 1:** chạy lại `POST /sync/refs/extract-llm` cộng dồn lên một lượt đã có thì thêm **91 dòng vào 179 (+51%)**.
- 32 dòng mới trùng `raw_citation_text` với một dòng cũ của cùng văn bản nhưng khác dedup key:
  - 21 dòng đổi `reference_type`, ví dụ `cites`↔`implements`, `implements`→`guides`, `has_basis`↔`cites`;
  - 7 dòng resolve sang văn bản đích khác;
  - 4 dòng gắn vào node nguồn khác.
- 59 dòng là reference mà lượt đầu không trích xuất ra.

Một lượt sạch sau khi xóa cho 175 dòng. Tổng gần với 179 của lượt đầu, nhưng phân bổ theo từng văn bản khác nhau, ví dụ 82/2025/QH15 giảm từ 30 xuống 24, còn 51/2014/QH13 tăng từ 49 lên 57.

**Kết luận:** kết quả Stage C thay đổi đáng kể giữa các lần chạy, cả về recall lẫn phân loại. Hệ quả:
- Chạy lại kiểu cộng dồn sẽ tích lũy độ dao động đó thành các dòng trùng.
- Khi khôi phục dữ liệu hoặc làm D2 thì nên xóa rồi trích xuất lại. Đoạn recovery trong [flagged-documents §28](../monitoring/law-index-flagged-documents.md) đã được sửa theo hướng này.
- Một lượt duy nhất sẽ trích xuất thiếu reference của văn bản. Thiếu bao nhiêu thì chưa biết, vì không có dữ liệu chuẩn để đối chiếu.

---

## 9. Stage D1 trên dữ liệu thật

- **Trong lúc chạy:** bước heal D1 ở cuối mỗi batch resolve được 9 reference sau chunk 2 và 1 reference sau chunk 5. Chunk 1, 3 và 4 không có reference nào mới resolve được.
- **Lần chạy cuối** (`PATCH /reference-healing/document-level`, không body): quét 587 dòng thuộc nhóm `document`, heal 0, merge 0. Số liệu audit trước và sau giống hệt nhau (587 / 658 / 425).
- **Kiểm tra lệch cách viết:** sau khi chuẩn hóa chữ hoa/thường, `Đ`/`D` và dấu câu, **không có** `target_citation` dangling nào khớp với citation của một văn bản trong corpus. Vậy D1 không bỏ sót trường hợp heal nào vì khác cách viết; 587 dòng đó thật sự đang chờ các văn bản chưa có trong corpus.
- **Chưa được kiểm chứng trên dữ liệu thật:** kết quả `merged` (dòng dangling mà dòng đã resolve tương ứng đã tồn tại) không xảy ra trong corpus này; hiện mới chỉ có integration test bao phủ.

---

## 10. Khuyến nghị

1. **Sửa nhánh congbao trước tiên (§6),** trước mọi đợt backfill hay đánh giá tiếp theo. Đây là nguồn rẻ nhất (không cần OCR); theo kết quả tier 3 của đợt 22/09 thì có lẽ cũng là nguồn tốt hơn cho văn bản của UBTVQH; và nhiều khả năng giảm được một phần `metadata_only`. Sau đó chạy lại đúng mẫu này: giờ đã có số liệu để so giữa các lần chạy, nên phần chênh lệch sẽ đo trực tiếp đóng góp của congbao.
2. **Sau đó tách bạch câu hỏi về độ dao động của seal (§7),** bằng cách OCR lại 62 văn bản bị từ chối vì dấu đè và đếm số văn bản đổi kết quả.
3. **Stage D2 nên xóa rồi trích xuất lại** (§8), đúng như kế hoạch đã giả định. Không dựa vào việc chạy lại Stage C kiểu cộng dồn ở bất kỳ đâu.
4. **Cân nhắc đo độ ổn định của Stage C trước khi tinh chỉnh nó:** chạy hai lượt cho mỗi văn bản và đo mức đồng thuận về cặp (văn bản đích, `reference_type`). 87 văn bản của mẫu này là đủ.
5. **Ưu tiên nạp các văn bản đích bị nhắc tới nhiều nhất** (§4) khi mở rộng corpus. D1 sẽ tự heal các reference trỏ tới chúng ở cuối mỗi batch.
6. **Tách kết quả Stage A theo nguồn** trong mọi đợt đánh giá sau này, để một nguồn ngừng hoạt động sẽ lộ ra ngay trong ngày.

---

## File liên quan

- [`../plan/stage-d-implementation-plan.md`](../plan/stage-d-implementation-plan.md): kế hoạch Stage D (dùng milestone 1–3 trong đợt này)
- [`../monitoring/law-index-flagged-documents.md`](../monitoring/law-index-flagged-documents.md): §28 (dedup key), §29 (parser của Stage C), §30 (discovery của congbao)
- [`2026-09-22-stage-abc-integration-evaluation.vi.md`](2026-09-22-stage-abc-integration-evaluation.vi.md): đợt chạy dùng để so sánh
- [`../proposal/congbao-source-evaluation.md`](../proposal/congbao-source-evaluation.md): thiết kế discovery của congbao
- [`../monitoring/stage-abc-eval-candidates-200.md`](../monitoring/stage-abc-eval-candidates-200.md): mẫu citation
