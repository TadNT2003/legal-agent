// Turns a document's flat scraped `fullText` (vbpl.vn's Nội dung tab —
// plain innerText, no HTML structure retained, see vbpl-client.service.ts)
// into the Phần/Chương/Mục/Tiểu mục/Điều/Khoản/Điểm(/Phụ lục) tree that
// document-node.repository.ts persists as document_node rows. Pure
// functions, no DI/IO — mirrors vbpl.parser.ts's style.
//
// This is a best-effort v1 calibrated against the formatting rules in
// docs/vn-legal-document-structure.md (Điều 63/69, Nghị định 78/2025/NĐ-CP)
// and the one confirmed real fragment in this repo ("Điều 1. Phạm vi điều
// chỉnh...", vbpl.parser.spec.ts). There is no captured real vbpl.vn
// full-text sample anywhere in this repo to validate against beyond that —
// like mapValidityStatus/estimateAuthorityRank in document.repository.ts,
// expect this to need calibration once run against live scraped text.

import {
  isInlineUnitReference,
  normalizeLegalText,
} from '../text-normalization/legal-text-normalizer';

export type DocumentNodeType =
  | 'phan'
  | 'chuong'
  | 'muc'
  | 'tieu_muc'
  | 'dieu'
  | 'khoan'
  | 'diem'
  | 'phu_luc'
  | 'can_cu';

export type ContentClass = 'normative' | 'template';

export interface ParsedDocumentNode {
  nodeType: DocumentNodeType;
  ordinal: string;
  label: string;
  heading: string | null;
  textContent: string | null;
  contentClass: ContentClass | null;
  children: ParsedDocumentNode[];
}

/**
 * Minimal contract document-node.repository.ts's syncNodes actually needs
 * from a "parsed document" — any source's own parsed-document shape (e.g.
 * this file's own ParsedVbplDocument sibling vbpl-document.interface.ts, or
 * chinhphu-document.interface.ts's ParsedChinhPhuDocument) satisfies this
 * structurally as long as it carries a fullText field, null meaning no body
 * text is available yet to build a tree from (e.g. before a source's own
 * document-processing step has run — see document-text-extractor.ts).
 */
export interface DocumentTextSource {
  fullText: string | null;
}

/** Sibling-order depth for the non-phụ-lục/căn-cứ stack — a new heading at level L closes every currently-open node with level >= L. `can_cu` is excluded for the same reason `phu_luc` is: it's opened/closed directly against `roots`, never pushed onto `stack` via `openNode`. */
const LEVEL: Record<Exclude<DocumentNodeType, 'phu_luc' | 'can_cu'>, number> = {
  phan: 0,
  chuong: 1,
  muc: 2,
  tieu_muc: 3,
  dieu: 4,
  khoan: 5,
  diem: 6,
};

const ROMAN_VALUES: Record<string, number> = {
  I: 1,
  V: 5,
  X: 10,
  L: 50,
  C: 100,
  D: 500,
  M: 1000,
};

/** Standard subtractive-notation roman numeral -> arabic conversion. Returns the input unchanged if it isn't a valid roman numeral (already-arabic ordinals pass through untouched). */
export function romanToArabic(raw: string): string {
  const token = raw.toUpperCase();
  if (!/^[IVXLCDM]+$/.test(token)) return raw;

  let total = 0;
  for (let i = 0; i < token.length; i++) {
    const current = ROMAN_VALUES[token[i]];
    const next = ROMAN_VALUES[token[i + 1]];
    if (next && current < next) {
      total -= current;
    } else {
      total += current;
    }
  }
  return String(total);
}

// Vietnamese alphabetic ordinal suffixes (Điều 69.4b, Nghị định
// 78/2025/NĐ-CP: inserted-provision letters follow "bảng chữ cái tiếng
// Việt"). Scoped to a-z/đ for this pass — real insertions overwhelmingly
// land in the first few letters (a, b, c); the full 24-letter Vietnamese
// alphabet (ă, â, ê, ô, ơ, ư, ...) is a follow-up if real data ever needs it.
//
// The separator after the ordinal is optional ([.:]?), not required —
// confirmed against real vbpl.vn output that a period isn't universal:
// older "Luật sửa đổi, bổ sung" amendment laws (spot-checked citations
// spanning 1997-2014) write a bare "Điều 1" (heading on the next line via
// resolveHeading), "Điều 1: <heading>" (colon), or "Điều 1 <heading>" (no
// punctuation at all, just whitespace) — a period-only pattern produced
// zero document_node rows for 17 real documents that do have real
// structure. Trade-off worth flagging: this makes a false match on a line
// that happens to *start* with an inline "Điều N" cross-reference
// ("Điều 5 của Luật này quy định...") marginally more likely than before,
// since punctuation immediately after the number is no longer required to
// disambiguate it from a real heading. Accepted for now — same best-effort/
// recalibrate-against-real-data posture as the rest of this parser.
const DIEU_KHOAN_PATTERN = /^Điều\s+(\d+)([a-zđ]?)\s*[.:]?\s*(.*)$/iu;

// Wrapped inline cross-references that would match this pattern without
// being headings ("…quy định tại" / "Điều 3 Nghị định này…") are rejoined
// before parsing — see joinWrappedReferences in
// text-normalization/legal-text-normalizer.ts (§31, §36). One the rejoin
// leaves on its own line is still not taken as a heading: the main loop
// checks isInlineUnitReference — the rule the rejoin uses — before opening a
// Điều, Phần/Chương, Mục, Tiểu mục or Phụ lục (matchUnit below).

// §19 (docs/monitoring/law-index-flagged-documents.md): a period is the
// default Khoản separator, but some older documents (pre-1990s citation
// style, confirmed on 73-CP: "2- Những người nước ngoài...", "3- Những đối
// tượng...") use a hyphen instead — unrecognized, the whole Khoản heading
// silently fails to match and its content (including its own "a)"/"b)"
// Điểm list) gets absorbed into the still-open previous Khoản, colliding
// with that Khoản's real Điểm ordinals. The hyphen alternative requires at
// least one trailing space (unlike the period, which allows zero) to avoid
// misreading an inline number range like "3-4 người" — never seen with a
// following space in real prose — as a fake Khoản header.
const KHOAN_PATTERN = /^(\d+)([a-zđ]?)\s*(?:\.\s*|-\s+)(.*)$/u;
const DIEM_PATTERN = /^([a-zđ])\)\s*(.*)$/iu;

// §12b, generalized beyond header-vocabulary detection (TABLE_HEADER_PATTERN
// above still catches tables that DO have a recognizable header line; this
// catches the ones that don't). A KHOAN_PATTERN "match" whose own captured
// remainder is nothing but digits/periods/commas is never real Khoản
// prose — it's the tail of a Vietnamese thousands-separated number
// ("3.451" → ordinal "3", remainder "451") or a decimal classification code
// ("1.2.2" → ordinal "1", remainder "2.2"), confirmed on 17/2006/NQ-CP (each
// table cell scraped onto its own line). Separately, a candidate line
// containing a raw tab character is a flattened multi-column table row —
// real Vietnamese legal prose from this scrape is never tab-separated —
// confirmed on 20/2006/NQ-CP ("1.1.1\tĐất trồng cây hàng năm\t58.745,60\t...",
// a full row crammed onto one line). Either signature means this is a table
// fragment, not a Khoản, regardless of what (if any) header line precedes
// it — same "suppress, don't reconstruct" trade-off as everywhere else in
// this file: the whole line becomes inert body text on whatever node is
// currently open instead of opening (and colliding as) a fake Khoản.
//
// RETIRED-PRIMARY for the new VLM/text-processing pipeline (see
// docs/proposal/Pipeline cào dữ liệu văn bản pháp luật.jpg): documents with
// tables now flow through a document-processing step that emits the table as
// a real `<table>` HTML block, which the inHtmlTable state below (not this
// heuristic) is the primary handler for. This function is retained as a
// fallback for the two paths that still deliver flattened text to this
// parser: (a) the original vbpl.vn scrape path (fullText is plain
// innerText, no HTML at all), and (b) any VLM output where the model failed
// to wrap a table in `<table>` and the flattening slipped through
// normalization. Removing it would re-expose path (a) to the original §12b
// fake-Khoản bug.
//
// Two refinements for congbao's PDF text layer, which both came up on real
// documents of the test stack:
// - §38: an amount that wraps to the start of a line ("100.000.000 đồng đối
//   với …", "1.000.000.000 m3, trừ …") has text after the number, so the
//   digits-only check missed it and it opened a fake "Khoản 100" that also
//   took the Điểm after it. WRAPPED_AMOUNT_LINE matches the thousands groups
//   themselves, whatever unit follows.
// - §39: that text layer also writes tabs in ordinary prose — after the
//   marker ("1. \tQuy hoạch …") and between the words of a justified line —
//   so a tab alone no longer means a table row; see isTabbedKhoanProse.
const WRAPPED_AMOUNT_LINE = /^\d{1,3}(?:\.\d{3})+(?!\d)/u;

