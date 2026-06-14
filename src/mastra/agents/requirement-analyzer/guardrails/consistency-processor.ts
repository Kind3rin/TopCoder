/**
 * Result Consistency Guardrail (Major Requirement #4) — runtime adapter.
 *
 * Determinism at the source (temperature 0 + fixed seed in `providers/ollama.ts`)
 * removes sampling jitter, but a model can still emit a conclusion whose stated
 * verdict and coverage score disagree on band (e.g. `Verdict: COVERED` with
 * `Coverage Score: 0.4`). Such a conclusion is non-reproducible: a later run
 * could round the score the other way and flip the derived verdict.
 *
 * On the conclusion step this guardrail parses the verdict + score and, when
 * they are inconsistent, aborts with `args.abort(feedback, { retry: true })`
 * naming the canonical (verdict, score) the report should converge on — so the
 * same requirement + same codebase yields the same result every run. The pure
 * decision lives in `consistency.ts:evaluateConsistency`.
 */

import type {
  ProcessOutputStepArgs,
  Processor,
  ProcessorMessageResult,
} from '@mastra/core/processors';
import { tcAILogger } from '../../../../utils/logger';
import type { ConsistencyGuardrailConfig } from './types';
import { consistencyConfig } from './config';
import { parseVerdict } from './verdict';
import { evaluateConsistency } from './consistency';
import { isConclusionStep } from './step-utils';

export class ResultConsistencyGuardrail implements Processor {
  id = 'result-consistency-guardrail';

  private readonly config: ConsistencyGuardrailConfig;

  constructor(config: Partial<ConsistencyGuardrailConfig> = {}) {
    this.config = { ...consistencyConfig, ...config };
  }

  processOutputStep(args: ProcessOutputStepArgs): ProcessorMessageResult {
    const text = args.text ?? '';
    if (!isConclusionStep(text, args.toolCalls)) return args.messageList;

    const parsed = parseVerdict(text);
    const evaluation = evaluateConsistency(parsed, this.config);
    if (!evaluation.shouldNormalize) return args.messageList;

    // Bounded retries: accept the conclusion rather than loop forever.
    if (args.retryCount >= this.config.maxRetries) {
      tcAILogger.warn(
        `[${this.id}] Accepting inconsistent verdict/score after ${args.retryCount} retries`,
        { verdict: parsed.verdict, score: parsed.score },
      );
      return args.messageList;
    }

    const { verdict, score } = evaluation.canonical;
    const feedback = [
      'GUARDRAIL: Your verdict and coverage score are inconsistent, which makes the result non-reproducible.',
      `  - Stated verdict: ${parsed.verdict.toUpperCase()}; stated score: ${parsed.score}`,
      `  - For this verdict the score must fall in its band. Use a canonical score of ${score.toFixed(2)} (verdict ${verdict.toUpperCase()}).`,
      'Re-emit the COMPLETE report with the verdict and the coverage score in agreement (COVERED ≥ 0.70, PARTIAL 0.30–0.69, MISSING < 0.30).',
    ].join('\n');

    tcAILogger.warn(`[${this.id}] Inconsistent verdict/score — requesting retry`, {
      reportedVerdict: parsed.verdict,
      reportedScore: parsed.score,
      canonicalVerdict: verdict,
      canonicalScore: score,
    });
    args.abort(feedback, { retry: true });
    return args.messageList;
  }
}
