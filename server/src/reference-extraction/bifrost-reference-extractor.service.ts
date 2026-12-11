import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import type OpenAI from 'openai';
import type { ChatCompletionCreateParamsNonStreaming } from 'openai/resources/chat/completions';
import { referenceExtractionConfig } from './reference-extraction.config';
import { buildReferenceExtractionPrompt } from './reference-extraction.prompt';
import {
  LlmResponseParseError,
  parseLlmResponse,
} from './reference-extraction.parser';
import type {
  ExtractedReferenceCandidate,
  LlmReferenceExtractor,
  ReferenceExtractionUnitType,
} from './llm-reference-extractor';

export const BIFROST_CLIENT = Symbol('BIFROST_CLIENT');

/**
 * Same Bifrost/Qwen "none" reasoning-effort escape hatch as agent-bot's
 * agentService.ts — see that file's own comment for the full rationale.
 * Re-declared here rather than shared: this project's existing posture is
 * that model-specific tuning like this stays local to each consumer, not
 * centralized (docs/plan/reference-extraction-plan.vi.md §2).
 */
const REASONING_EFFORT_NONE = 'none' as unknown as NonNullable<
  ChatCompletionCreateParamsNonStreaming['reasoning_effort']
>;

// "Ngắn" per §2 — arbitrary, adjustable; a chat completion here is a
// few-second call, not document-processor's minutes-long VLM job, so this
// doesn't need that service's 5s/10s two-tier backoff.
const RETRY_DELAY_MS = 500;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * The real LlmReferenceExtractor implementation — one chat completion per
 * call, doing both extraction and classification (§2). Single-tier retry,
 * in-process (§2 — no BullMQ queue like document-processor's handoff: a
 * completion here takes seconds, and every call site already wraps this in
 * its own try/catch).
 */
@Injectable()
export class BifrostReferenceExtractorService implements LlmReferenceExtractor {
  private readonly logger = new Logger(BifrostReferenceExtractorService.name);

  constructor(
    @Inject(BIFROST_CLIENT) private readonly client: OpenAI,
    @Inject(referenceExtractionConfig.KEY)
    private readonly config: ConfigType<typeof referenceExtractionConfig>,
  ) {}

  async extractCandidates(
    labeledText: string,
    unitType: ReferenceExtractionUnitType,
  ): Promise<ExtractedReferenceCandidate[]> {
    let lastError: unknown;
    let retryAfterParseError = false;

    for (let attempt = 1; attempt <= this.config.maxRetries; attempt++) {
      const prompt = buildReferenceExtractionPrompt(
        labeledText,
        unitType,
        retryAfterParseError,
      );
      try {
        const response = await this.client.chat.completions.create({
          model: this.config.llmModel,
          messages: [{ role: 'user', content: prompt }],
          reasoning_effort: REASONING_EFFORT_NONE,
        });
        const content = response.choices[0]?.message?.content ?? '';
        const { candidates, rejected } = parseLlmResponse(content);
        for (const { reason, value } of rejected) {
          this.logger.warn(
            `Dropped a malformed reference candidate (${reason}): ${JSON.stringify(value).slice(0, 300)}`,
          );
        }
        return candidates;
      } catch (error) {
        lastError = error;
        retryAfterParseError = error instanceof LlmResponseParseError;
        this.logger.warn(
          `Reference extraction attempt ${attempt}/${this.config.maxRetries} failed` +
            (retryAfterParseError ? ' (parse error)' : ' (call error)') +
            `: ${error instanceof Error ? error.message : String(error)}`,
        );
        if (attempt < this.config.maxRetries) await sleep(RETRY_DELAY_MS);
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new Error('Reference extraction failed after all retries');
  }
}