function looksLikeTableFragment(
  line: string,
  khoanRemainder: string,
  lastKhoanOrdinal: number,
): boolean {
  if (WRAPPED_AMOUNT_LINE.test(line)) return true;
  if (/^[\d.,]+$/.test(khoanRemainder.trim())) return true;
  return line.includes('\t') && !isTabbedKhoanProse(line, lastKhoanOrdinal);
}

/**
 * True when a tabbed "N. …" line is a real Khoản rather than a flattened
 * table row (§39). Deliberately strict, since a wrong "yes" opens a fake
 * Khoản: the line must carry a plain "N. " marker (not a decimal code such
 * as "3.2"), N must directly follow the open Điều's last Khoản, the text
 * must start with a capital, and any tabs left after the marker must look
 * like justification — at least two, most of them before a lower-case word
 * ("15.000.000 \tđồng \tđến 20.000.000 \tđồng") — not like columns
 * ("Máy in \t01 chiếc \t7").
 */
function isTabbedKhoanProse(line: string, lastKhoanOrdinal: number): boolean {
  const match = line.match(/^(\d+)\.\s+(\p{Lu}.*)$/u);
  if (!match || Number(match[1]) !== lastKhoanOrdinal + 1) return false;
  const cells = match[2]
    .split('\t')
    .slice(1)
    .map((cell) => cell.trim())
    .filter((cell) => cell.length > 0);
  if (cells.length === 0) return true;
  const lowerCase = cells.filter((cell) => /^\p{Ll}/u.test(cell)).length;
  return lowerCase >= 2 && lowerCase * 2 > cells.length;
}
// The ordinal ends at `(?![\p{L}\p{N}])`, not `\b` (see CAN_CU_PATTERN
// below): JS's `\b` is ASCII-only, so it matched between the "V" and "Ă" of
// congbao's PDF section banner "PHẦN VĂN BẢN QUY PHẠM PHÁP LUẬT", and every
// such document became one fake "Phần V" holding the whole tree — or, for
// a Quyết định, lost every Điều and was rejected at Gate 3
// (flagged-documents §34). Same for prose like "phần vùng …" at a line start.
const PHAN_CHUONG_PATTERN =
  /^(Phần|Chương)\s+([IVXLCDM]+|\d+)(?![\p{L}\p{N}])[.:]?\s*(.*)$/iu;
const MUC_PATTERN = /^(Mục)\s+(\d+)(?![\p{L}\p{N}])[.:]?\s*(.*)$/iu;
const TIEU_MUC_PATTERN = /^(Tiểu\s+mục)\s+(\d+)(?![\p{L}\p{N}])[.:]?\s*(.*)$/iu;
const PHU_LUC_PATTERN =
  /^(Phụ\s+lục)\s*([IVXLCDM]*)(?![\p{L}\p{N}])[.:]?\s*(.*)$/iu;

// The "Căn cứ ..." legal-basis preamble (Điều 62, Nghị định 78/2025/NĐ-CP)
// that precedes the first Chương/Điều — see the `can_cu` handling in the
// main loop below for the position gate that keeps this from matching
// "Căn cứ vào ..." occurring in ordinary mid-document prose (confirmed
// present in docs/vn-legal-document-structure.md's own example text).
//
// Deliberately `(?![\p{L}\p{N}])`, not `\b`: JS regex's `\b` is ASCII-only
// (`\w` = [A-Za-z0-9_]), so a Vietnamese diacritic letter like the "ứ" in
// "cứ" never counts as a word character in the first place — `\b` right
// after it silently never matches (confirmed live: matched neither real
// "Căn cứ ..." fixture line during this feature's own test-writing).
// `\p{L}`/`\p{N}` (Unicode property escapes, valid with the `u` flag
// already in use here) correctly treat "ứ" as a letter to look past.
const CAN_CU_PATTERN = /^Căn\s+cứ(?![\p{L}\p{N}])/iu;

// Confirmed against real scraped vbpl.vn text: a văn bản "ban hành kèm
// theo" (a QCVN technical standard, a "Biểu số"/"Mẫu số" report-form
// annex) doesn't always call itself "Phụ lục" — PHU_LUC_PATTERN alone
// missed both real cases found in the first 50-document reindex (a QCVN
// annex restating its own Quốc hiệu "CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM"
// header per Điều 71, Nghị định 78/2025/NĐ-CP, and a "Biểu số 01.A" report
// form), both of which the footer-drop logic below silently swallowed
// whole. This only fires once already inFooter (see the main loop) — it's
// a re-open trigger for content genuinely attached after the signing
// block, not a general-purpose line matcher that could misfire on normal
// Điều body text.
// Anchored to match the WHOLE line (a standalone title/code, not a
// sentence that merely starts with one) — e.g. "QCVN 01:2026/BXD" alone
// matches, but "QCVN 01:2026/BXD do Viện Quy hoạch..." (a self-citation
// inside the annex's own running prose, confirmed appearing repeatedly in
// real QCVN body text) does not.
//
// docs/monitoring/document-node-parser-edge-cases.md #15: a third annex
// shape, found only after fixing #13's VLM line-wrap bug on 107/2016/QH13
// unmasked it — the tariff-schedule appendix titles this Luật actually
// uses ("BIỂU THUẾ XUẤT KHẨU", "BIỂU THUẾ NHẬP KHẨU ƯU ĐÃI", ...) matched
// none of the existing alternatives (not "Phụ lục", not "Biểu số/mẫu" —
// "Biểu thuế" is a different word), so the real signature block correctly
// engaged footer-suppression but nothing ever re-opened it, and the whole
// ~61K-char tariff table was silently dropped. `.{0,40}` (same
// generic-trailing-text idiom as TABLE_HEADER_PATTERN below) rather than
// the code-suffix shape used for QCVN/TCVN/Biểu số, since these are full
// Vietnamese title phrases ("... ƯU ĐÃI ĐẶC BIỆT"), not alphanumeric codes.
const ANNEX_RESTART_PATTERN =
  /^(?:CỘNG\s+HÒA\s+XÃ\s+HỘI\s+CHỦ\s+NGHĨA\s+VIỆT\s+NAM|(?:Biểu\s+(?:số|mẫu)|Mẫu\s+số|QCVN|TCVN)\s*[\dA-ZĐ][\dA-ZĐ.:/-]*|Biểu\s+thuế\s*.{0,40})\s*$/iu;

// Điều 71 khoản 2 h-k, Nghị định 78/2025/NĐ-CP (chữ ký/dấu/nơi nhận) —
// database-design.md §1a: this administrative/signature block has no
// retrieval value and is explicitly designed to stay in raw_source only,
// never as document_node content. Confirmed on real scraped vbpl.vn text
// (both a "Nơi nhận:" distribution list and a bare "TM./KT. <title>"
// attribution line reliably mark the start of it, immediately after the
// last Điều's substantive content and before any Phụ lục). Once seen, every
// line is dropped until a Phụ lục heading (handled separately) or the end
// of the text.
const FOOTER_START_PATTERN = /^(Nơi\s+nhận\s*:?|(TM|KT|Q)\.\s|THAY\s+MẶT\b)/iu;

// A signature block doesn't always open with Nơi nhận:/TM./KT./THAY MẶT —
// some documents (chiefly Nghị quyết signed directly by a standalone head
// of a body, no "thừa lệnh/thừa ủy quyền" chain) go straight from the
// substantive text to the signer's own standalone title line, e.g.
// "CHỦ TỊCH QUỐC HỘI" immediately followed by the name on the next line,
// no TM./KT./THAY MẶT prefix anywhere. Confirmed live (extract-tool-
// resilience VLM evaluation, 128/2020/QH14: "CHỦ TỊCH QUỐC HỘI" /
// "Nguyễn Thị Kim Ngân" immediately after the last Điều's real content) —
// only that one exact title is directly confirmed; the sibling head-of-body
// titles below are a reasonable but UNCONFIRMED extrapolation (same
// best-effort/recalibrate-against-real-data posture as the rest of this
// file), included because they're the other standard top-level signers a
// Nghị quyết/Nghị định/Quyết định/Luật can plausibly close with. Anchored
// to match the WHOLE line (not just a prefix), same reasoning as
// ANNEX_RESTART_PATTERN above — "Chủ tịch Quốc hội" appearing mid-sentence
// in real body text is lowercase/mixed-case and won't match this all-caps,
// standalone-line pattern.
const SIGNATURE_TITLE_PATTERN =
  /^(CHỦ\s+TỊCH(\s+NƯỚC|\s+QUỐC\s+HỘI|\s+ỦY\s+BAN[\p{Lu}\s]*)?|PHÓ\s+CHỦ\s+TỊCH(\s+NƯỚC|\s+QUỐC\s+HỘI)?|THỦ\s+TƯỚNG(\s+CHÍNH\s+PHỦ)?|PHÓ\s+THỦ\s+TƯỚNG(\s+CHÍNH\s+PHỦ)?|(BỘ|TỔNG)\s+TRƯỞNG[\p{Lu}\s]*|TỔNG\s+THƯ\s+KÝ[\p{Lu}\s]*)\s*$/u;

