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
}

export interface NormalizedLegalText {
  /** The normalized text, one trimmed non-blank line per `\n`. */
  text: string;
  /** The same text split into lines — what the node parser consumes. */
  lines: string[];
  applied: LegalTextNormalizationCounts;
}

export function normalizeLegalText(fullText: string): NormalizedLegalText {
  const quotes = correctDoubledApostropheQuotes(fullText);
  const nfc = quotes.text.normalize('NFC');

  const rawLines = nfc.split(/\r?\n/).map((l) => l.trim());
  const nonBlank = rawLines.filter((l) => l.length > 0);
  const joined = joinWrappedReferences(nonBlank);

  return {
    text: joined.lines.join('\n'),
    lines: joined.lines,
    applied: {
      doubledApostropheQuotes: quotes.count,
      nfcNormalized: nfc === quotes.text ? 0 : 1,
      blankLinesDropped: rawLines.length - nonBlank.length,
      wrappedReferencesJoined: joined.count,
    },
  };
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

/** Rejoins each wrapped inline "Điều N …" (or Chương/Mục/Phụ lục) cross-reference onto the line it was broken from — see WRAPPED_REFERENCE_LINE. */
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
      WRAPPED_REFERENCE_LINE.test(line) &&
      DANGLING_REFERENCE_TAIL.test(previous)
    ) {
      joined[joined.length - 1] = `${previous} ${line}`;
      count++;
      continue;
    }
    joined.push(line);
  }
  return { lines: joined, count };
}
