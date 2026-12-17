/**
 * One JSON Lines entry in log/stage-a-events.jsonl (see pipeline-log.config.ts)
 * — the shared, source-agnostic record every Stage A gate/reject/error logs
 * through, per docs/proposal/scraping-pipeline-stage-a-design.md. `runId` is
 * the correlator across lines belonging to the same citation-sync attempt
 * (a single call today; the full cascade orchestrator in a later phase),
 * not a file-per-run split — this file accumulates across every run.
 */
export type PipelineLogStage =
  'gate0' | 'gate1' | 'gate2' | 'gate3' | 'document-processor';

export type PipelineLogOutcome =
  'skipped' | 'not_found' | 'fallback_triggered' | 'rejected' | 'error' | 'ok';

export interface PipelineLogEvent {
  timestamp: string;
  citation: string;
  title: string;
  source: string;
  stage: PipelineLogStage;
  outcome: PipelineLogOutcome;
  reason: string | null;
  runId: string;
}
