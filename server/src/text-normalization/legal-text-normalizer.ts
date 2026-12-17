// The preprocessing step between a source's raw text and the document_node
// parser: every source's `fullText` — vbpl.vn's Nội dung tab, congbao's
// PDF/DOCX extraction, vanban.chinhphu.vn's Stage B OCR output — reaches
// parseDocumentBody, and parseDocumentBody runs it through here first.
//
// Pure functions, no DI/IO. Every step must be idempotent:
// normalizeLegalText(normalizeLegalText(x).text) must equal
// normalizeLegalText(x), so text that is normalized before it is stored can
// still be passed through the parser (which normalizes again) unchanged.
//
// Each step reports how many times it changed something (`applied`), so a
// caller can log what was done to a given document.

export interface LegalTextNormalizationCounts {
  /** `''` corrected to `"` (see correctDoubledApostropheQuotes). */
  doubledApostropheQuotes: number;
  /** 1 when the text was not already Unicode NFC, else 0. */
  nfcNormalized: number;
  /** Blank or whitespace-only lines dropped. */
  blankLinesDropped: number;
  /** Wrapped inline cross-references rejoined (see joinWrappedReferences). */
  wrappedReferencesJoined: number;
  /** congbao "CÔNG BÁO/Số …" page-header lines removed (`congbao-pdf` only). */
  congbaoRunningHeadersStripped: number;
  /** Printed line-wraps rejoined (see reflowHardWrappedLines; `congbao-pdf` only). */
  hardWrapsReflowed: number;
}

/**
 * Which source-specific steps run on top of the common ones.
 * - `default`: what the node parser applies to every source's text.
 * - `congbao-pdf`: text taken straight from congbao's PDF text layer, which
 *   keeps the printed page's running header and line-wraps — so headers are
 *   stripped and wraps are rejoined, the way Stage B's VLM prompt already
 *   asks for on OCR'd text.
 */
export const LEGAL_TEXT_NORMALIZATION_PROFILES = [
  'default',
  'congbao-pdf',
] as const;
export type LegalTextNormalizationProfile =
  (typeof LEGAL_TEXT_NORMALIZATION_PROFILES)[number];

export function isLegalTextNormalizationProfile(
  value: unknown,
): value is LegalTextNormalizationProfile {
  return (LEGAL_TEXT_NORMALIZATION_PROFILES as readonly unknown[]).includes(
    value,
  );
}

/**
 * How a source's text was normalized before it was stored — kept with the
 * document (raw_source.originalText + raw_source.textNormalization) so the
 * same profile can be re-applied to the original text when the rules
 * change, without re-scraping (POST /sync/text/renormalize).
 */
export interface StoredTextNormalization {
  profile: LegalTextNormalizationProfile;
  /** The text exactly as extracted from the source, before the profile ran. */
  originalText: string;
  applied: LegalTextNormalizationCounts;
}

export interface NormalizedLegalText {
  /** The normalized text, one trimmed non-blank line per `\n`. */
  text: string;
  /** The same text split into lines — what the node parser consumes. */
  lines: string[];
  applied: LegalTextNormalizationCounts;
}

export function normalizeLegalText(
  fullText: string,
  profile: LegalTextNormalizationProfile = 'default',
): NormalizedLegalText {
  const quotes = correctDoubledApostropheQuotes(fullText);
  const nfc = quotes.text.normalize('NFC');

  const rawLines = nfc.split(/\r?\n/).map((l) => l.trim());
  const headers =
    profile === 'congbao-pdf'
      ? stripCongbaoRunningHeaders(rawLines)
      : { lines: rawLines, count: 0 };
  const nonBlank = headers.lines.filter((l) => l.length > 0);
  const joined = joinWrappedReferences(nonBlank);
  const reflowed =
    profile === 'congbao-pdf'
      ? reflowHardWrappedLines(joined.lines)
      : { lines: joined.lines, count: 0 };

  return {
    text: reflowed.lines.join('\n'),
    lines: reflowed.lines,
    applied: {
      doubledApostropheQuotes: quotes.count,
      nfcNormalized: nfc === quotes.text ? 0 : 1,
      blankLinesDropped: headers.lines.length - nonBlank.length,
      wrappedReferencesJoined: joined.count,
      congbaoRunningHeadersStripped: headers.count,
      hardWrapsReflowed: reflowed.count,
    },
  };
}

