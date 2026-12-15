/**
 * Spellings of one citation that name the same document, for lookups by
 * citation. Stored citations are kept exactly as their source wrote them —
 * congbao.chinhphu.vn's "4/2023/NĐ-CP" and "15/2011/UBTVQH12" are the numbers
 * the documents themselves print ("Số: 4/2023/NĐ-CP"), while other documents
 * citing them, vanban.chinhphu.vn and the LLM write "04/2023/NĐ-CP" and
 * "15/2011/PL-UBTVQH12" (flagged-documents §35). Rewriting the stored value
 * would replace an authentic spelling with a guessed one, so lookups match
 * across spellings instead.
 *
 * Pure, DI-free.
 */

export interface CitationVariant {
  citation: string;
  /**
   * Set on a variant that only adds or drops `PL-` before `UBTVQH{term}`.
   * Year-bearing Nghị quyết of UBTVQH are numbered `N/YYYY/UBTVQH{term}` too,
   * so a bare stored citation reached this way only counts if that document
   * is a Pháp lệnh.
   */
  phapLenhOnly: boolean;
}

const NUMBERED = /^(\d+)(\/.+)$/;
const YEAR_UBTVQH = /^(\/\d{4}\/)(PL-)?(UBTVQH\d+)$/i;

/** "4" and "04" for "4" or "04"; the number unchanged otherwise. */
function numberSpellings(number: string): string[] {
  const bare = number.replace(/^0+(?=\d)/, '');
  const spellings = new Set([number, bare]);
  if (bare.length === 1) spellings.add(`0${bare}`);
  return [...spellings];
}

/** The suffix as written, then the TTg/TTG case variant. */
function caseSpellings(rest: string): string[] {
  const spellings = new Set([rest]);
  if (/-TTg\b/.test(rest)) spellings.add(rest.replace(/-TTg\b/, '-TTG'));
  if (/-TTG\b/.test(rest)) spellings.add(rest.replace(/-TTG\b/, '-TTg'));
  return [...spellings];
}

/**
 * Every equivalent spelling of `citation`, the citation itself (NFC, trimmed)
 * first. Callers that find several stored rows should prefer the earliest
 * variant. A citation not shaped `{number}/…` (e.g. "Không số") yields only
 * itself.
 */
export function citationVariants(citation: string): CitationVariant[] {
  const exact = citation.trim().normalize('NFC');
  const match = exact.match(NUMBERED);
  if (!match) return [{ citation: exact, phapLenhOnly: false }];

  const [, number, rest] = match;
  const suffixes: CitationVariant[] = caseSpellings(rest).map((s) => ({
    citation: s,
    phapLenhOnly: false,
  }));
  const ubtvqh = rest.match(YEAR_UBTVQH);
  if (ubtvqh) {
    const [, year, pl, body] = ubtvqh;
    suffixes.push({
      citation: pl ? `${year}${body}` : `${year}PL-${body}`,
      phapLenhOnly: true,
    });
  }

  const seen = new Set<string>();
  const variants: CitationVariant[] = [];
  for (const suffix of suffixes) {
    for (const n of numberSpellings(number)) {
      const candidate = `${n}${suffix.citation}`;
      if (seen.has(candidate)) continue;
      seen.add(candidate);
      variants.push({ citation: candidate, phapLenhOnly: suffix.phapLenhOnly });
    }
  }
  return variants;
}

/**
 * Picks the row matching the earliest variant, skipping a `phapLenhOnly`
 * match whose document isn't a Pháp lệnh. `rows` are the stored rows whose
 * citation is any of `variants`.
 */
export function pickEquivalentCitationRow<
  T extends { citationId: string; documentType: string },
>(variants: CitationVariant[], rows: T[]): T | null {
  for (const variant of variants) {
    const row = rows.find((r) => r.citationId === variant.citation);
    if (!row) continue;
    if (variant.phapLenhOnly && row.documentType !== 'Pháp lệnh') continue;
    return row;
  }
  return null;
}