// §12b (docs/monitoring/law-index-flagged-documents.md): embedded data
// tables (land-use-planning statistics, tax-bracket schedules, tariff
// schedules, station registries, ...) get flattened to plain text by the
// scrape, and their header row / numeric cells match KHOAN_PATTERN's
// "<digits>." shape (Vietnamese uses "." as a thousands separator), each
// producing a fake Khoản node. Detected by a standalone header-row line
// rather than by row shape — a row's own text (a bare number, a short
// place/category name) is indistinguishable from a genuine short Khoản,
// but a real Khoản is never just "Thứ tự" or "Đơn vị tính: ha" on its own
// line. Vocabulary harvested from real affected documents (see §12's
// 2026-08-07/08 updates), not exhaustive — a table using none of these
// words falls back to the dedupeOrdinal backstop below (uniqueness-safe,
// not actually suppressed).
//
// RETIRED-PRIMARY for the new VLM/text-processing pipeline: a table that
// made it through normalization as a real `<table>` block is handled by
// inHtmlTable (see the patterns below this one) — its header row arrives as
// `<th>...` inside the block and is appended verbatim, never reaching
// isTableHeader. This vocabulary check is retained for the same two
// fallback paths as looksLikeTableFragment above (original vbpl.vn flat
// scrape, or a VLM table that failed to wrap and leaked out as plain text).
const TABLE_HEADER_PATTERN =
  /^(?:Đơn\s+vị\s+tính|Thứ\s+tự|Số\s+thứ\s+tự|Loại\s+đất|Bậc)\s*[:.]?\s*.{0,30}$/iu;
// STT/TT checked case-sensitively (uppercase only) — as a bare 2-3 letter
// lowercase match these would be far too promiscuous against ordinary text.
const TABLE_HEADER_ABBREV_PATTERN = /^(?:STT|TT)\s*[:.]?\s*.{0,10}$/u;

function isTableHeader(line: string): boolean {
  return (
    TABLE_HEADER_PATTERN.test(line) || TABLE_HEADER_ABBREV_PATTERN.test(line)
  );
}

// New VLM/text-processing pipeline (docs/proposal/Pipeline cào dữ liệu văn
// bản pháp luật.jpg): a document with tables is routed through a
// document-processing step whose output is HTML — but normalization
// (see docs/Một số câu hỏi về luồng xử lí văn b.txt, 1e) strips EVERY tag
// except the table's own, so the only markup this parser can ever see is
// the table block itself: <table> ... <tr> ... <th>/<td> ... </table>
// (rowspan/colspan attributes allowed, since the VLM is prompted to emit
// them for merged cells — docs/Một số câu hỏi về luồng xử lí văn b.txt 1f,
// docling's export_to_html() note). No <p>, <h1>, <h2>, <br>, etc. can
// appear: those are stripped before the text reaches this function.
//
// The block is a REAL structural table (row/column layout the VLM actually
// recovered), unlike §12b's flattened-table fallback above — so it is NOT
// suppressed: every line from <table> through </table> is appended
// verbatim to the currently-open node's text_content (which is why the
// repository's schema keeps text_content as free text, not a strict
// line-list). This lets a downstream projector parse the <table> into
// structured cells if it ever needs to, instead of the "suppress, don't
// reconstruct" trade-off the flattened path was forced into.
//
// A malformed/unclosed <table> (no </table> anywhere) would absorb the
// rest of the document the same way §12c's unclosed quote does — same
// deliberate, acknowledged posture (no line cap, revisit if a real corpus
// example surfaces it; normalization is the layer responsible for well-
// formedness, not this parser).
const HTML_TABLE_OPEN = /^<table\b/i;
const HTML_TABLE_CLOSE = /^<\/table\s*>/i;

// §17's "un-modeled outer list grouping" cause: some older administrative
// and tax decrees group Khoản-numbered content under a category heading —
// either a single uppercase letter ("A. Uỷ ban nhân dân thành phố... như
// sau:", "B. Uỷ ban nhân dân các tỉnh... như sau:", confirmed on 174-CP,
// categories A through G by administrative-unit tier, skipping F per
// Vietnamese ordinal-lettering convention) or a roman-numeral industry/topic
// heading ("I. NGUYÊN TẮC CHUNG", "II. LOẠI HÀNG CHỊU THUẾ...", confirmed on
// two real tax schedules — 487-NQ/QHK4 (1974) and 55-CP (1993, still
// `con_hieu_luc` — this is not just an old-document artifact) — both using
// the identical I./II./III./IV. shape for different industry categories,
// each with its own restarting "1./2./3." rate list). The separator after
// the marker isn't always a period either — 487-NQ/QHK4's own attached tax
// schedule (a *second*, separate table within the same document from the
// one that motivated the roman-numeral case above) uses a hyphen instead
// ("I- Đồ ăn uống, thuốc hút", "1. Dầu ăn 10", "2. Miến 10", ...), so both
// are accepted. Either shape is distinct from Điểm's own "a)" convention
// (DIEM_PATTERN), so the parser has no representation for this level at
// all; every category's own numbered list restarts and collides with the
// previous category's.
const GROUP_MARKER_PATTERN = /^(?:[A-ZĐ]|[IVXLCDM]{2,6})[.-]\s+\S/u;

// §12c (extends §7): a citing sentence — "<verb> ... như sau:" or, confirmed
// broadened, without "như sau" at all ("Bổ sung Điều 17c:") — followed by a
// quoted block carries the TARGET document's own numbering, independent of
// and colliding with the citing document's structure. Confirmed on real
// documents using either straight (") or curly (" ") quote marks, opening on
// the line immediately after the citing colon (never same-line) — both
// tracked. The citing-verb requirement is a cheap extra safety margin, not
// the real gate: the actual trigger for suppression is a quote character
// genuinely appearing on the very next line (see isCitingColon's caller) —
// a colon-ended line whose next line ISN'T a quote just falls through to
// normal parsing, so a false match here costs nothing.
const CITING_VERB_PATTERN = /(sửa\s+đổi|bổ\s+sung|bãi\s+bỏ|thay\s+thế)/iu;

function isCitingColon(line: string): boolean {
  return line.endsWith(':') && CITING_VERB_PATTERN.test(line);
}

