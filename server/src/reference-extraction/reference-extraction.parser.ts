import type {
  ExtractedChangeType,
  ExtractedReferenceCandidate,
  ExtractedReferenceType,
  SourceLocator,
  TargetNodeLocator,
} from './llm-reference-extractor';

/**
 * Thrown only by parseLlmResponse, never by anything else in this file —
 * lets the caller (bifrost-reference-extractor.service.ts) distinguish a
 * malformed-response retry (append the format reminder, §2) from a
 * network/API-level retry (don't).
 */
export class LlmResponseParseError extends Error {}

const CODE_FENCE_PATTERN = /^```(?:json)?\s*([\s\S]*?)\s*```$/i;

function stripCodeFence(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(CODE_FENCE_PATTERN);
  return match ? match[1].trim() : trimmed;
}

/**
 * Every balanced top-level `[...]` span in `text`, in order — string-aware,
 * so a `]` or `[` inside a quoted rawText never unbalances the scan. Spans
 * that aren't valid JSON are returned too; the caller decides.
 */
function topLevelArraySpans(text: string): string[] {
  const spans: string[] = [];
  let depth = 0;
  let start = -1;
  let inString = false;
  let escaped = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (depth > 0 && ch === '"') {
      inString = true;
    } else if (ch === '[' || (depth > 0 && ch === '{')) {
      if (depth === 0) start = i;
      depth++;
    } else if (depth > 0 && (ch === ']' || ch === '}')) {
      depth--;
      if (depth === 0) spans.push(text.slice(start, i + 1));
    }
  }
  return spans;
}

/**
 * Fallback for a response the plain parse rejected: the model wrapped valid
 * JSON in something — a code fence with text after the closing ```, an
 * unclosed or closing-only fence, or a second array/remark on the lines
 * after the first array (both seen in the 2026-12-11 test-stack load).
 * Concatenates every top-level array that parses; null if none does.
 */
function salvageJsonArrays(raw: string): unknown[] | null {
  let found = false;
  const items: unknown[] = [];
  for (const span of topLevelArraySpans(raw)) {
    try {
      const parsed: unknown = JSON.parse(span);
      if (Array.isArray(parsed)) {
        found = true;
        items.push(...(parsed as unknown[]));
      }
    } catch {
      // prose that happens to contain brackets — skip it
    }
  }
  return found ? items : null;
}

const EXTRACTED_REFERENCE_TYPES: ReadonlySet<string> =
  new Set<ExtractedReferenceType>([
    'cites',
    'amends',
    'repeals',
    'corrects',
    'implements',
    'guides',
    'has_basis',
    'explains',
    'promulgates',
    'consolidates',
  ]);