/**
 * congbao's own PDF pages carry an injected running header/footer —
 * confirmed live on every sampled page: "CÔNG BÁO/Số 631 + 632/Ngày
 * 30-6-2014" paired with a page number, on *either* side depending on
 * whether the page is an odd/even folio ("...Ngày 30-6-2014 \t3" on page 1,
 * "4 \tCÔNG BÁO/Số 631 + 632/Ngày 30-6-2014" on page 2). Left in, it
 * scatters through the middle of continuous Điều/Khoản/Điểm text once pages
 * are concatenated. The 2011 archive spells it "CÔNG BÁO/Số 171 + 172 ngày
 * 05-4-2011" (space, lower-case "ngày"); found live 2026-12-12 on
 * 19/2011/NĐ-CP, where 27 header lines had leaked into the text.
 */
const CONGBAO_PDF_RUNNING_HEADER =
  /^\s*\d*\s*CÔNG\s+BÁO\/Số\s+.+?(?:\/|\s)\s*[Nn]gày\s+[\d-]+\s*\d*\s*$/u;

export function stripCongbaoRunningHeaders(lines: string[]): {
  lines: string[];
  count: number;
} {
  const kept = lines.filter((line) => !CONGBAO_PDF_RUNNING_HEADER.test(line));
  return { lines: kept, count: lines.length - kept.length };
}

// A source-data quirk: some documents close a §12c quoted block with a
// doubled straight apostrophe ('') instead of any recognized quote character
// — confirmed on 02/2002/QH11 (opens with a normal straight " at "được sửa
// đổi, bổ sung như sau:", but the closing mark at the end of the quoted
// passage is '' throughout, 27 times, 0 curly quotes anywhere in the
// document). The parser's `updateQuoteDepth` only tracks "/"/" — teaching it
// a 4th, source-typo-specific closing glyph would make quote-tracking's own
// logic responsible for a fact about this one site's data entry rather than
// about quoting conventions in general. Correcting it in the text (matching
// the opening style already used in the same document — straight " open,
// straight " close) fixes it with no re-scrape needed.
function correctDoubledApostropheQuotes(text: string): {
  text: string;
  count: number;
} {
  let count = 0;
  const corrected = text.replace(/''/g, () => {
    count++;
    return '"';
  });
  return { text: corrected, count };
}

// NFC (normalizeLegalText above), §16 (docs/monitoring/
// law-index-flagged-documents.md): some documents' scraped fullText is
// Unicode NFD (combining marks decomposed, e.g. "ề" = U+0065 U+0302 U+0300)
// rather than NFC (precomposed, single codepoint). Every Vietnamese-diacritic
// literal in the parser's patterns — "Điều", "Chương", "Nơi nhận", etc. — is
// NFC, so an NFD line silently fails every match despite being visually and
// semantically identical text: a whole Điều/Chương heading goes unrecognized
// and its content is absorbed into whatever node was previously open.
// Confirmed live on 368/2025/NĐ-CP ("Điều 6." heading, byte-inspected as NFD,
// never matched DIEU_KHOAN_PATTERN). Normalizing here — rather than in
// vbpl-client.service.ts at scrape time — fixes both already-stored documents
// (re-parseable from document.raw_source.fullText with no re-scrape) and any
// future scrape.

// §31 (docs/monitoring/law-index-flagged-documents.md): text extracted from a
// PDF (congbao.chinhphu.vn) keeps the printed page's hard line breaks, so an
// inline cross-reference that wraps lands at the start of a line — "…quy định
// tại khoản 3" / "Điều 3 Nghị định này hoặc…" — and the parser's
// DIEU_KHOAN_PATTERN, whose separator is optional, reads it as a heading. An
// already-seen ordinal then trips wouldRestartDocumentWide and swallows every
// later Điều into a generic annex (70/2015/NĐ-CP: 28 Điều → 3). A wrapped
// reference is recognisable from the previous line, which stops mid-phrase on
// a word that can only be followed by its target ("tại", "theo", "của",
// "các", or a "khoản/điểm <ordinal list>" locator). A real heading never
// follows such a line, and keeps its own separator ("Điều 3."), so only
// separator-less "Điều N <text>" / "Điều N," / "Điều N;" lines are rejoined.
// The same wrap hits "Phụ lục 3 Nghị định này…", which PHU_LUC_PATTERN would
// open as a spurious annex (46/2012/NĐ-CP), and in principle "Chương
// II"/"Mục 2".
const WRAPPED_REFERENCE_LINE =
  /^(?:Điều|Chương|Mục|Phụ\s+lục)\s+[0-9IVXLCDM]+[a-zđ]?(?:\s+[^\s.:]|\s*[,;])/iu;
