/**
 * Regression tests against the REAL False-NEGATIVE submission shipped in
 * test-data/. They prove the False-Negative Minimization guardrail catches the
 * exact failure the challenge documents: the agent declaring requirements
 * MISSING/PARTIAL without ever reading the files that implement them.
 *
 * See real-data-helpers.ts for the fixture loaders.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { parseVerdict } from '../../src/mastra/agents/requirement-analyzer/guardrails/verdict.ts';
import { evaluateFalseNegative } from '../../src/mastra/agents/requirement-analyzer/guardrails/evidence.ts';
import { falseNegativeConfig } from '../../src/mastra/agents/requirement-analyzer/guardrails/config.ts';
import { byId, load, summaryFor } from './real-data-helpers.ts';

const fnCases = load('false-negative-cases.json');

test('FALSE-NEGATIVE REQ_15: MISSING verdict reached with 0 reads -> guardrail retries', () => {
  const c = byId(fnCases, 'REQ_15');
  assert.equal(c.status, 'Missing');
  const summary = summaryFor(c);
  assert.equal(summary.readCount, 0, 'production run made zero submission_read calls');

  const res = evaluateFalseNegative({
    parsed: parseVerdict(c.report),
    requirementText: c.requirementText,
    summary,
    config: falseNegativeConfig,
    indexedFileCount: 30,
  });

  assert.equal(res.shouldRetry, true);
  assert.ok(
    res.unreadNamedFiles.includes('docs/agents.md'),
    'the requirement names docs/agents.md, which was never read',
  );
  assert.ok(res.reasons.some((r) => r.includes('submission_read')));
});

test('guardrails do not fire on positive verdicts via the False-Negative path', () => {
  // REQ_01 of the false-negative set is Implemented; the FN guardrail must ignore it.
  const c = byId(fnCases, 'REQ_01');
  const res = evaluateFalseNegative({
    parsed: parseVerdict(c.report),
    requirementText: c.requirementText,
    summary: summaryFor(c),
    config: falseNegativeConfig,
    indexedFileCount: 30,
  });
  assert.equal(res.shouldRetry, false);
});
