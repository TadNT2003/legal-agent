import type { ExtractedReferenceCandidate } from './llm-reference-extractor';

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
 * Defensively strips a Markdown code fence the model might wrap its JSON
 * answer in despite the prompt's explicit "không bọc trong code fence"
 * instruction — response_format JSON mode isn't used with this Bifrost
 * deployment (§2), so this is the whole safety net. Throws
 * LlmResponseParseError on anything that isn't a JSON array; does not
 * validate individual candidate fields beyond that — a malformed individual
 * candidate is a resolution-time concern (§3), not a parse-time one.
 */
export function parseLlmResponse(raw: string): ExtractedReferenceCandidate[] {
  const stripped = stripCodeFence(raw);

  let parsed: unknown;
  try {
    parsed = JSON.parse(stripped);
  } catch (error) {
    throw new LlmResponseParseError(
      `LLM response is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  if (!Array.isArray(parsed)) {
    throw new LlmResponseParseError('LLM response is not a JSON array');
  }

  return parsed as ExtractedReferenceCandidate[];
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
