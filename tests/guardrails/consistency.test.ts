import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canonicalizeResult,
  evaluateConsistency,
  resultsAreConsistent,
} from '../../src/mastra/agents/requirement-analyzer/guardrails/consistency.ts';
import { parseVerdict } from '../../src/mastra/agents/requirement-analyzer/guardrails/verdict.ts';

test('canonicalizeResult quantizes the score and keeps the explicit verdict', () => {
  const r = canonicalizeResult(parseVerdict('Verdict: COVERED\nOverall Coverage Score: 0.83'));
  assert.equal(r.verdict, 'covered');
  assert.equal(r.score, 0.85); // snapped to 0.05 grid
});

test('canonicalizeResult clamps a score into the explicit verdict band', () => {
  // Explicit COVERED but a stray low score -> clamped up into the covered band.
  const r = canonicalizeResult(parseVerdict('Verdict: COVERED\nScore: 0.4'));
  assert.equal(r.verdict, 'covered');
  assert.ok(r.score >= 0.7);
});

test('scores within the same quantum bucket collapse to one value', () => {
  const a = canonicalizeResult(parseVerdict('Verdict: PARTIAL\nOverall Coverage Score: 0.61'));
  const b = canonicalizeResult(parseVerdict('Verdict: PARTIAL\nOverall Coverage Score: 0.62'));
  assert.equal(a.score, b.score); // both snap to 0.60
});

test('two near-identical runs are consistent within tolerance', () => {
  // 0.62 -> 0.60 and 0.64 -> 0.65 straddle a grid boundary, yet remain
  // "consistent" because the absolute delta is within the configured tolerance.
  const a = canonicalizeResult(parseVerdict('Verdict: PARTIAL\nOverall Coverage Score: 0.62'));
  const b = canonicalizeResult(parseVerdict('Verdict: PARTIAL\nOverall Coverage Score: 0.64'));
  assert.equal(resultsAreConsistent(a, b), true);
});

test('different verdicts are not consistent', () => {
  const a = canonicalizeResult(parseVerdict('Verdict: COVERED\nScore: 0.9'));
  const b = canonicalizeResult(parseVerdict('Verdict: MISSING\nScore: 0.1'));
  assert.equal(resultsAreConsistent(a, b), false);
});

// --- evaluateConsistency: the runtime decision behind the consistency guardrail

test('evaluateConsistency flags a verdict/score mismatch (COVERED with a low score)', () => {
  const e = evaluateConsistency(parseVerdict('Verdict: COVERED\nOverall Coverage Score: 0.40'));
  assert.equal(e.verdictScoreMismatch, true);
  assert.equal(e.shouldNormalize, true);
  // The canonical pair the report should converge on stays in the covered band.
  assert.equal(e.canonical.verdict, 'covered');
  assert.ok(e.canonical.score >= 0.7);
});

test('evaluateConsistency does NOT flag an internally consistent conclusion', () => {
  const e = evaluateConsistency(parseVerdict('Verdict: PARTIAL\nOverall Coverage Score: 0.50'));
  assert.equal(e.verdictScoreMismatch, false);
  assert.equal(e.shouldNormalize, false);
});

test('evaluateConsistency does not over-trigger when no explicit verdict is stated', () => {
  // Score only -> verdict is derived from it, so there is nothing to reconcile.
  const e = evaluateConsistency(parseVerdict('Overall Coverage Score: 0.42'));
  assert.equal(e.shouldNormalize, false);
});

test('evaluateConsistency records an off-grid score but does not force a retry on it alone', () => {
  const e = evaluateConsistency(parseVerdict('Verdict: COVERED\nOverall Coverage Score: 0.83'));
  assert.equal(e.scoreNotQuantized, true); // 0.83 is off the 0.05 grid
  assert.equal(e.verdictScoreMismatch, false); // but verdict and score agree
  assert.equal(e.shouldNormalize, false);
});
