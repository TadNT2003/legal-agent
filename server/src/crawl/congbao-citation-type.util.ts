// Pure helpers for CongbaoDiscoveryService — deriving a congbao.chinhphu.vn
// category-listing slug from a bare citation string, per
// docs/proposal/congbao-source-evaluation.md's "Citation -> document URL
// lookup" section. No DI, mirrors document-node.parser.ts's/vbpl.parser.ts's
// pure-function convention.

export interface CongbaoTypeCandidate {
  slug: string;
  typeLabel: string;
}

/**
 * Returns an ORDERED list of category candidates to try, not a single
 * guess — order matters within a citation's own branch (specific before
 * generic: TTLT before bare TT, etc., mirroring law-tier-classifier.ts's own
 * "more specific type before its generic superset" convention).
 *
 * Quốc-hội-issued citations (`{number}/{year}/QH{term}`) carry no type
 * marker at all — Luật, Nghị quyết, and (rarely) Pháp lệnh are all
 * indistinguishable from the citation string alone. Rather than treating
 * this as "unrecognized -> not found" (safe, but means congbao — strictly
 * better full text, real relations, no OCR — is never even tried for the
 * single most important document tier), this returns all three candidates
 * in priority order. Safe to do because a wrong category guess only ever
 * costs extra requests, never a wrong match — CongbaoDiscoveryService's
 * final step always requires an exact citation-string match on the
 * resolved category's own pages before returning a URL.
 *
 * A genuinely unrecognized format returns `[]` — not found, zero requests
 * spent, no guessing.
 *
 * FIRST-DRAFT regexes, scoped to this project's tiers 1-9 (mirrors
 * law-tier-classifier.ts's own scope) — validate against real citation data
 * before relying on this at scale.
 */
export function resolveCongbaoTypeCandidates(
  citation: string,
): CongbaoTypeCandidate[] {
  if (/TTLT/i.test(citation)) {
    return [{ slug: 'thong-tu-lien-tich-l5', typeLabel: 'Thông tư liên tịch' }];
  }
  if (/\bN[ĐD]-CP\b/i.test(citation)) {
    return [{ slug: 'nghi-dinh-l1', typeLabel: 'Nghị định' }];
  }
  if (/\bQ[ĐD]-/i.test(citation)) {
    return [{ slug: 'quyet-dinh-l2', typeLabel: 'Quyết định' }];
  }
  if (/\bPL-UBTVQH\d*\b/i.test(citation)) {
    return [{ slug: 'phap-lenh-l14', typeLabel: 'Pháp lệnh' }];
  }
  if (/\bCT-/i.test(citation)) {
    return [{ slug: 'chi-thi-l4', typeLabel: 'Chỉ thị' }];
  }
  if (/\bTT-/i.test(citation)) {
    return [{ slug: 'thong-tu-l3', typeLabel: 'Thông tư' }];
  }
  if (/\bNQ-/i.test(citation)) {
    return [{ slug: 'nghi-quyet-l6', typeLabel: 'Nghị quyết' }];
  }
  if (/\bL-CTN\b/i.test(citation)) {
    return [{ slug: 'lenh-l12', typeLabel: 'Lệnh' }];
  }

  // Ambiguous: see this function's own doc comment on why trying all 3, in
  // priority order, is the right call here specifically (unlike a genuinely
  // unrecognized format below).
  if (/\/QH\d+$/i.test(citation)) {
    return [
      { slug: 'luat-l13', typeLabel: 'Luật (ambiguous Quốc hội citation)' },
      {
        slug: 'nghi-quyet-l6',
        typeLabel: 'Nghị quyết (ambiguous Quốc hội citation)',
      },
      {
        slug: 'phap-lenh-l14',
        typeLabel: 'Pháp lệnh (ambiguous Quốc hội citation, rare)',
      },
    ];
  }

  return [];
}

/**
 * "{number}/{year}/{TYPE}" -> year; `null` for ad-hoc-numbered citations
 * with no embedded year (e.g. "93/QĐ-BCĐPTCNBD") — matches
 * congbao-source-evaluation.md's dedup-keys section.
 */
export function extractCitationYear(citation: string): number | null {
  const match = citation.match(/^\d+\/(\d{4})\//);
  return match ? Number(match[1]) : null;
}

/**
 * Loose "is this citation-shaped, not free text" check, used by
 * FallbackSearchService's narrower 3-way condition — deliberately more
 * permissive than document.repository.ts's own CITATION_RE (which requires
 * a 4-digit year and would wrongly exclude ad-hoc-numbered citations like
 * "93/QĐ-BCĐPTCNBD").
 */
export function looksLikeCitation(text: string): boolean {
  return /^\d+[/-]/.test(text.trim());
}
