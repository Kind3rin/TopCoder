/**
 * Result Consistency Guardrail (Major Requirement #4).
 *
 * Goal: the same requirement + same codebase yields the same coverage score
 * within a configurable tolerance across repeated runs.
 *
 * Two complementary mechanisms:
 *  1. Determinism at the source — the model is configured with temperature 0
 *     and a fixed seed (see `providers/ollama.ts`), removing sampling jitter.
 *  2. Score canonicalization — minor wording/score drift is absorbed by
 *     quantizing the coverage score to a fixed grid and deriving a stable
 *     verdict, so two near-identical runs collapse to the identical result.
 *
 * This module hosts the pure, unit-tested canonicalization used by the scoring
 * layer and by consistency tests.
 */

import type { ConsistencyGuardrailConfig, ParsedVerdict, Verdict } from './types';
import { consistencyConfig } from './config';
import { quantizeScore, scoresAgree, scoreToVerdict } from './verdict';
import { tcAILogger } from '../../../../utils/logger';

export interface CanonicalResult {
  verdict: Verdict;
  score: number;
}

/** The outcome of checking a parsed conclusion for reproducible scoring. */
export interface ConsistencyEvaluation {
  /** The stable (verdict, score) the report should converge on. */
  canonical: CanonicalResult;
  /** The score as written in the report (null when none was stated). */
  reportedScore: number | null;
  /**
   * True when the report's own verdict and score disagree on band (e.g. a
   * COVERED verdict with score 0.4), which makes the run non-reproducible and
   * warrants a corrective retry.
   */
  verdictScoreMismatch: boolean;
  /** True when the reported score is not on the canonical quantum grid. */
  scoreNotQuantized: boolean;
  /** True when a corrective retry should be requested. */
  shouldNormalize: boolean;
}

/**
 * Canonicalize a parsed verdict into a stable (verdict, score) pair. When an
 * explicit verdict and a score are both present but disagree on band, the
 * explicit verdict is kept and the score is clamped into that verdict's band so
 * the pair is internally consistent and reproducible.
 */
export function canonicalizeResult(
  parsed: ParsedVerdict,
  config: ConsistencyGuardrailConfig = consistencyConfig,
): CanonicalResult {
  const rawScore = parsed.score ?? defaultScoreForVerdict(parsed.verdict);
  const quantized = quantizeScore(rawScore, config.scoreQuantum);

  if (parsed.explicit && parsed.verdict !== 'unknown') {
    return { verdict: parsed.verdict, score: clampToBand(parsed.verdict, quantized) };
  }
  return { verdict: scoreToVerdict(quantized), score: quantized };
}

/**
 * Evaluate a parsed conclusion for run-to-run reproducibility. A conclusion is
 * non-reproducible (and should be corrected via retry) when its stated verdict
 * and score disagree on band — the same input could otherwise round either way
 * on a later run. The returned `canonical` is the stable pair the report should
 * state. An off-grid score alone is not a hard failure (it is recorded for
 * diagnostics), so the guardrail never over-triggers on benign rounding.
 */
export function evaluateConsistency(
  parsed: ParsedVerdict,
  config: ConsistencyGuardrailConfig = consistencyConfig,
): ConsistencyEvaluation {
  const canonical = canonicalizeResult(parsed, config);
  const reportedScore = parsed.score;

  // Only an explicit verdict can "disagree" with its score; without one we just
  // derive the verdict from the score, so there is nothing to reconcile.
  const verdictScoreMismatch =
    parsed.explicit &&
    parsed.verdict !== 'unknown' &&
    reportedScore !== null &&
    scoreToVerdict(quantizeScore(reportedScore, config.scoreQuantum)) !== parsed.verdict;

  const scoreNotQuantized =
    reportedScore !== null &&
    Math.abs(quantizeScore(reportedScore, config.scoreQuantum) - reportedScore) > 1e-9;

  return {
    canonical,
    reportedScore,
    verdictScoreMismatch,
    scoreNotQuantized,
    shouldNormalize: verdictScoreMismatch,
  };
}

/**
 * Whether two runs are consistent: same verdict AND scores within
 * `config.scoreTolerance` (see `scoresAgree`). This is the cross-run comparison
 * the Result Consistency guardrail performs between a fresh run and a previous
 * run of the same requirement. The decision is logged for observability.
 */
export function resultsAreConsistent(
  a: CanonicalResult,
  b: CanonicalResult,
  config: ConsistencyGuardrailConfig = consistencyConfig,
): boolean {
  const consistent =
    a.verdict === b.verdict && scoresAgree(a.score, b.score, config.scoreTolerance);
  if (!consistent) {
    tcAILogger.warn('[consistency] Cross-run result drift detected', {
      previous: a,
      current: b,
      scoreTolerance: config.scoreTolerance,
      scoreDelta: Math.abs(a.score - b.score),
    });
  }
  return consistent;
}

function defaultScoreForVerdict(verdict: Verdict): number {
  switch (verdict) {
    case 'covered':
      return 0.85;
    case 'partial':
      return 0.5;
    case 'missing':
      return 0.1;
    default:
      return 0;
  }
}

/** Clamp a score into the band implied by an explicit verdict. */
function clampToBand(verdict: Verdict, score: number): number {
  switch (verdict) {
    case 'covered':
      return Math.max(0.7, score);
    case 'partial':
      return Math.min(0.69, Math.max(0.3, score));
    case 'missing':
      return Math.min(0.29, score);
    default:
      return score;
  }
}
