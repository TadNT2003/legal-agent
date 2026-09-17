// Pure prompt template strings — no DI/IO, mirrors vbpl.parser.ts's style.
// See docs/plan/reference-extraction-plan.vi.md §2 for the full design
// rationale behind every choice made here; this file is the literal text
// that plan section specifies, not a paraphrase of it.
import type { ReferenceExtractionUnitType } from './llm-reference-extractor';

const DIEU_INTRO = `Bạn là hệ thống trích xuất tham chiếu chéo giữa các văn bản quy phạm pháp luật Việt Nam.

Đầu vào là toàn bộ nội dung của MỘT Điều trong một văn bản pháp luật, gồm cả các Khoản/Điểm con của Điều đó. Mỗi phần được đánh dấu bằng nhãn ở đầu dòng:
- [ĐIỀU <số>] <tiêu đề> — phần mở đầu của Điều, có thể kèm đoạn dẫn nhập ngay sau tiêu đề
- [KHOẢN <số>] — nội dung của 1 Khoản
- [ĐIỂM <chữ>] — nội dung của 1 Điểm, luôn thuộc Khoản ngay phía trên nó`;

// can_cu never has Khoản/Điểm children (§6a: gathered as one flat block at
// parse time) — the label-vocabulary paragraph above doesn't apply, and
// sourceLocator is a hard-null convention for every candidate from this
// branch (§2), not just the common case, so the intro states it directly
// rather than leaving the model to infer it from the missing Khoản/Điểm
// description.
const CAN_CU_INTRO = `Bạn là hệ thống trích xuất tham chiếu chéo giữa các văn bản quy phạm pháp luật Việt Nam.

Đầu vào là phần "Căn cứ ban hành" ở đầu một văn bản pháp luật — liệt kê các văn bản pháp lý làm cơ sở ban hành văn bản này. Phần này không có Khoản/Điểm con; "sourceLocator" của MỌI tham chiếu tìm được LUÔN LÀ null.`;

const TASK_AND_OUTPUT_SHAPE = `
Nhiệm vụ: tìm MỌI câu tham chiếu tới một văn bản pháp luật KHÁC văn bản đang đọc. Không tính tham chiếu nội bộ tới Điều/Khoản/Điểm khác trong CHÍNH văn bản này.

QUAN TRỌNG — ngữ cảnh kế thừa: một Khoản/Điểm thường KHÔNG nhắc lại số hiệu văn bản đích nếu phần Điều (hoặc Khoản cha) phía trên đã nêu. Ví dụ: [ĐIỀU 5] ghi "sửa đổi, bổ sung một số điều của Luật số 45/2019/QH14", rồi [KHOẢN 2] chỉ ghi "Sửa đổi khoản 3 Điều 10 như sau: ...". Trường hợp này PHẢI hiểu Khoản 2 đang tham chiếu tới Khoản 3 Điều 10 CỦA Luật số 45/2019/QH14 — không được bỏ qua chỉ vì Khoản 2 không tự nhắc lại số hiệu.

Với MỖI tham chiếu tìm được, trả về một object:
- "rawText": nguyên văn câu/cụm chứa tham chiếu, trích đúng như trong văn bản.
- "sourceLocator": nhãn bao quanh rawText trong CHÍNH đầu vào này — { "khoan": "<số>", "diem": "<chữ>" } (dùng đúng số/chữ trong nhãn [KHOẢN]/[ĐIỂM]), hoặc null nếu rawText nằm trong phần [ĐIỀU] (ngoài mọi Khoản/Điểm).
- "targetCitation": số hiệu văn bản đích dạng chuẩn (vd "45/2019/QH14"), hoặc null nếu không có số hiệu.
- "targetTitle": tên văn bản đích nếu có nêu, hoặc null.
- "targetNodeLocator": nếu tham chiếu trỏ tới một Điều/Khoản/Điểm cụ thể của văn bản đích → { "dieu": "<số>", "khoan": "<số>", "diem": "<chữ>" } (điền các trường có nêu, còn lại null); nếu chỉ tham chiếu tới cả văn bản đích → null.
- "referenceType": một trong cites, amends, repeals, corrects, implements, guides, has_basis, explains, promulgates, consolidates.
- "changeType": "replace" | "suspend_execution" | "suspend_effect" — chỉ điền khi referenceType = "amends", còn lại luôn null.
- "confidence": số 0-1, mức độ chắc chắn của chính bạn.

Chỉ trả về DUY NHẤT một mảng JSON hợp lệ. Không thêm giải thích, không bọc trong code fence.`;

// Appended only on a retry after parseLlmResponse rejected the previous
// response (§2's "một tầng" retry — the correction is a stronger prompt
// reminder, not a second parsing strategy).
const PARSE_ERROR_RETRY_SUFFIX = `

LẦN TRƯỚC BẠN TRẢ VỀ SAI ĐỊNH DẠNG. Chỉ trả về DUY NHẤT một mảng JSON hợp lệ, không kèm bất kỳ văn bản nào khác, không bọc trong code fence.`;

/**
 * Builds the full prompt for one LLM call — one call per Điều-rolled-up
 * block or can_cu node (§2), never per Khoản/Điểm.
 */
export function buildReferenceExtractionPrompt(
  labeledText: string,
  unitType: ReferenceExtractionUnitType,
  isRetryAfterParseError = false,
): string {
  const intro = unitType === 'can_cu' ? CAN_CU_INTRO : DIEU_INTRO;
  const retrySuffix = isRetryAfterParseError ? PARSE_ERROR_RETRY_SUFFIX : '';
  return `${intro}${TASK_AND_OUTPUT_SHAPE}${retrySuffix}\n\nNội dung cần trích xuất:\n${labeledText}`;
}
