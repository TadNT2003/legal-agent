/**
 * Matching a reference's bare document name (Stage C's `targetTitle`, given
 * when the text names a document without its số hiệu) against stored
 * titles. Replaces a Fuse.js fuzzy match that linked whatever stored title
 * came closest, even when the named document wasn't in the corpus at all:
 * "Luật Đầu tư công" resolved to Luật Các công cụ chuyển nhượng, and
 * "Điều 23 Nghị định này" to an unrelated Nghị định (flagged-documents §40).
 * A wrong link is worse than a dangling one, so this only matches when the
 * document type and the name are the same, and the year too when one is given.
 *
 * Pure, DI-free.
 */
import { foldDiacritics } from '../utils/text-normalize.util';

/** Folded type names, longest first so "nghi quyet lien tich" wins over "nghi quyet". */
const TYPE_KEYS = [
  'nghi quyet lien tich',
  'thong tu lien tich',
  'hien phap',
  'bo luat',
  'phap lenh',
  'nghi dinh',
  'nghi quyet',
  'thong tu',
  'quyet dinh',
  'chi thi',
  'luat',
  'lenh',
] as const;

export type TitleTypeKey = (typeof TYPE_KEYS)[number];

export type ParsedReferenceTitle =
  /** "Nghị định này", "Luật này": the citing document itself. */
  | { kind: 'self' }
  /** Not a document name this matcher can trust ("pháp luật về thuế", a bare "Nghị định"). */
  | { kind: 'unmatchable' }
  | { kind: 'named'; typeKey: TitleTypeKey; name: string; year: number | null };

/** Folded, lower-case, punctuation turned into spaces, whitespace collapsed. */
export function foldTitle(text: string): string {
  return foldDiacritics(text.normalize('NFC'))
    .toLowerCase()
    .replace(/[^a-z0-9/\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function leadingTypeKey(folded: string): TitleTypeKey | null {
  return (
    TYPE_KEYS.find((key) => folded === key || folded.startsWith(`${key} `)) ??
    null
  );
}

/** Drops "số 12/2020/QH14" (or a bare number) right after the type name. */
function dropNumber(rest: string): string {
  return rest.replace(/^so\s+\S+\s*/, '');
}

const DATE_PHRASE =
  /(?:^|\s)(?:ngay\s+\d{1,2}\s+thang\s+\d{1,2}\s+)?nam\s+((?:19|20)\d{2})(?:\s|$)/;
const TRAILING_YEAR = /\s((?:19|20)\d{2})$/;

/**
 * Parses a referenced document's name: its type, the name after the type
 * ("Luật Tổ chức Chính phủ ngày 19 tháng 6 năm 2015" → `luat`,
 * "to chuc chinh phu", 2015), or `self`/`unmatchable`.
 */
export function parseReferenceTitle(title: string): ParsedReferenceTitle {
  let folded = foldTitle(title).replace(/^can cu\s+/, '');
  const typeKey = leadingTypeKey(folded);
  if (!typeKey) return { kind: 'unmatchable' };

  folded = dropNumber(folded.slice(typeKey.length).trim());
  if (/^(nay|tren|do|noi tren|neu tren|hien hanh)(\s|$)/.test(folded)) {
    return { kind: 'self' };
  }

  let year: number | null = null;
  const date = DATE_PHRASE.exec(folded);
  if (date) {
    year = Number(date[1]);
    folded = folded.slice(0, date.index).trim();
  } else {
    const trailing = TRAILING_YEAR.exec(folded);
    if (trailing) {
      year = Number(trailing[1]);
      folded = folded.slice(0, trailing.index).trim();
    }
  }
  // "… của Quốc hội", "… của Chính phủ": the issuer, not part of the name.
  folded = folded
    .replace(
      /\s+cua\s+(quoc hoi|chinh phu|thu tuong chinh phu|uy ban thuong vu quoc hoi)$/,
      '',
    )
    .trim();

  if (folded.length === 0) return { kind: 'unmatchable' };
  return { kind: 'named', typeKey, name: folded, year };
}

/** Type names that may stand for each other: "Bộ luật Dân sự" is often written "Luật Dân sự". */
function typeGroup(typeKey: TitleTypeKey): TitleTypeKey[] {
  if (typeKey === 'luat' || typeKey === 'bo luat') return ['luat', 'bo luat'];
  return [typeKey];
}

/** Whether a stored `document_type` belongs to the parsed type. */
export function documentTypeMatches(
  documentType: string,
  typeKey: TitleTypeKey,
): boolean {
  return typeGroup(typeKey).includes(foldTitle(documentType) as TitleTypeKey);
}

/**
 * The name part of a stored title, comparable with `parseReferenceTitle`'s
 * `name`. Handles congbao's "Luật số 20/2023/QH15 luật Giao dịch điện tử.",
 * "Nghị định số 23/2019/NĐ-CP về hoạt động triển lãm." and
 * vanban.chinhphu.vn's type-less "Về kiểm tra và xử lý văn bản …".
 */
export function storedTitleName(title: string): string {
  let folded = foldTitle(title);
  const typeKey = leadingTypeKey(folded);
  if (typeKey) {
    folded = dropNumber(folded.slice(typeKey.length).trim());
    // congbao repeats the type in lower case: "Luật số … luật Đường sắt".
    const repeated = leadingTypeKey(folded);
    if (repeated && typeGroup(typeKey).includes(repeated)) {
      folded = folded.slice(repeated.length).trim();
    }
  }
  return folded;
}

export interface TitleMatchCandidate {
  id: string;
  title: string;
  documentType: string;
  /** ISO date, `YYYY-MM-DD`. */
  enactedDate: string;
}

/**
 * The one candidate whose type and name equal the parsed title's, and whose
 * year equals the given year. Two or more candidates without a year to tell
 * them apart (several editions of one Luật) are ambiguous: null.
 */
export function pickTitleMatch(
  parsed: Extract<ParsedReferenceTitle, { kind: 'named' }>,
  candidates: TitleMatchCandidate[],
): string | null {
  const matches = candidates.filter(
    (c) =>
      documentTypeMatches(c.documentType, parsed.typeKey) &&
      storedTitleName(c.title) === parsed.name &&
      (parsed.year === null ||
        Number(c.enactedDate.slice(0, 4)) === parsed.year),
  );
  return matches.length === 1 ? matches[0].id : null;
}

/**
 * The longest word of the name, for a SQL ILIKE pre-filter on the accented
 * `title` column. Taken from the original (accented) title, since the stored
 * column keeps its accents; null when no word of the name is long enough.
 */
export function titleKeyword(title: string, parsedName: string): string | null {
  const nameWords = new Set(parsedName.split(' '));
  const words = title
    .normalize('NFC')
    .split(/[\s,.;:()"“”]+/)
    .filter((w) => w.length >= 3 && nameWords.has(foldTitle(w)));
  if (words.length === 0) return null;
  return words.reduce((a, b) => (b.length > a.length ? b : a));
}
