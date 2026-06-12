import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseVerdict,
  parseCoverageScore,
  scoreToVerdict,
  quantizeScore,
  scoresAgree,
  isNegativeConclusion,
  isPositiveConclusion,
} from '../../src/mastra/agents/requirement-analyzer/guardrails/verdict.ts';

test('parseVerdict extracts explicit COVERED verdict and score', () => {
  const report =
    '## 4. Coverage Assessment\n**Overall Coverage Score:** 0.85\n**Verdict:** COVERED\n**Justification:** reads schema.ts';
  const p = parseVerdict(report);
  assert.equal(p.verdict, 'covered');
  assert.equal(p.score, 0.85);
  assert.equal(p.explicit, true);
});

test('parseVerdict maps IMPLEMENTED/NOT IMPLEMENTED synonyms', () => {
  assert.equal(parseVerdict('Verdict: IMPLEMENTED').verdict, 'covered');
  assert.equal(parseVerdict('Verdict: NOT IMPLEMENTED').verdict, 'missing');
});

test('parseVerdict falls back to score when no token present', () => {
  const p = parseVerdict('Overall Coverage Score: 0.2');
  assert.equal(p.verdict, 'missing');
  assert.equal(p.explicit, false);
});

test('parseVerdict returns unknown when nothing is present', () => {
  assert.equal(parseVerdict('some prose with no verdict').verdict, 'unknown');
});

test('parseCoverageScore clamps and parses', () => {
  assert.equal(parseCoverageScore('Coverage Score:** 0.65'), 0.65);
  assert.equal(parseCoverageScore('no score here'), null);
});

test('scoreToVerdict applies spec thresholds', () => {
  assert.equal(scoreToVerdict(0.7), 'covered');
  assert.equal(scoreToVerdict(0.69), 'partial');
  assert.equal(scoreToVerdict(0.3), 'partial');
  assert.equal(scoreToVerdict(0.29), 'missing');
});

test('quantizeScore snaps to a grid without float noise', () => {
  assert.equal(quantizeScore(0.63, 0.05), 0.65);
  assert.equal(quantizeScore(0.61, 0.05), 0.6);
  assert.equal(quantizeScore(0.300000004, 0.05), 0.3);
});

test('scoresAgree honours tolerance', () => {
  assert.equal(scoresAgree(0.7, 0.75, 0.1), true);
  assert.equal(scoresAgree(0.7, 0.9, 0.1), false);
});

test('isNegative / isPositive classification', () => {
  assert.equal(isNegativeConclusion(parseVerdict('Verdict: MISSING'), 0.5), true);
  assert.equal(isNegativeConclusion(parseVerdict('Verdict: PARTIAL'), 0.5), true);
  assert.equal(isPositiveConclusion(parseVerdict('Verdict: COVERED')), true);
  assert.equal(isPositiveConclusion(parseVerdict('Verdict: MISSING')), false);
});
