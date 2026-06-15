/**
 * Unit tests for the False-Positive Prevention guardrail (Major #2).
 *
 * Covers BOTH layers:
 *  - the pure decision logic (`evaluateFalsePositive` in guardrails/evidence.ts), and
 *  - the Mastra processor adapter (`FalsePositiveGuardrail.processOutputStep`),
 *    imported from its real implementation file so this suite validates the
 *    actual shipped guardrail, not a re-implementation.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { FalsePositiveGuardrail } from '../../src/mastra/agents/requirement-analyzer/guardrails/false-positive-processor.ts';
import { evaluateFalsePositive } from '../../src/mastra/agents/requirement-analyzer/guardrails/evidence.ts';
import { parseVerdict } from '../../src/mastra/agents/requirement-analyzer/guardrails/verdict.ts';
import { falsePositiveConfig } from '../../src/mastra/agents/requirement-analyzer/guardrails/config.ts';
import {
  summarizeToolCalls,
  recordsFromUsageCalls,
} from '../../src/mastra/agents/requirement-analyzer/guardrails/tool-history.ts';
import { makeStepRunner } from './processor-harness.ts';

const runStep = makeStepRunner();

/** Build a real ToolCallSummary from synthetic search/read calls. */
function summary(readPaths: string[] = []) {
  const calls = [
    { toolName: 'submission_search', args: { query: 'x' }, success: true },
    ...readPaths.map((p) => ({ toolName: 'submission_read', args: { path: p }, success: true })),
  ];
  return summarizeToolCalls(recordsFromUsageCalls(calls));
}

// --- pure logic -------------------------------------------------------------

test('evaluateFalsePositive: COVERED@0.95 with zero reads is flagged', () => {
  const report =
    '## Coverage Assessment\nVerdict: COVERED\nOverall Coverage Score: 0.95\n' +
    '**File:** `backbone/integrations.py` implements the integration.';
  const d = evaluateFalsePositive({
    parsed: parseVerdict(report),
    report,
    summary: summary([]),
    config: falsePositiveConfig,
  });
  assert.equal(d.lacksCodeEvidence, true);
  assert.equal(d.hasUnsupportedClaim, true);
});

test('evaluateFalsePositive: malformed input does not throw and does not fire', () => {
  // @ts-expect-error — deliberately passing a malformed input
  const d1 = evaluateFalsePositive({ summary: summary([]), config: falsePositiveConfig });
  assert.equal(d1.hasUnsupportedClaim, false);
  // @ts-expect-error — deliberately passing null
  const d2 = evaluateFalsePositive(null);
  assert.equal(d2.hasUnsupportedClaim, false);
});

test('evaluateFalsePositive: COVERED grounded in a real read is NOT flagged for lacking code', () => {
  const report =
    '## Coverage Assessment\nVerdict: COVERED\nOverall Coverage Score: 0.9\n' +
    '**File:** `src/auth/jwt.ts`\n```ts\nexport function signJwt() { return true; }\n```';
  const d = evaluateFalsePositive({
    parsed: parseVerdict(report),
    report,
    summary: summary(['src/auth/jwt.ts']),
    config: falsePositiveConfig,
  });
  assert.equal(d.lacksCodeEvidence, false);
});

// --- processor adapter ------------------------------------------------------

test('FalsePositiveGuardrail.processOutputStep aborts a positive verdict with no reads, then terminates at the cap', () => {
  const fp = new FalsePositiveGuardrail();
  const text =
    '## Coverage Assessment\nVerdict: COVERED\nOverall Coverage Score: 0.95\n' +
    '**File:** `backbone/integrations.py` implements it.';
  const calls = [
    { toolName: 'submission_search', args: { query: 'integrations' }, result: { files: [] } },
  ];

  const first = runStep(fp, { text, calls, retryCount: 0 });
  assert.equal(first.aborted, true, 'should abort a positive verdict with no code reads');

  const atCap = runStep(fp, { text, calls, retryCount: falsePositiveConfig.maxRetries });
  assert.equal(atCap.aborted, false, 'must accept once maxRetries is reached');
});

test('FalsePositiveGuardrail.processOutputStep leaves a well-grounded COVERED untouched', () => {
  const fp = new FalsePositiveGuardrail();
  const text =
    '## Implementation Evidence\n**File:** `src/auth/jwt.ts`\n```ts\nexport function signJwt() { return true; }\n```\n' +
    '## Coverage Assessment\nVerdict: COVERED\nOverall Coverage Score: 0.9\nJustification: read and verified.';
  const calls = [
    { toolName: 'submission_search', args: { query: 'jwt' }, result: { files: [{ filePath: 'src/auth/jwt.ts' }] } },
    {
      toolName: 'submission_read',
      args: { path: 'src/auth/jwt.ts' },
      result: { filePath: 'src/auth/jwt.ts', content: 'export function signJwt() { return true; }' },
    },
  ];
  const r = runStep(fp, { text, requirement: 'Implement JWT authentication', calls, retryCount: 0 });
  assert.equal(r.aborted, false);
});
