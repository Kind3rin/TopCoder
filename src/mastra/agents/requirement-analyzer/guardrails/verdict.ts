/**
 * Parsing and normalization of the analyzer's coverage verdict.
 *
 * The analyzer emits a Markdown report; these helpers extract a canonical
 * verdict + score so the guardrails (and the Result Consistency guardrail) can
 * reason about the conclusion deterministically.
 */

import type { ParsedVerdict, Verdict } from './types';

const VERDICT_TOKENS: Record<string, Verdict> = {
  covered: 'covered',
  implemented: 'covered',
  complete: 'covered',
  fully: 'covered',
  partial: 'partial',
  incomplete: 'partial',
  missing: 'missing',
  'not found': 'missing',
  'not implemented': 'missing',
  absent: 'missing',
};

/** Map a 0..1 coverage score to a canonical verdict using the spec thresholds. */
export function scoreToVerdict(score: number): Verdict {
  if (score >= 0.7) return 'covered';
  if (score >= 0.3) return 'partial';
  return 'missing';
}

/** Extract the "Overall Coverage Score" value, or null when not present. */
export function parseCoverageScore(report: string): number | null {
  // Match "Overall Coverage Score: 0.75", "Coverage Score:** 0.4", etc.
  const m = report.match(/coverage score[:*\s]*([01](?:\.\d+)?|0?\.\d+)/i);
  if (m) {
    const n = Number.parseFloat(m[1]);
    if (Number.isFinite(n)) return clamp01(n);
  }
  // Fallback: a "Verdict ... (score 0.x)" style mention.
  const m2 = report.match(/score[:\s]+([01](?:\.\d+)?|0?\.\d+)/i);
  if (m2) {
    const n = Number.parseFloat(m2[1]);
    if (Number.isFinite(n)) return clamp01(n);
  }
  return null;
}

/** Extract the explicit verdict token, or null when not present. */
function parseVerdictToken(report: string): Verdict | null {
  const m = report.match(
    /verdict[:*\s]*\**\s*(COVERED|PARTIAL|MISSING|IMPLEMENTED|NOT\s+IMPLEMENTED|NOT\s+FOUND)/i,
  );
  if (m) {
    const key = m[1].toLowerCase().replace(/\s+/g, ' ');
    return VERDICT_TOKENS[key] ?? null;
  }
  return null;
}

function extractJustification(report: string): string {
  const m = report.match(/justification[:*\s]*\**\s*\n?([\s\S]{0,400}?)(?:\n\s*\n|\n#|\n###|$)/i);
  return m ? m[1].replace(/\s+/g, ' ').trim() : '';
}

/**
 * Parse a verdict + score from a report. When the explicit verdict token and
 * the score disagree, the explicit token wins (it is the agent's stated
 * conclusion); the score is still returned for diagnostics.
 */
export function parseVerdict(report: string): ParsedVerdict {
  const token = parseVerdictToken(report);
  const score = parseCoverageScore(report);
  const justification = extractJustification(report);

  if (token) {
    return { verdict: token, score, justification, explicit: true };
  }
  if (score !== null) {
    return { verdict: scoreToVerdict(score), score, justification, explicit: false };
  }
  return { verdict: 'unknown', score: null, justification, explicit: false };
}

/** A "negative" conclusion is one that reports the requirement as not (fully) met. */
export function isNegativeConclusion(
  parsed: ParsedVerdict,
  negativeScoreThreshold: number,
): boolean {
  if (parsed.verdict === 'missing') return true;
  if (parsed.verdict === 'partial') return true;
  if (parsed.score !== null && parsed.score <= negativeScoreThreshold) return true;
  return false;
}

/** A "positive" conclusion claims the requirement is implemented/covered. */
export function isPositiveConclusion(parsed: ParsedVerdict): boolean {
  if (parsed.verdict === 'covered') return true;
  if (parsed.verdict === 'partial' && parsed.score !== null && parsed.score >= 0.5) return true;
  return false;
}

/** Round a score to a fixed quantum for run-to-run stability. */
export function quantizeScore(score: number, quantum: number): number {
  if (quantum <= 0) return clamp01(score);
  const q = Math.round(clamp01(score) / quantum) * quantum;
  // Avoid floating point noise (e.g. 0.30000000000000004).
  return Math.round(q * 1e6) / 1e6;
}

/**
 * Whether two coverage scores agree within an absolute tolerance.
 *
 * Used by the Result Consistency guardrail to compare the score of a fresh run
 * against the score remembered from a previous run of the SAME requirement. The
 * scores are clamped to [0,1] first, then compared by absolute difference, so
 * e.g. `scoresAgree(0.72, 0.75, 0.1) === true`. The tolerance is configurable
 * via `consistencyConfig.scoreTolerance` (env `CONSISTENCY_SCORE_TOLERANCE`,
 * default 0.1) — values within it are treated as the same verdict, so small
 * model jitter does not count as an inconsistency.
 */
export function scoresAgree(a: number, b: number, tolerance: number): boolean {
  return Math.abs(clamp01(a) - clamp01(b)) <= tolerance;
}

function clamp01(n: number): number {
  return Math.min(1, Math.max(0, n));
}