const DANGLING_REFERENCE_TAIL =
  /(?:^|\s)(?:tại|theo|của|các|(?:khoản|điểm)\s+[0-9a-zđ]+(?:\s*(?:,|và|hoặc|đến)\s*[0-9a-zđ]+)*)$/iu;

// §36 (docs/monitoring/law-index-flagged-documents.md): the same wrap inside an
// enumerated list — "…quy định tại Điều 26, / Điều 27, Điều 28 hoặc Điều 29 của
// Luật này …", "…Điều 13; / Điều 14; …", "…tại Mục 4 / Chương III Nghị định
// này", "…theo Mẫu số 01 / Phụ lục I của Nghị định này" — leaves a previous
// line that ends on a list separator or a number, not on one of
// DANGLING_REFERENCE_TAIL's words, so §31's rule misses it. Read as a
// heading, a backwards Điều/Chương number folds the rest of the document
// into a generic annex, and a Phụ lục line swallows every later Điều.
// What decides it is the line itself, in context:
// - the keyword in lower case ("phụ lục của báo cáo …") is never a heading;
// - nor is a unit number followed by `,` `;` `)` `]` ("Điều 13; Điều 14");
// - a lower-case word after the number ("Điều 13 và Điều 14", "Chương IV
//   theo thẩm quyền") is not either: a heading's title starts upper-case.
//   Phụ lục is the exception — "Phụ lục ban hành kèm theo …" can be a real
//   annex title — so there it also needs a previous line that stops
//   mid-sentence (see endsMidSentence);
// - an upper-case word after the number with no "."/":" separator is
//   ambiguous: a legal title is capitalised ("Điều 36 Nghị định này",
//   "Chương III Nghị định này") but so is a dot-less heading ("Điều 38 Thẩm
//   quyền xử phạt …"). It is a reference only when the previous line stops
//   mid-sentence, and never when the rest is all upper-case (a Chương/Phụ
//   lục title such as "Chương II QUY ĐỊNH CHUNG").
// Measured on the test-stack corpus (175 documents): of the 110
// separator-less "Điều N" lines, 97 have punctuation or lower case after the
// number and none is a heading; of the 7 upper-case ones, the single real
// heading is the one whose previous line ends a sentence. All 23 "Phụ lục"
// lines with a lower-case rest were references ("…theo Mẫu số 08 / Phụ lục
// I ban hành kèm theo Nghị định này"). Shared with the parser
// (document-node.parser.ts) so the two never disagree about what is a heading.
const UNIT_REFERENCE_LINES = [
  /^Điều\s+\d+[a-zđ]?(?![\p{L}\p{N}])(.*)$/iu,
  /^(?:Chương|Phần|Mục|Tiểu\s+mục)\s+(?:[IVXLCDM]+|\d+)(?![\p{L}\p{N}])(.*)$/iu,
];
// A Phụ lục ordinal can carry a letter: "Phụ lục IIa", "Phụ lục IB",
// "Phụ lục III-A" — without it, "Phụ lục IIb. Bản vẽ hoàn công" loses its
// "." separator to the ordinal and reads as a capitalised reference.
const PHU_LUC_REFERENCE_LINE =
  /^Phụ\s+lục(?:\s+(?:[IVXLCDM]+|\d+)(?:-?[A-Za-zđ])?)?(?![\p{L}\p{N}])(.*)$/iu;