const EXTRACTED_CHANGE_TYPES: ReadonlySet<string> =
  new Set<ExtractedChangeType>([
    'replace',
    'suspend_execution',
    'suspend_effect',
  ]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nonBlankStringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

/**
 * One Điều/Khoản/Điểm ordinal of a locator, as the string the node tree is
 * keyed on. The model sometimes writes a numeric ordinal as a JSON number
 * ({"khoan": 2}), which reached DocumentNodeRepository's ordinal sanitizer
 * unchecked and failed the insert with "ordinal.replace is not a function"
 * (§29) — coerced here instead; anything else that isn't a non-blank string
 * becomes null.
 */
function locatorOrdinalOrNull(value: unknown): string | null {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0) {
    return String(value);
  }
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function toSourceLocator(value: unknown): SourceLocator | null {
  if (!isPlainObject(value)) return null;
  const khoan = locatorOrdinalOrNull(value.khoan);
  if (khoan === null) return null;
  return { khoan, diem: locatorOrdinalOrNull(value.diem) };
}

function toTargetNodeLocator(value: unknown): TargetNodeLocator | null {
  if (!isPlainObject(value)) return null;
  const locator = {
    dieu: locatorOrdinalOrNull(value.dieu),
    khoan: locatorOrdinalOrNull(value.khoan),
    diem: locatorOrdinalOrNull(value.diem),
  };
  return locator.dieu === null &&
    locator.khoan === null &&
    locator.diem === null
    ? null
    : locator;
}

/**
 * Checks one raw array item against what persistence needs. Returns the
 * normalized candidate, or the reason it can't be written: a missing or
 * unknown referenceType, a blank rawText (both NOT NULL columns) or an
 * unknown changeType (a Postgres enum) would otherwise fail at INSERT time
 * and surface only as a truncated "Failed query" warning. Optional fields
 * of the wrong type are normalized to null, not rejected.
 */
function validateCandidate(
  value: unknown,
): ExtractedReferenceCandidate | string {
  if (!isPlainObject(value)) return 'not a JSON object';

  const { referenceType, rawText } = value;
  if (
    typeof referenceType !== 'string' ||
    !EXTRACTED_REFERENCE_TYPES.has(referenceType)
  ) {
    return `invalid referenceType ${JSON.stringify(referenceType ?? null)}`;
  }
  if (typeof rawText !== 'string' || rawText.trim() === '') {
    return 'missing rawText';
  }
  const changeType = value.changeType ?? null;
  if (
    changeType !== null &&
    (typeof changeType !== 'string' || !EXTRACTED_CHANGE_TYPES.has(changeType))
  ) {
    return `invalid changeType ${JSON.stringify(changeType)}`;
  }

  return {
    rawText,
    sourceLocator: toSourceLocator(value.sourceLocator),
    targetCitation: nonBlankStringOrNull(value.targetCitation),
    targetTitle: nonBlankStringOrNull(value.targetTitle),
    targetNodeLocator: toTargetNodeLocator(value.targetNodeLocator),
    referenceType: referenceType as ExtractedReferenceType,
    changeType: changeType as ExtractedChangeType | null,
    confidence:
      typeof value.confidence === 'number' && Number.isFinite(value.confidence)
        ? value.confidence
        : null,
  };
}

export interface RejectedCandidate {
  reason: string;
  value: unknown;
}

export interface ParsedLlmResponse {
  candidates: ExtractedReferenceCandidate[];
  /** Items dropped by per-candidate validation — for the caller to log. */
  rejected: RejectedCandidate[];
}

/**
 * Defensively strips a Markdown code fence the model might wrap its JSON
 * answer in despite the prompt's explicit "không bọc trong code fence"
 * instruction — response_format JSON mode isn't used with this Bifrost
 * deployment (§2), so this is the whole safety net. If that plain parse
 * fails, salvages any top-level JSON arrays from the surrounding text
 * (salvageJsonArrays). Throws LlmResponseParseError only when no JSON array
 * can be recovered at all — the caller retries with a format reminder.
 *
 * Individual items are then validated (validateCandidate): a malformed item
 * is dropped into `rejected` rather than failing the whole response, since
 * the rest of the array is usually fine and a retry would re-extract the
 * whole unit.
 */
export function parseLlmResponse(raw: string): ParsedLlmResponse {
  let items: unknown[] | null = null;
  let parseError: unknown;
  try {
    const parsed: unknown = JSON.parse(stripCodeFence(raw));
    if (!Array.isArray(parsed)) {
      throw new LlmResponseParseError('LLM response is not a JSON array');
    }
    items = parsed;
  } catch (error) {
    parseError = error;
    items = salvageJsonArrays(raw);
  }

  if (items === null) {
    if (parseError instanceof LlmResponseParseError) throw parseError;
    throw new LlmResponseParseError(
      `LLM response is not valid JSON: ${parseError instanceof Error ? parseError.message : String(parseError)}`,
    );
  }

  const candidates: ExtractedReferenceCandidate[] = [];
  const rejected: RejectedCandidate[] = [];
  for (const item of items) {
    const result = validateCandidate(item);
    if (typeof result === 'string')
      rejected.push({ reason: result, value: item });
    else candidates.push(result);
  }
  return { candidates, rejected };
}

function candidateDedupeKey(c: ExtractedReferenceCandidate): string {
  return JSON.stringify([
    c.rawText,
    c.sourceLocator?.khoan ?? null,
    c.sourceLocator?.diem ?? null,
    c.targetCitation,
    c.targetTitle,
    c.referenceType,
    c.changeType,
  ]);
}

/**
 * Drops exact-duplicate candidates before they ever reach persistence. The
 * real DB-level dedup key (source_document_id, source_node_id,
 * target_document_id, target_node_id, reference_type, change_type — §4)
 * isn't fully knowable this early (target_document_id/target_node_id are
 * only resolved later, against Postgres, §3) — this is a cheaper, earlier
 * pass on the fields already available right after parsing: the same
 * rawText from the same sourceLocator making the same target/type claim is
 * never two genuinely different references from a single LLM response.
 */
export function dedupeCandidates(
  candidates: ExtractedReferenceCandidate[],
): ExtractedReferenceCandidate[] {
  const seen = new Set<string>();
  const result: ExtractedReferenceCandidate[] = [];
  for (const candidate of candidates) {
    const key = candidateDedupeKey(candidate);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(candidate);
  }
  return result;
}