const SENTENCE_END_LINE = /[.;:!?]["”’')\]]*[.;]?$/u;

/**
 * True when `line` is the citing document's next Điều heading while a
 * quote is still open — the only point where an unclosed quote is given up
 * (§32). Requires exactly last+1 with no letter suffix, a heading with text
 * after the number, no quote mark of its own, and a sentence-ending line
 * before it.
 */
function isNextOuterDieuHeading(
  line: string,
  lastOuterDieuNumber: number | null,
  previousLine: string | undefined,
): boolean {
  if (lastOuterDieuNumber === null || previousLine === undefined) return false;
  if (/["“”]/u.test(line)) return false;
  const match = line.match(DIEU_KHOAN_PATTERN);
  if (!match || match[2] || !match[3]) return false;
  if (Number(match[1]) !== lastOuterDieuNumber + 1) return false;
  return SENTENCE_END_LINE.test(previousLine);
}

function startsWithOpenQuote(line: string): boolean {
  return line.length > 0 && (line[0] === '"' || line[0] === '“');
}

// §15's own annotation ("this clause has been amended") sometimes precedes
// amendment content whose target Khoản belongs to an EARLIER Điều but got
// linearized into the scraped text right after a LATER Điều's real content
// (a document-ordering artifact, not the shadow-DOM duplication §15 already
// fixed at extraction — confirmed live on 47/2024/QH15: real Điều 35 runs
// Khoản 1-4, then the annotation precedes a "2." and a "3." belonging to
// Điều 34's underground-space-planning topic, colliding with Điều 35's own
// real Khoản 2/3). Deliberately narrow: only suppresses a Khoản that would
// actually collide with an existing sibling, and only when immediately
// preceded by this exact annotation line — a correctly-placed annotated
// Khoản (the overwhelming majority in any heavily-amended document) is
// completely unaffected. Also recognizes vbpl.vn's sibling annotation for a
// REPEALED clause ("Điều khoản được bãi bỏ") — confirmed live on
// 133/2016/NĐ-CP: a repealed Điểm a ("Trường cao đẳng") gets linearized
// after a later Khoản's own real Điểm list, colliding with that Khoản's
// real Điểm a the same way a misplaced amendment does.
const AMENDMENT_ANNOTATION_LINES = new Set([
  'Điều khoản được sửa đổi, bổ sung',
  'Điều khoản được bãi bỏ',
]);

/** Updates quote-nesting depth from a line's quote characters. Curly open/close (“ ”, U+201C/U+201D) are unambiguous and support real nesting; a straight " (U+0022) toggles, since the same glyph serves both roles for this content. */
function updateQuoteDepth(depth: number, line: string): number {
  let next = depth;
  for (const ch of line) {
    if (ch === '“') next += 1;
    else if (ch === '”') next = Math.max(0, next - 1);
    else if (ch === '"') next = next > 0 ? next - 1 : next + 1;
  }
  return next;
}

/** Per database-design.md §1a: a heading heuristic, not a hard rule — defaults to normative rather than throwing on an unrecognized heading, since this is an explicitly soft/ingest-time judgment call, not a validation error. */
function classifyPhuLuc(heading: string | null): ContentClass {
  if (heading && /mẫu\s+số/i.test(heading)) return 'template';
  return 'normative';
}

/**
 * Backstop against duplicate (document_id, path) rows — confirmed live
 * across 636/3,338 documents (docs/monitoring/law-index-flagged-documents.md,
 * Phase 0 entry). Two known root causes produce a sibling whose ordinal
 * collides with one already opened at the same level: tabular/statistical
 * data misread as "N." Khoản numbering (decimal land-classification codes,
 * table row counters), and "sửa đổi, bổ sung ... như sau: <quoted text>"
 * amendments whose quoted replacement carries the TARGET document's own
 * numbering, restarting at 1 independently of this document's real
 * structure. Neither is reliably distinguishable from a genuine new sibling
 * by a line-based parser without real samples to calibrate a heuristic
 * against (same posture as the rest of this file) — so this does not try to
 * detect or fix the underlying misread. It only guarantees the resulting
 * ltree path is unique: `label` is left exactly as parsed from the source
 * text (still reads "Khoản 1" if that's what the line said), only the
 * internal `ordinal` driving the path gets a counter suffix.
 */
function dedupeOrdinal(
  existingSiblings: ParsedDocumentNode[],
  nodeType: DocumentNodeType,
  ordinal: string,
): string {
  const taken = new Set(
    existingSiblings
      .filter((s) => s.nodeType === nodeType)
      .map((s) => s.ordinal),
  );
  if (!taken.has(ordinal)) return ordinal;
  let suffix = 2;
  while (taken.has(`${ordinal}_${suffix}`)) suffix++;
  return `${ordinal}_${suffix}`;
}

/**
 * §18 (docs/monitoring/law-index-flagged-documents.md): vbpl.vn's own
 * digitized text sometimes garbles the "d)"/"đ)" ordinal pair specifically —
 * confirmed live across 23+ documents (113/2025/NĐ-CP alone has 5 separate
 * occurrences), always one of two mirror-image shapes: a second "d)" where
 * "đ)" belongs (đ never appears anywhere in that Điểm list — confirmed on
 * 113/2025/NĐ-CP: "...d) Riêng biệt với DC. / d) Kết nối kỹ thuật để đồng bộ
 * dữ liệu với DC. / e) Đủ năng lực..."), or a second "đ)" where "d)" belongs
 * (d never appears — confirmed on 103/2016/NĐ-CP: "...c) Riêng biệt... / đ)
 * Phòng xét nghiệm phải kín... / đ) Cửa sổ và cửa ra vào... / e) Hệ
 * thống..."). Vietnamese Điểm lists are alphabetically ordered with đ
 * immediately following d (a, b, c, d, đ, e, ..., per
 * docs/vn-legal-document-structure.md), so a collision on one member of the
 * pair with the OTHER member absent from the entire list is deterministic,
 * not a guess: the content is genuinely present, just mislabeled by the
 * source, unlike a heading truly missing from the digitized text (a
 * different, unfixable shape — see the "Điều 14" gap noted in
 * law-index-flagged-documents.md §12). Needs the complete sibling list to
 * confirm the other letter never appears, so this runs once over the fully
 * built tree rather than inline during parsing (dedupeOrdinal's suffix has
 * already been assigned by the time this walks the tree).
 */
function reclaimDDiacriticCollisions(siblings: ParsedDocumentNode[]): void {
  const diem = siblings.filter((s) => s.nodeType === 'diem');
  const dIndex = diem.findIndex((s) => s.ordinal === 'd');
  const dDupIndex = diem.findIndex((s) => s.ordinal === 'd_2');
  const ddIndex = diem.findIndex((s) => s.ordinal === 'đ');
  const ddDupIndex = diem.findIndex((s) => s.ordinal === 'đ_2');

  if (dIndex !== -1 && dDupIndex === dIndex + 1 && ddIndex === -1) {
    diem[dDupIndex].ordinal = 'đ';
    diem[dDupIndex].label = 'Điểm đ';
  } else if (ddIndex !== -1 && ddDupIndex === ddIndex + 1 && dIndex === -1) {
    diem[ddIndex].ordinal = 'd';
    diem[ddIndex].label = 'Điểm d';
    diem[ddDupIndex].ordinal = 'đ';
    diem[ddDupIndex].label = 'Điểm đ';
  }

  for (const node of siblings) reclaimDDiacriticCollisions(node.children);
}

function newNode(
  nodeType: DocumentNodeType,
  ordinal: string,
  label: string,
  heading: string | null,
): ParsedDocumentNode {
  return {
    nodeType,
    ordinal,
    label,
    heading,
    textContent: null,
    contentClass: null,
    children: [],
  };
}

/**
 * `pattern`'s match on lines[index], or null when the line only looks like
 * that heading but is a wrapped inline cross-reference (§36 —
 * isInlineUnitReference, the same rule the normalizer's rejoin uses).
 */
function matchUnit(
  pattern: RegExp,
  lines: string[],
  index: number,
): RegExpMatchArray | null {
  const match = lines[index].match(pattern);
  if (!match) return null;
  return isInlineUnitReference(lines[index], lines[index - 1]) ? null : match;
}

function appendText(node: ParsedDocumentNode, line: string): void {
  node.textContent = node.textContent ? `${node.textContent}\n${line}` : line;
}

/** If `remainder` (the container line's same-line text) is empty, consumes the next line as the heading when that line isn't itself a structural marker — containers are frequently written with the heading on its own line (often upper-case), not inline. Returns [heading, linesConsumed]. */
function resolveHeading(
  remainder: string,
  lines: string[],
  index: number,
): [string | null, number] {
  const trimmed = remainder.trim();
  if (trimmed) return [trimmed, 0];

  const next = lines[index + 1];
  if (next === undefined) return [null, 0];
  if (
    DIEU_KHOAN_PATTERN.test(next) ||
    PHAN_CHUONG_PATTERN.test(next) ||
    MUC_PATTERN.test(next) ||
    TIEU_MUC_PATTERN.test(next) ||
    PHU_LUC_PATTERN.test(next) ||
    // Confirmed against real scraped vbpl.vn text: an unnumbered Phụ lục's
    // next line is often a parenthetical cross-reference ("(Kèm theo Thông
    // tư số ...)"), not a real heading — reject it rather than adopting it.
    next.startsWith('(')
  ) {
    return [null, 0];
  }
  return [next.trim(), 1];
}

/**
 * Recursive count of `dieu` nodes anywhere in the tree (any depth, not just
 * root) — Gate 3's ("cấu trúc lạ") own building block, see
 * document-node.repository.ts's syncNodes and
 * docs/proposal/scraping-pipeline-stage-a-design.md. Any Vietnamese QPPL
 * document must have at least one Điều; a real document whose parsed tree
 * has zero means the parser silently failed to recognize the document's
 * structure (confirmed live on 263/2025/QH15 — see
 * docs/monitoring/document-node-parser-edge-cases.md #14), not that the
 * document legitimately has none.
 */
export function countDieuNodes(tree: ParsedDocumentNode[]): number {
  let count = 0;
  for (const node of tree) {
    if (node.nodeType === 'dieu') count += 1;
    count += countDieuNodes(node.children);
  }
  return count;
}

/**
 * Gate 2's own building block (docs/proposal/scraping-pipeline-stage-a-design.md
 * §3, "Trùng lặp Điều/Khoản") — true when a dieu/khoan node anywhere in the
 * tree carries a dedupeOrdinal-assigned `_2`/`_3`/... suffix, the only way
 * such an ordinal ever contains an underscore (ordinals are otherwise plain
 * digits/letters — see dedupeOrdinal's own doc comment). This is a reliable
 * signal of a genuine parse failure dedupeOrdinal had to paper over — it is
 * the caller's job (crawl.service.ts) to then decide whether to fall back to
 * document-processor, not this function's.
 *
 * Content suppressed as a quoted citation (§12c), a flattened table (§12b),
 * or an outer group (§17) is appended as inert text onto whatever node is
 * already open — it never reaches openNode, so it never calls
 * dedupeOrdinal and never trips this check. A document that legitimately
 * quotes another document's numbering in full is therefore excluded
 * automatically, exactly as the design calls for, without this function
 * needing any quote-awareness of its own.
 *
 * Scoped to dieu/khoan (not diem/phu_luc), matching the design's own
 * "Trùng lặp Điều/Khoản" wording — a whole-document Điều/Chương/Phần repeat
 * is in practice never reachable here at all, since wouldRestartDocumentWide
 * diverts it to a generic annex before openNode/dedupeOrdinal ever run; the
 * dieu branch below is a defensive check for that node type, not a case
 * expected to actually fire.
 */
export function detectDuplicateOrdinals(tree: ParsedDocumentNode[]): boolean {
  for (const node of tree) {
    if (
      (node.nodeType === 'dieu' || node.nodeType === 'khoan') &&
      /_\d+$/.test(node.ordinal)
    ) {
      return true;
    }
    if (detectDuplicateOrdinals(node.children)) return true;
  }
  return false;
}

const RESTART_HEADING_LINE =
  /^(?:Điều|Chương|Phần|Mục|Tiểu\s+mục)\s+([IVXLCDM]+|\d+)(?![\p{L}\p{N}])/iu;
const DIEU_HEADING_IN_TEXT = /^Điều\s+(\d+)\s*[.:]/u;

function maxDieuNumber(nodes: ParsedDocumentNode[]): number {
  let max = 0;
  for (const node of nodes) {
    if (node.nodeType === 'phu_luc') continue;
    if (node.nodeType === 'dieu')
      max = Math.max(max, parseInt(node.ordinal, 10) || 0);
    max = Math.max(max, maxDieuNumber(node.children));
  }
  return max;
}

/**
 * Post-parse sanity check (flagged-documents §36): signs that a heading-like
 * line that isn't one bent the tree, so a wrong tree no longer reaches the
 * database unnoticed. Nothing is rejected on it; callers log it. Two shapes:
 * - a generic annex opened because a Điều/Chương/Phần/Mục number repeated
 *   (wouldRestartDocumentWide / wouldRestartAtRoot → openGenericAnnex) at a
 *   number other than 1. A genuine restart is an attached document (a Quy
 *   chế "ban hành kèm theo") numbering from Điều 1 / Chương I; "Điều 27" in
 *   the middle of a Luật is a cross-reference read as a heading;
 * - a Phụ lục whose text holds "Điều N." with N one past the body's last
 *   Điều, and no "Điều 1.": the annex was opened too early and swallowed the
 *   body's next Điều (a wrapped "…theo Mẫu số 01 / Phụ lục I của Nghị định
 *   này" read as an annex heading).
 * Returns one human-readable line per finding.
 */
export function detectStructureAnomalies(tree: ParsedDocumentNode[]): string[] {
  const findings: string[] = [];
  const nextBodyDieu = maxDieuNumber(tree) + 1;
  for (const node of tree) {
    if (node.nodeType !== 'phu_luc' || !node.textContent) continue;
    const lines = node.textContent.split('\n');
    if (node.heading === null && /^Phụ lục \d+$/u.test(node.label)) {
      const match = lines[0].match(RESTART_HEADING_LINE);
      if (match && romanToArabic(match[1]) !== '1') {
        findings.push(`numbering restarts at "${lines[0].slice(0, 100)}"`);
        continue;
      }
    }
    const dieuNumbers = lines
      .map((l) => l.match(DIEU_HEADING_IN_TEXT)?.[1])
      .filter((n): n is string => n !== undefined)
      .map(Number);
    if (dieuNumbers.includes(nextBodyDieu) && !dieuNumbers.includes(1)) {
      const title = `${node.label}${node.heading ? ` ${node.heading}` : ''}`;
      findings.push(
        `"${title.slice(0, 80)}" holds Điều ${nextBodyDieu}, the body's next Điều`,
      );
    }
  }
  return findings;
}

export function parseDocumentBody(fullText: string): ParsedDocumentNode[] {
  // Every source's raw text is normalized here first (NFC, quote typos,
  // blank lines, wrapped cross-references) — see
  // text-normalization/legal-text-normalizer.ts. This function is the sole
  // entry point from raw text to the node tree, so already-stored documents
  // pick up any normalization fix on a plain re-parse, no re-scrape needed.
  const { lines } = normalizeLegalText(fullText);

  const roots: ParsedDocumentNode[] = [];
  const stack: { node: ParsedDocumentNode; level: number }[] = [];
  let phuLucNode: ParsedDocumentNode | null = null;
  // The ordinal as computed from the match that opened phuLucNode, BEFORE
  // dedupeOrdinal may have suffixed it. Repeated-header detection below must
  // compare against this, not phuLucNode.ordinal — otherwise a phụ lục that
  // already collided once (and so carries a "_2"-suffixed ordinal) would
  // stop recognizing its own repeated running header on every subsequent line.
  let phuLucRawOrdinal: string | null = null;
  // §6a (reference-extraction-plan.vi.md): the "Căn cứ ban hành" preamble
  // node. Opened at most once per document, directly against `roots` —
  // mirrors phuLucNode's pattern of bypassing `openNode`/`stack` entirely,
  // since this content has no nesting of its own (one flat block, gathered
  // the same "gom text thô, không tách nhỏ" way as a phụ lục/generic annex).
  let canCuNode: ParsedDocumentNode | null = null;
  let inFooter = false;
  let annexCounter = 0;
  // §12b/§12c suppression state — see TABLE_HEADER_PATTERN/isCitingColon
  // above. All three are reset wherever a container-level heading
  // (Điều/Chương/Mục/Tiểu mục/Phụ lục) is opened, mirroring how a new
  // container already resets `stack` via openNode: whatever table/quote was
  // in progress can't span past a real structural boundary.
  let inTable = false;
  // See HTML_TABLE_OPEN/HTML_TABLE_CLOSE above — true from the line
  // containing <table> through the line containing </table>; every line in
  // between is appended verbatim, no structural suppression at all. Reset
  // at the same container boundaries as inTable (a table can't span a real
  // structural boundary — a <table> line appearing after a new Điều heading
  // without a closing </table> is malformed input for the same reason an
  // unclosed quote is).
  let inHtmlTable = false;
  let quoteDepth = 0;
  let pendingQuoteCitation = false;
  // §12c, multi-target citing sentences: "Điều X được sửa đổi, bổ sung
  // thành các điều X, Xa và Xb như sau:" quotes THREE separate target Điều
  // back-to-back — each new quote reopens immediately where the previous
  // one closed, with no fresh citing colon in between to re-arm
  // `pendingQuoteCitation`. Confirmed live on 02/2002/QH11 (Điều 45 revised
  // into Điều 45/45a/45b, three consecutive `"..."`/`''` quoted blocks).
  // `citingQuoteActive` stays true across the whole sequence (set once the
  // first quote opens, not cleared when that quote closes) so a line
  // starting with a fresh quote character is still recognized as another
  // target's quote — bounded by resetting on the next REAL (non-suppressed)
  // Khoản/Điểm/container, so it can't leak into unrelated later content
  // that happens to open with an unrelated quote for some other reason.
  let citingQuoteActive = false;
  // The citing document's own last opened Điều number — the recovery point
  // for an unclosed quote (see isNextOuterDieuHeading).
  let lastOuterDieuNumber: number | null = null;
  // §17 outer-grouping suppression — see GROUP_MARKER_PATTERN above. The
  // FIRST marker seen (per container scope) is left alone so its own
  // "1./2./3." list stays real structure; only the SECOND and later markers
  // — which is where the restart/collision actually happens — trigger
  // suppression. Reset at the same container boundaries as inTable/
  // quoteDepth.
  let seenGroupMarker = false;
  let inGroupSuppress = false;
  // See AMENDMENT_ANNOTATION_LINES above — one-shot lookahead, same
  // consume-then-set pattern as pendingQuoteCitation: read at the top of an
  // iteration (reflecting the previous line), set at the bottom (for the
  // next line).
  let justSawAmendmentAnnotation = false;

  const openNode = (
    nodeType: Exclude<DocumentNodeType, 'phu_luc' | 'can_cu'>,
    node: ParsedDocumentNode,
  ) => {
    const level = LEVEL[nodeType];
    while (stack.length && stack[stack.length - 1].level >= level) {
      stack.pop();
    }
    const parent = stack[stack.length - 1]?.node ?? null;
    const siblings = parent ? parent.children : roots;
    node.ordinal = dedupeOrdinal(siblings, nodeType, node.ordinal);
    if (parent) parent.children.push(node);
    else roots.push(node);
    stack.push({ node, level });
  };

  /**
   * §17 (docs/monitoring/law-index-flagged-documents.md): a container-level
   * node about to be opened whose ordinal duplicates one already used for
   * that same type signals a duplicated/re-attached block, not a genuine
   * second occurrence — confirmed live on two distinct real shapes: a short
   * "ban hành" decree whose attached "QUY ĐỊNH"/"QUY CHẾ" restarts its own
   * Điều numbering at 1 (12-CP: decree's own Điều 1-3, then a fully
   * independent attached regulation's own Điều 1-6), and a document whose
   * scraped text contains the entire document twice, verbatim, with no
   * signature block in between (364/2025/NĐ-CP: a second "Chương I / QUY
   * ĐỊNH CHUNG / Điều 1..." with identical body text follows the real Điều
   * 11). Same "suppress, don't reconstruct" trade-off as 12b/12c: rather
   * than building a second nested tree for content whose relationship to
   * the first occurrence isn't reliably inferable from a line-based parser,
   * this and everything after it folds into one flat generic-annex node
   * (reusing the existing QCVN/Biểu số mechanism).
   *
   * Điều/Chương/Phần are tracked document-wide (any nesting depth), not
   * just at root — per docs/vn-legal-document-structure.md (Điều 63 khoản
   * 1, Nghị định 78/2025/NĐ-CP: "việc đánh số các điều... bắt đầu từ Điều
   * 1", i.e. Điều numbering is one continuous sequence for the whole
   * document, never restarting at a Chương boundary) and confirmed live: a
   * document can duplicate just one inner Điều (nested inside an otherwise-
   * legitimate, non-duplicated Chương) rather than repeating from document
   * root — 02/2026/NĐ-CP's "Điều 13" appears twice within the same real
   * Chương II, which a root-only check misses entirely. Mục/Tiểu mục
   * deliberately use a narrower ROOT-ONLY check instead — Vietnamese
   * drafting convention for whether their numbering restarts per Chương
   * isn't confirmed either way in this repo's own reference doc, and
   * getting that wrong would wrongly swallow real content; same reasoning
   * extends the document-wide check to Chương itself with a small
   * acknowledged gap — a document legitimately using Phần-scoped Chương
   * numbering (Chương restarting at 1 per Phần) isn't confirmed absent
   * either, not observed in any real sample so far.
   */
  const seenDieu = new Set<string>();
  const seenChuong = new Set<string>();
  const seenPhan = new Set<string>();
  const documentWideSeen: Record<'dieu' | 'chuong' | 'phan', Set<string>> = {
    dieu: seenDieu,
    chuong: seenChuong,
    phan: seenPhan,
  };
  const wouldRestartDocumentWide = (
    nodeType: 'dieu' | 'chuong' | 'phan',
    ordinal: string,
  ): boolean => documentWideSeen[nodeType].has(ordinal);

  const wouldRestartAtRoot = (
    nodeType: 'muc' | 'tieu_muc',
    ordinal: string,
  ): boolean => {
    const wouldBeRoot = !stack.some((s) => s.level < LEVEL[nodeType]);
    return (
      wouldBeRoot &&
      roots.some((r) => r.nodeType === nodeType && r.ordinal === ordinal)
    );
  };

  /**
   * True when a khoan/diem about to be opened would collide with an
   * existing sibling under whatever parent it would actually land under
   * (mirrors the pop-then-parent logic openNode itself uses, without
   * mutating `stack`). Used by the AMENDMENT_ANNOTATION_LINES check for both
   * levels — confirmed live that the misplaced-amendment-content shape
   * happens at Điểm level too (117/2020/NĐ-CP, 115/2018/NĐ-CP,
   * 168/2024/NĐ-CP: a "b)"/"đ)"/"c)" collides the same way a Khoản does),
   * not just Khoản (47/2024/QH15).
   */
  const wouldCollideWithSibling = (
    nodeType: 'khoan' | 'diem',
    ordinal: string,
  ): boolean => {
    const level = LEVEL[nodeType];
    let depth = stack.length;
    while (depth > 0 && stack[depth - 1].level >= level) depth--;
    const parent = depth > 0 ? stack[depth - 1].node : null;
    const siblings = parent ? parent.children : roots;
    return siblings.some(
      (s) => s.nodeType === nodeType && s.ordinal === ordinal,
    );
  };

  /** Number of the last Khoản under the open Điều ("2a" counts as 2), or 0. */
  const lastKhoanOrdinal = (): number => {
    let depth = stack.length;
    while (depth > 0 && stack[depth - 1].level >= LEVEL.khoan) depth--;
    const siblings = depth > 0 ? stack[depth - 1].node.children : [];
    const last = siblings.filter((s) => s.nodeType === 'khoan').pop();
    return last ? parseInt(last.ordinal, 10) : 0;
  };

  /** Opens a Phụ lục node from an explicit PHU_LUC_PATTERN match. Returns the number of extra lines resolveHeading consumed, for the caller to advance `i` by. */
  const openPhuLucFromMatch = (
    match: RegExpMatchArray,
    lineIndex: number,
  ): number => {
    annexCounter += 1;
    const ordinal = match[2] ? romanToArabic(match[2]) : String(annexCounter);
    const label = match[2] ? `${match[1]} ${match[2]}` : match[1];
    const [heading, skip] = resolveHeading(match[3], lines, lineIndex);
    const node = newNode(
      'phu_luc',
      dedupeOrdinal(roots, 'phu_luc', ordinal),
      label,
      heading,
    );
    node.contentClass = classifyPhuLuc(heading);
    phuLucNode = node;
    phuLucRawOrdinal = ordinal;
    roots.push(node);
    return skip;
  };

  /**
   * Generic fallback for an attached văn bản that never calls itself
   * "Phụ lục" at all (see ANNEX_RESTART_PATTERN) — a QCVN technical
   * standard restating its own Quốc hiệu header, or a "Biểu số"/"Mẫu số"
   * report form. The triggering line is the annex's own title/header, real
   * content rather than filler, so it's kept as the node's first line of
   * text instead of being discarded the way a FOOTER_START_PATTERN line is.
   */
  const openGenericAnnex = (firstLine: string): void => {
    annexCounter += 1;
    const ordinal = String(annexCounter);
    const node = newNode(
      'phu_luc',
      dedupeOrdinal(roots, 'phu_luc', ordinal),
      `Phụ lục ${annexCounter}`,
      null,
    );
    node.contentClass = 'normative';
    phuLucNode = node;
    phuLucRawOrdinal = ordinal;
    roots.push(node);
    appendText(node, firstLine);
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (phuLucNode) {
      // Only the explicit "Phụ lục" pattern opens a new sibling annex from
      // here — ANNEX_RESTART_PATTERN is a one-time footer-escape trigger,
      // not re-tested once already inside an annex. Real QCVN/TCVN body
      // text repeats its own self-citation ("QCVN 01:2026/BXD do Viện...")
      // throughout, and a multi-line title block (Quốc hiệu header, then
      // "QCVN ...", then the standard's own name) would otherwise fragment
      // into several sibling nodes instead of staying one annex.
      const phuLucMatch = matchUnit(PHU_LUC_PATTERN, lines, i);
      if (phuLucMatch) {
        // A "Phụ lục N" line repeating the SAME numeral as the currently
        // open annex is a running section/page header, not a new annex —
        // confirmed live (e.g. 22/2026/NQ-CP: one phụ lục, 21 subsections,
        // each preceded by its own "Phụ lục I" header restating the same
        // numeral). Without this, one logical phụ lục fragments into dozens
        // of document_node rows all colliding on the same ltree path. A
        // DIFFERENT numeral is a genuinely new annex and still opens one.
        const candidateOrdinal = phuLucMatch[2]
          ? romanToArabic(phuLucMatch[2])
          : null;
        if (
          candidateOrdinal !== null &&
          candidateOrdinal === phuLucRawOrdinal
        ) {
          appendText(phuLucNode, line);
          continue;
        }
        i += openPhuLucFromMatch(phuLucMatch, i);
        continue;
      }
      appendText(phuLucNode, line);
      continue;
    }

    const phuLucMatch = matchUnit(PHU_LUC_PATTERN, lines, i);
    if (phuLucMatch) {
      inFooter = false;
      inTable = false;
      inHtmlTable = false;
      quoteDepth = 0;
      pendingQuoteCitation = false;
      seenGroupMarker = false;
      inGroupSuppress = false;
      justSawAmendmentAnnotation = false;
      citingQuoteActive = false;
      stack.length = 0; // Phụ lục always sits at document root, sibling to top-level Chương/Điều.
      i += openPhuLucFromMatch(phuLucMatch, i);
      continue;
    }

    if (inFooter) {
      // A <table> block can sit directly after the footer with no
      // ANNEX_RESTART_PATTERN title line between them (a document whose
      // entire remaining body IS a table — the VLM emits the block with no
      // preceding title prose). inHtmlTable then carries it to the end of
      // the document, the same acknowledged malformed-input posture as
      // §12c's unclosed quote.
      if (HTML_TABLE_OPEN.test(line)) {
        stack.length = 0;
        inHtmlTable = true;
        openGenericAnnex(line);
        continue;
      }
      if (ANNEX_RESTART_PATTERN.test(line)) {
        stack.length = 0;
        openGenericAnnex(line);
        continue;
      }
      continue; // dropped — signature/routing block, see FOOTER_START_PATTERN
    }

    // Gated on real structural content already having been opened
    // (roots/stack non-empty) — confirmed live on 16/2013/QĐ-TTg and, by
    // extension, effectively every Quyết định của Thủ tướng Chính phủ
    // (tier-5/6 evaluation, 2026-09-08): SIGNATURE_TITLE_PATTERN's "THỦ
    // TƯỚNG(\s+CHÍNH\s+PHỦ)?" alternative — meant to catch the CLOSING
    // "(signed) Thủ tướng" line above the signer's name — matches equally
    // well against the document's own LETTERHEAD line 1 ("THỦ TƯỚNG CHÍNH
    // PHỦ"), which precedes any real content. Without this gate, line 1
    // alone flips inFooter true before a single Chương/Điều is ever seen,
    // so the immediately-following Quốc hiệu line ("CỘNG HÒA XÃ HỘI CHỦ
    // NGHĨA VIỆT NAM") then matches ANNEX_RESTART_PATTERN's first
    // alternative and reopens everything — the ENTIRE real body, Chương/
    // Điều headings included — as one opaque phu_luc node's raw text,
    // which Gate 3 then rejects outright ("0 Điều node found"). Luật/Nghị
    // quyết (letterhead "QUỐC HỘI") and Nghị định (letterhead "CHÍNH PHỦ"
    // alone, no "THỦ TƯỚNG" prefix) never collide with this pattern, which
    // is why the tier-1/2 evaluation never surfaced it. A genuine closing
    // signature line can only legitimately follow real substantive
    // content, so requiring at least one structural node first cleanly
    // separates "top of document" from "true closing signature" without
    // having to enumerate every possible letterhead phrase.
    const hasOpenedStructuralContent = stack.length > 0 || roots.length > 0;

    // §6a (reference-extraction-plan.vi.md): "Căn cứ ..." lines only open/
    // extend the preamble node while nothing structural has opened yet —
    // reuses the exact same gate FOOTER_START_PATTERN/SIGNATURE_TITLE_PATTERN
    // rely on just below, for the mirror-image reason: that check identifies
    // "past the end of the document", this one identifies "before the
    // beginning of it". Without this gate, "Căn cứ" — a common word in
    // ordinary mid-document prose (confirmed in
    // docs/vn-legal-document-structure.md's own example text, "Căn cứ vào
    // nội dung bổ sung để xác định...") would repeatedly reopen/hijack this
    // block anywhere it appears in the body.
    if (canCuNode) {
      const stillCanCu = !(
        matchUnit(DIEU_KHOAN_PATTERN, lines, i) ||
        matchUnit(PHAN_CHUONG_PATTERN, lines, i) ||
        matchUnit(MUC_PATTERN, lines, i) ||
        matchUnit(TIEU_MUC_PATTERN, lines, i)
      );
      if (stillCanCu) {
        appendText(canCuNode, line);
        continue;
      }
      // A real structural heading arrived — stop extending the preamble and
      // fall through so the matching block below opens it normally.
      canCuNode = null;
    } else if (!hasOpenedStructuralContent && CAN_CU_PATTERN.test(line)) {
      // Ordinal "0" is a deliberate convention (no other node_type uses a
      // non-positive ordinal) — guarantees this node's ltree path segment
      // ("can_cu0") sorts before any Chương/Điều root, matching its real
      // position as the first content in the document. heading stays null:
      // unlike phu_luc, this block never carries a title of its own to
      // parse out (khoan/diem's same reasoning, not phan/chuong/muc/
      // tieu_muc/dieu's).
      const node = newNode('can_cu', '0', 'Căn cứ ban hành', null);
      appendText(node, line);
      canCuNode = node;
      roots.push(node);
      continue;
    }

    if (
      hasOpenedStructuralContent &&
      (FOOTER_START_PATTERN.test(line) || SIGNATURE_TITLE_PATTERN.test(line))
    ) {
      inFooter = true;
      inTable = false;
      inHtmlTable = false;
      quoteDepth = 0;
      pendingQuoteCitation = false;
      seenGroupMarker = false;
      inGroupSuppress = false;
      justSawAmendmentAnnotation = false;
      citingQuoteActive = false;
      continue;
    }

    // §12c suppression — checked before any structural pattern (including
    // Điều/Chương), since real quoted target text routinely itself contains
    // "Điều N. <heading>"-shaped lines (that's the whole failure mode this
    // fixes: the target document's own Điều/Khoản structure must stay
    // suppressed, not open real sibling nodes).
    //
    // An in-source quote that never closes used to suppress everything for
    // the rest of the document. Confirmed on 14/2022/NĐ-CP's congbao PDF: the
    // quoted replacement of the target's Điều 120 has no closing ” in the
    // source itself, and Điều 2–6 of the citing decree vanished into Điều 1
    // (flagged-documents §32). The one recovery point: a heading for the
    // citing document's NEXT Điều (last real Điều + 1, no letter suffix),
    // right after a line that ends a sentence. Quoted target text restarts
    // its own numbering, so it rarely lands on exactly that ordinal.
    if (
      quoteDepth > 0 &&
      !isNextOuterDieuHeading(line, lastOuterDieuNumber, lines[i - 1])
    ) {
      quoteDepth = updateQuoteDepth(quoteDepth, line);
      const current = stack[stack.length - 1]?.node;
      if (current) appendText(current, line);
      continue;
    }
    if (pendingQuoteCitation) {
      pendingQuoteCitation = false;
      if (startsWithOpenQuote(line)) {
        quoteDepth = updateQuoteDepth(0, line);
        citingQuoteActive = true;
        const current = stack[stack.length - 1]?.node;
        if (current) appendText(current, line);
        continue;
      }
      // Expected quote didn't materialize on the very next line — not a
      // quoted-citation shape after all, fall through to normal parsing.
    }
    // See citingQuoteActive above — a fresh quote character reopening
    // immediately where a prior quote (from the SAME multi-target citing
    // sentence) just closed, with no new citing colon in between.
    if (citingQuoteActive && startsWithOpenQuote(line)) {
      quoteDepth = updateQuoteDepth(0, line);
      const current = stack[stack.length - 1]?.node;
      if (current) appendText(current, line);
      continue;
    }

    // See AMENDMENT_ANNOTATION_LINES above — captured now (reflecting
    // whether the line just processed last iteration was the annotation),
    // consumed inside the Khoản-match block below; the new value for the
    // NEXT line is set alongside pendingQuoteCitation further down.
    const wasAfterAmendmentAnnotation = justSawAmendmentAnnotation;

    const dieuMatch = matchUnit(DIEU_KHOAN_PATTERN, lines, i);
    if (dieuMatch) {
      inTable = false;
      inHtmlTable = false;
      quoteDepth = 0;
      pendingQuoteCitation = false;
      seenGroupMarker = false;
      inGroupSuppress = false;
      justSawAmendmentAnnotation = false;
      citingQuoteActive = false;
      const ordinal = `${dieuMatch[1]}${dieuMatch[2]}`;
      if (wouldRestartDocumentWide('dieu', ordinal)) {
        stack.length = 0;
        openGenericAnnex(line);
        continue;
      }
      seenDieu.add(ordinal);
      lastOuterDieuNumber = Number(dieuMatch[1]);
      const label = `Điều ${ordinal}`;
      const [heading, skip] = resolveHeading(dieuMatch[3], lines, i);
      i += skip;
      openNode('dieu', newNode('dieu', ordinal, label, heading));
      continue;
    }

    const phanChuongMatch = matchUnit(PHAN_CHUONG_PATTERN, lines, i);
    if (phanChuongMatch) {
      inTable = false;
      inHtmlTable = false;
      quoteDepth = 0;
      pendingQuoteCitation = false;
      seenGroupMarker = false;
      inGroupSuppress = false;
      justSawAmendmentAnnotation = false;
      citingQuoteActive = false;
      const keyword = phanChuongMatch[1];
      const nodeType: 'phan' | 'chuong' = /^phần$/i.test(keyword)
        ? 'phan'
        : 'chuong';
      const ordinal = romanToArabic(phanChuongMatch[2]);
      if (wouldRestartDocumentWide(nodeType, ordinal)) {
        stack.length = 0;
        openGenericAnnex(line);
        continue;
      }
      documentWideSeen[nodeType].add(ordinal);
      const label = `${keyword} ${phanChuongMatch[2]}`;
      const [heading, skip] = resolveHeading(phanChuongMatch[3], lines, i);
      i += skip;
      openNode(nodeType, newNode(nodeType, ordinal, label, heading));
      continue;
    }

    const tieuMucMatch = matchUnit(TIEU_MUC_PATTERN, lines, i);
    if (tieuMucMatch) {
      inTable = false;
      inHtmlTable = false;
      quoteDepth = 0;
      pendingQuoteCitation = false;
      seenGroupMarker = false;
      inGroupSuppress = false;
      justSawAmendmentAnnotation = false;
      citingQuoteActive = false;
      const ordinal = tieuMucMatch[2];
      if (wouldRestartAtRoot('tieu_muc', ordinal)) {
        stack.length = 0;
        openGenericAnnex(line);
        continue;
      }
      const label = `${tieuMucMatch[1]} ${ordinal}`;
      const [heading, skip] = resolveHeading(tieuMucMatch[3], lines, i);
      i += skip;
      openNode('tieu_muc', newNode('tieu_muc', ordinal, label, heading));
      continue;
    }

    const mucMatch = matchUnit(MUC_PATTERN, lines, i);
    if (mucMatch) {
      inTable = false;
      inHtmlTable = false;
      quoteDepth = 0;
      pendingQuoteCitation = false;
      seenGroupMarker = false;
      inGroupSuppress = false;
      justSawAmendmentAnnotation = false;
      citingQuoteActive = false;
      const ordinal = mucMatch[2];
      if (wouldRestartAtRoot('muc', ordinal)) {
        stack.length = 0;
        openGenericAnnex(line);
        continue;
      }
      const label = `${mucMatch[1]} ${ordinal}`;
      const [heading, skip] = resolveHeading(mucMatch[3], lines, i);
      i += skip;
      openNode('muc', newNode('muc', ordinal, label, heading));
      continue;
    }

    // New VLM/text-processing pipeline (see HTML_TABLE_OPEN above): a real
    // <table> block is appended verbatim, line for line, to the currently-
    // open node — NOT suppressed, because unlike §12b's flattened fallback
    // this is genuine recovered structure (row/column layout) that a
    // downstream projector can still parse out of text_content. The closing
    // tag's line still counts as part of the block (appended, then the flag
    // drops) so the stored text is a complete, well-formed <table>...</table>
    // unit, not a truncated one.
    if (inHtmlTable) {
      const current = stack[stack.length - 1]?.node;
      if (current) appendText(current, line);
      if (HTML_TABLE_CLOSE.test(line)) inHtmlTable = false;
      continue;
    }
    if (HTML_TABLE_OPEN.test(line)) {
      inHtmlTable = true;
      const current = stack[stack.length - 1]?.node;
      if (current) appendText(current, line);
      continue;
    }

    // §12b suppression — a table-header line is never real Khoản/Điểm
    // content; once seen, every subsequent line is inert body text until a
    // container-level heading resets `inTable` above.
    if (inTable) {
      const current = stack[stack.length - 1]?.node;
      if (current) appendText(current, line);
      continue;
    }
    if (isTableHeader(line)) {
      inTable = true;
      const current = stack[stack.length - 1]?.node;
      if (current) appendText(current, line);
      continue;
    }

    // §17 outer-grouping suppression — see GROUP_MARKER_PATTERN above. The
    // first marker's own numbered list is left as real structure; only the
    // second (and later) marker means we've entered the collision zone.
    if (inGroupSuppress) {
      const current = stack[stack.length - 1]?.node;
      if (current) appendText(current, line);
      continue;
    }
    if (GROUP_MARKER_PATTERN.test(line)) {
      if (seenGroupMarker) {
        inGroupSuppress = true;
      } else {
        seenGroupMarker = true;
      }
      const current = stack[stack.length - 1]?.node;
      if (current) appendText(current, line);
      continue;
    }

    // A citing sentence ("<verb> ... như sau:") only actually starts
    // suppression once the very next line proves out as a quote (handled at
    // the top of the next iteration) — recording the possibility here costs
    // nothing if it doesn't pan out.
    pendingQuoteCitation = isCitingColon(line);
    justSawAmendmentAnnotation = AMENDMENT_ANNOTATION_LINES.has(line);

    const stackTopLevel = stack[stack.length - 1]?.level;

    if (
      stackTopLevel === LEVEL.dieu ||
      stackTopLevel === LEVEL.khoan ||
      // Also valid straight out of an open Điểm — a new "N." line closes
      // the current Điểm *and* its parent Khoản, opening a sibling Khoản.
      // Confirmed against real vbpl.vn output (Nghị quyết 66.10/2025/NQ-CP,
      // Điều 3): without this, a Khoản encountered after its predecessor's
      // Điểm list silently failed to match and got swallowed as trailing
      // text onto the last Điểm instead of opening as its own sibling node.
      stackTopLevel === LEVEL.diem
    ) {
      const khoanMatch = line.match(KHOAN_PATTERN);
      if (
        khoanMatch &&
        looksLikeTableFragment(line, khoanMatch[3], lastKhoanOrdinal())
      ) {
        const current = stack[stack.length - 1]?.node;
        if (current) appendText(current, line);
        continue;
      }
      if (khoanMatch) {
        const ordinal = `${khoanMatch[1]}${khoanMatch[2]}`;
        // See AMENDMENT_ANNOTATION_LINES above — only suppress when this
        // exact Khoản would actually collide with an existing sibling; a
        // correctly-placed annotated Khoản (the common case) opens
        // normally, same as if no annotation had preceded it.
        if (
          wasAfterAmendmentAnnotation &&
          wouldCollideWithSibling('khoan', ordinal)
        ) {
          const current = stack[stack.length - 1]?.node;
          if (current) appendText(current, line);
          continue;
        }
        // A real (non-suppressed) Khoản successfully opening means we've
        // moved past any citing sentence's replacement zone into genuinely
        // new content — bounds citingQuoteActive's stickiness so it can't
        // leak into later, unrelated content that happens to open with an
        // unrelated quote character.
        citingQuoteActive = false;
        const label = `Khoản ${ordinal}`;
        const node = newNode('khoan', ordinal, label, null);
        openNode('khoan', node);
        if (khoanMatch[3].trim()) appendText(node, khoanMatch[3].trim());
        continue;
      }
    }

    if (stackTopLevel === LEVEL.khoan || stackTopLevel === LEVEL.diem) {
      const diemMatch = line.match(DIEM_PATTERN);
      if (diemMatch) {
        const ordinal = diemMatch[1];
        // See AMENDMENT_ANNOTATION_LINES above and the same check on Khoản —
        // confirmed live this same misplaced-amendment-content shape also
        // happens at Điểm level (117/2020/NĐ-CP, 115/2018/NĐ-CP,
        // 168/2024/NĐ-CP), not just Khoản (47/2024/QH15).
        if (
          wasAfterAmendmentAnnotation &&
          wouldCollideWithSibling('diem', ordinal)
        ) {
          const current = stack[stack.length - 1]?.node;
          if (current) appendText(current, line);
          continue;
        }
        const label = `Điểm ${ordinal}`;
        const node = newNode('diem', ordinal, label, null);
        openNode('diem', node);
        if (diemMatch[2].trim()) appendText(node, diemMatch[2].trim());
        continue;
      }
    }

    const current = stack[stack.length - 1]?.node;
    if (current) appendText(current, line);
    // Lines before any structural marker is opened (rare — vbpl.vn's Nội
    // dung tab normally starts directly with a Chương/Điều) have nowhere
    // to attach and are dropped.
  }

  reclaimDDiacriticCollisions(roots);
  return roots;
}