const HEADING_CAN_FOLLOW = /(?:[.:!?]["”’')\]]*|\))$/u;
// A heading line on its own ("Chương II", "Mục 2", "Điều 5.") ends in an
// ordinal too, but what follows it is its title or first unit, not a
// continued sentence.
const BARE_UNIT_HEADING_LINE =
  /^(?:Điều|Chương|Phần|Mục|Tiểu\s+mục|Phụ\s+lục)\s+(?:[IVXLCDM]+|\d+)[a-zđ]?[.:]?$/iu;

/**
 * True when `previous` stops mid-sentence, so the line after it continues the
 * sentence rather than starting a heading: it doesn't end with . : ! ? or a
 * closing parenthesis, isn't all upper-case (a heading) or a bare unit
 * heading ("Mục 2"), has no tab (a flattened table row), and its last word
 * ends with "," ";", is a roman numeral or single capital letter, or starts
 * with a lower-case letter or a digit ("…Điều 14,", "…Phần A", "…tại Mục 4",
 * "…có thuộc"). Any other word starting upper-case is not enough: a signer's
 * name ("Trần Hồng Hà") ends the body right before a real Phụ lục heading.
 */
export function endsMidSentence(previous: string | undefined): boolean {
  const text = previous?.trim();
  if (!text) return false;
  if (HEADING_CAN_FOLLOW.test(text)) return false;
  if (isAllUpperCase(text) || text.includes('\t')) return false;
  if (BARE_UNIT_HEADING_LINE.test(text)) return false;
  const lastWord = text.slice(text.search(/\S+$/u));
  if (/[,;]$/u.test(lastWord)) return true;
  // A locator's own ordinal: "…tại Mục IV và Mục V Phần A", "…mục I".
  if (/^(?:[IVXLCDM]+|[A-ZĐ])$/u.test(lastWord)) return true;
  return /^[\p{Ll}\p{N}]/u.test(lastWord);
}

/**
 * True when a line that starts like a Điều/Chương/Phần/Mục/Tiểu mục/Phụ lục
 * heading is a wrapped inline cross-reference instead — see the comment
 * above. `previous` is the line before it, if any.
 */
export function isInlineUnitReference(
  line: string,
  previous: string | undefined,
): boolean {
  const phuLuc = line.match(PHU_LUC_REFERENCE_LINE);
  const match =
    phuLuc ?? UNIT_REFERENCE_LINES.map((re) => line.match(re)).find(Boolean);
  if (!match) return false;
  if (startsLowerCase(line)) return true;
  const rest = match[1];
  if (/^\s*[,;)\]]/u.test(rest)) return true;
  if (/^\s+\p{Ll}/u.test(rest))
    return phuLuc ? endsMidSentence(previous) : true;
  // "Phụ lục IIA (đối với tổ chức) ban hành kèm theo …" after "…Mẫu số 13";
  // a real heading can carry its "(Kèm theo …)" on the same line.
  if (phuLuc && /^\s*\(/u.test(rest)) return endsMidSentence(previous);
  if (/^\s+\p{Lu}/u.test(rest)) {
    if (isAllUpperCase(rest)) return false;
    return endsMidSentence(previous);
  }
  return false;
}

/**
 * Rejoins each wrapped inline "Điều N …" (or Chương/Mục/Phụ lục)
 * cross-reference onto the line it was broken from — see
 * WRAPPED_REFERENCE_LINE (§31) and isInlineUnitReference (§36). An
 * isInlineUnitReference line is only joined when the previous line stops
 * mid-sentence; otherwise it stays on its own line (the parser still won't
 * read it as a heading), since joining it would run two paragraphs together.
 */
export function joinWrappedReferences(lines: string[]): {
  lines: string[];
  count: number;
} {
  const joined: string[] = [];
  let count = 0;
  for (const line of lines) {
    const previous = joined[joined.length - 1];
    if (
      previous !== undefined &&
      ((WRAPPED_REFERENCE_LINE.test(line) &&
        DANGLING_REFERENCE_TAIL.test(previous)) ||
        (isInlineUnitReference(line, previous) && endsMidSentence(previous)))
    ) {
      joined[joined.length - 1] = `${previous} ${line}`;
      count++;
      continue;
    }
    joined.push(line);
  }
  return { lines: joined, count };
}

// congbao's PDF text layer keeps the printed page's line-wraps: one output
// line per printed line (~85 characters), not per paragraph. Stage B's VLM
// prompt asks for those wraps to be undone on OCR'd text; text taken
// straight from congbao's PDF never goes through Stage B, so the same thing
// is done here, deterministically and conservatively — joining two real
// paragraphs is worse than leaving a wrap in, so a line is only joined onto
// the previous one when nothing suggests a real break:
// - the previous line does not end a sentence/clause (. ; : ! ?, optionally
//   followed by a closing quote or parenthesis — "./." included);
// - the line does not start a unit (Điều/Chương/Phần/Mục/Tiểu mục/Phụ lục,
//   a Khoản "1." / "1)" / "1 -", an Điểm "a)", a bullet, a quotation that
//   opens an amendment block, "Căn cứ"/"Theo đề nghị", "Nơi nhận", a
//   signature-block prefix, an HTML table tag, a bare page number, or a
//   "______" rule line);
// - neither line contains a tab: the PDF text layer writes one between
//   columns (the two-column letterhead, "Mẫu số 01 \tĐơn …" annex lists) and
//   between the words of a fully-justified line, and the parser reads most
//   tabbed lines as a flattened table row (looksLikeTableFragment; §39 lets
//   only a strict "next Khoản" shape through) — joined
//   onto a Khoản's first line, it turned the whole Khoản into inert text
//   (172/2025/NĐ-CP Điều 29 khoản 2, 653/2019/UBTVQH14 Điều 3 khoản 3);
// - neither line is all upper-case (headings, the national motto block,
//   signature titles);
// - a heading line (Điều/Chương/… above) only absorbs a following line that
//   starts in lower case — the rest of a wrapped heading — never the first
//   line of its body.
// Only the body is reflowed: from the first "Căn cứ" line or structural
// heading (the letterhead/title block above it is left as-is) up to the
// first Phụ lục heading (annexes are mostly forms and tables, whose
// line-per-cell text must not be run together).
const UNIT_HEADING_LINE =
  /^(?:Điều|Chương|Phần|Mục|Tiểu\s+mục)\s+[0-9IVXLCDM]+[a-zđ]?\b/iu;
const PHU_LUC_LINE = /^Phụ\s+lục\b/iu;
const BODY_START_LINE =
  /^(?:Căn\s+cứ\b|(?:Điều|Chương|Phần)\s+[0-9IVXLCDM]+)/iu;
const UNIT_START_LINE = new RegExp(
  [
    /^\d{1,3}[a-zđ]?(?:[.)]|\s*-)(?:\s|$)/u.source, // Khoản: "1.", "1)", "2- …"
    /^[a-zđ]\)/u.source, // Điểm: "a)", "đ)"
    /^[-–+•*]\s/u.source, // bullet
    /^["“”‘’']/u.source, // quoted amendment block
    /^(?:Căn\s+cứ|Theo\s+đề\s+nghị|Nơi\s+nhận)\b/u.source,
    /^(?:TM|KT|TL|TUQ|Q)\.\s/u.source, // signature block
    /^<\/?[a-z]/iu.source, // HTML table tag
    /^\d+$/u.source, // bare page number
    /^[_\-–=.*\s]+$/u.source, // rule line ("________")
  ].join('|'),
  'iu',
);
const SENTENCE_END = /[.;:!?]["”’')\]]*$/u;

function isAllUpperCase(line: string): boolean {
  return /\p{L}/u.test(line) && line === line.toLocaleUpperCase('vi');
}

function startsLowerCase(line: string): boolean {
  const first = line.match(/\p{L}/u)?.[0];
  return first !== undefined && first !== first.toLocaleUpperCase('vi');
}

function continuesPreviousLine(previous: string, line: string): boolean {
  if (SENTENCE_END.test(previous)) return false;
  if (/^\d+$/u.test(previous) || /^[_\-–=.*\s]+$/u.test(previous)) {
    return false;
  }
  if (previous.includes('\t') || line.includes('\t')) return false;
  if (PHU_LUC_LINE.test(line) || UNIT_HEADING_LINE.test(line)) return false;
  if (UNIT_START_LINE.test(line)) return false;
  if (isAllUpperCase(previous) || isAllUpperCase(line)) return false;
  if (UNIT_HEADING_LINE.test(previous)) return startsLowerCase(line);
  return true;
}

export function reflowHardWrappedLines(lines: string[]): {
  lines: string[];
  count: number;
} {
  const out: string[] = [];
  let count = 0;
  let inBody = false;
  let inAnnex = false;
  for (const line of lines) {
    if (!inBody && BODY_START_LINE.test(line)) inBody = true;
    if (inBody && PHU_LUC_LINE.test(line)) inAnnex = true;
    const previous = out[out.length - 1];
    if (
      inBody &&
      !inAnnex &&
      previous !== undefined &&
      continuesPreviousLine(previous, line)
    ) {
      out[out.length - 1] = `${previous} ${line}`;
      count++;
      continue;
    }
    out.push(line);
  }
  return { lines: out, count };
}
