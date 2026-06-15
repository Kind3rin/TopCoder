/**
 * Regression tests against the REAL False-POSITIVE submission shipped in
 * test-data/. They prove the False-Positive Prevention guardrail catches the
 * exact failure the challenge documents — the agent declaring requirements
 * Implemented@0.95 without reading any code — while NOT over-triggering when
 * code was genuinely read.
 *
 * See real-data-helpers.ts for the fixture loaders.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { parseVerdict } from '../../src/mastra/agents/requirement-analyzer/guardrails/verdict.ts';
import { evaluateFalsePositive } from '../../src/mastra/agents/requirement-analyzer/guardrails/evidence.ts';
import { falsePositiveConfig } from '../../src/mastra/agents/requirement-analyzer/guardrails/config.ts';
import { byId, load, summaryFor } from './real-data-helpers.ts';

const fpCases = load('false-positive-cases.json');

test('FALSE-POSITIVE REQ_06: Implemented@0.95 with 0 reads -> guardrail retries', () => {
  const c = byId(fpCases, 'REQ_06');
  assert.equal(c.status, 'Implemented');
  const summary = summaryFor(c);
  assert.equal(summary.readCount, 0, 'production run made zero submission_read calls');

  const d = evaluateFalsePositive({
    parsed: parseVerdict(c.report),
    report: c.report,
    summary,
    config: falsePositiveConfig,
  });

  assert.equal(d.lacksCodeEvidence, true);
  assert.equal(d.hasUnsupportedClaim, true);
});

test('FALSE-POSITIVE REQ_09: Implemented but grounded in real reads -> not flagged for lacking code', () => {
  const c = byId(fpCases, 'REQ_09');
  const summary = summaryFor(c);
  assert.ok(summary.readCount > 0, 'this requirement did read code');

  const d = evaluateFalsePositive({
    parsed: parseVerdict(c.report),
    report: c.report,
    summary,
    config: falsePositiveConfig,
  });

  // The guardrail must NOT over-trigger when code was actually read.
  assert.equal(d.lacksCodeEvidence, false);
});
