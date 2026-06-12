import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canonicalizeResult,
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
