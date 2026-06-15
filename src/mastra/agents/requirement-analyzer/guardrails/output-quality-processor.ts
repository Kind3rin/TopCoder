/**
 * Output Quality Verification Guardrail (Major Requirement #3).
 *
 * Validates the agent's final report against the expected analysis schema:
 * required sections present and non-empty, an explicit verdict + coverage
 * score, a minimum amount of traceable evidence, and internal consistency
 * (e.g. a COVERED verdict that admits "no evidence" is rejected). On failure it
 * requests a retry with field-level, actionable feedback.
 *
 * This complements the lighter `OutputQualityProcessor` (empty-response only).
 *
 * Key config (all in guardrails/config.ts, env-overridable):
 *  - `minEvidencePerFinding` — minimum traceable evidence items required to
 *    back a POSITIVE finding. Default **2** (env `OQ_MIN_EVIDENCE_PER_FINDING`):
 *    one citation can be a fluke, two is the smallest set that corroborates.
 *  - `minEvidenceItems` — minimum evidence overall (default 1).
 *  - `minQualityScore` / `qualityThresholds` — blended and per-dimension floors.
 *
 * Retry mechanism: this is an output-STEP processor that fires only on the
 * conclusion step. When the report is unsafe it calls `args.abort(feedback,
 * { retry: true })`, which discards the step and re-runs it with the feedback
 * appended — the model self-corrects instead of returning a bad report. Retries
 * are bounded by `maxStructureRetries` (default 1, env `OQ_MAX_STRUCTURE_RETRIES`)
 * and by the agent-level `maxProcessorRetries`; once exhausted the report is
 * accepted as-is (logged) so a run can never dead-loop.
 */

import type {
  ProcessOutputStepArgs,
  Processor,
  ProcessorMessageResult,
} from '@mastra/core/processors';
import { tcAILogger } from '../../../../utils/logger';
import type { OutputQualityGuardrailConfig } from './types';
import { outputQualityConfig } from './config';
import { validateReportStructure } from './report-schema';
import { isConclusionStep } from './step-utils';

export class OutputQualityVerificationGuardrail implements Processor {
  id = 'output-quality-verification-guardrail';

  private readonly config: OutputQualityGuardrailConfig;

  constructor(config: Partial<OutputQualityGuardrailConfig> = {}) {
    this.config = { ...outputQualityConfig, ...config };
  }

  processOutputStep(args: ProcessOutputStepArgs): ProcessorMessageResult {
    try {
      return this.evaluate(args);
    } catch (err) {
      // Fail-open: never let a guardrail error abort the analysis step.
      tcAILogger.error(`[${this.id}] Unexpected error — passing step through`, {
        error: err instanceof Error ? err.message : String(err),
      });
      return args.messageList;
    }
  }

  private evaluate(args: ProcessOutputStepArgs): ProcessorMessageResult {
    const text = args.text ?? '';
    if (!isConclusionStep(text, args.toolCalls)) return args.messageList;

    const validation = validateReportStructure(
      text,
      this.config.requiredSections,
      this.config.minEvidenceItems,
      this.config.minEvidencePerFinding,
    );

    const blockingErrors = validation.issues.filter((i) => i.severity === 'error');
    const failsQuality = validation.qualityScore < this.config.minQualityScore;
    // Per-dimension thresholds (spec REQ3: qualityThresholds). Completeness is
    // the section ratio; evidence is normalized against minEvidencePerFinding;
    // clarity requires both a verdict and a score.
    const t = this.config.qualityThresholds;
    const completeness = this.config.requiredSections.length
      ? validation.sectionsPresent.length / this.config.requiredSections.length
      : 1;
    const evidenceRatio =
      this.config.minEvidencePerFinding > 0
        ? Math.min(1, validation.evidenceCount / this.config.minEvidencePerFinding)
        : 1;
    const clarity = (validation.hasVerdict ? 0.5 : 0) + (validation.hasScore ? 0.5 : 0);
    const failsDimension =
      completeness < t.minCompleteness ||
      evidenceRatio < t.minEvidence ||
      clarity < t.minClarity;
    const needsRetry = blockingErrors.length > 0 || failsQuality || failsDimension;

    if (!needsRetry) return args.messageList;

    if (args.retryCount >= this.config.maxStructureRetries) {
      tcAILogger.warn(
        `[${this.id}] Accepting low-quality report after ${args.retryCount} retries`,
        {
          qualityScore: validation.qualityScore,
          sectionsMissing: validation.sectionsMissing,
        },
      );
      return args.messageList;
    }

    const feedback = this.buildFeedback(validation);
    tcAILogger.warn(`[${this.id}] Report failed quality validation — requesting retry`, {
      qualityScore: validation.qualityScore,
      sectionsMissing: validation.sectionsMissing,
      schemaValid: validation.schemaValid,
    });
    args.abort(feedback, { retry: true });
    return args.messageList;
  }

  private buildFeedback(validation: ReturnType<typeof validateReportStructure>): string {
    const lines = [
      `GUARDRAIL: Your report does not yet meet the required output quality (score ${validation.qualityScore.toFixed(2)}).`,
      'Fix the following before finalizing:',
      ...validation.issues.map(
        (i) => `  - [${i.severity}] ${i.field}: ${i.message} ${i.suggestion}`,
      ),
      '',
      'Re-emit the COMPLETE report following the required template, filling every section.',
    ];
    return lines.join('\n');
  }
}
