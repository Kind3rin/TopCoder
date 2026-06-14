/**
 * Integration tests for the output-processor guardrail cascade.
 *
 * The pure decision functions are covered elsewhere; these tests drive the
 * actual Mastra `Processor` adapters (`processOutputStep`) to prove the two
 * behaviours the documentation promises but unit tests can't show:
 *
 *   1. Each guardrail aborts-with-retry on an unsafe conclusion.
 *   2. The retry is BOUNDED — once `retryCount` reaches the guardrail's
 *      `maxRetries`, the conclusion is accepted instead of aborted, so the
 *      cascade always terminates (no infinite loops).
 *
 * We stub the message list with the tool-call history the guardrails inspect.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { FalseNegativeGuardrail } from '../../src/mastra/agents/requirement-analyzer/guardrails/false-negative-processor.ts';
import { FalsePositiveGuardrail } from '../../src/mastra/agents/requirement-analyzer/guardrails/false-positive-processor.ts';
import { OutputQualityVerificationGuardrail } from '../../src/mastra/agents/requirement-analyzer/guardrails/output-quality-processor.ts';
import { ResultConsistencyGuardrail } from '../../src/mastra/agents/requirement-analyzer/guardrails/consistency-processor.ts';
import {
  falseNegativeConfig,
  falsePositiveConfig,
  outputQualityConfig,
  consistencyConfig,
} from '../../src/mastra/agents/requirement-analyzer/guardrails/config.ts';

// --- minimal Mastra message-list / args stubs -------------------------------

interface StubToolCall {
  toolName: string;
  args?: Record<string, unknown>;
  result?: unknown;
}

/** Build a fake message list exposing the `get.all.db()` accessor + a user msg. */
function stubMessageList(requirement: string, calls: StubToolCall[]) {
  const messages: any[] = [
    { id: 'u', role: 'user', content: { parts: [{ type: 'text', text: requirement }] } },
  ];
  calls.forEach((c, i) => {
    messages.push({
      id: `t${i}`,
      role: 'assistant',
      content: {
        parts: [
          {
            type: 'tool-invocation',
            toolInvocation: {
              state: 'result',
              toolName: c.toolName,
              toolCallId: `call-${i}`,
              args: c.args ?? {},
              result: c.result ?? {},
            },
          },
        ],
      },
    });
  });
  return { get: { all: { db: () => messages } } };
}

/** Run a processor's processOutputStep and capture whether it aborted. */
function runStep(
  processor: { processOutputStep: (a: any) => unknown },
  opts: { text: string; requirement?: string; calls?: StubToolCall[]; retryCount: number },
) {
  let aborted = false;
  let abortReason = '';
  const args = {
    text: opts.text,
    toolCalls: [],
    retryCount: opts.retryCount,
    stepNumber: 1,
    usage: {},
    systemMessages: [],
    steps: [],
    state: {},
    messageList: stubMessageList(opts.requirement ?? 'Requirement under test', opts.calls ?? []),
    abort: (reason: string) => {
      aborted = true;
      abortReason = reason;
    },
  };
  processor.processOutputStep(args);
  return { aborted, abortReason };
}

// --- False-Negative ---------------------------------------------------------

test('cascade: FN guardrail aborts an under-investigated MISSING, then terminates at the cap', () => {
  // Inject a populated workspace (100 files) so the empty-workspace guard, which
  // depends on the global AST index, does not step aside in the unit test.
  const fn = new FalseNegativeGuardrail({}, () => 100);
  const text =
    '## Coverage Assessment\nVerdict: MISSING\nOverall Coverage Score: 0.1\n' +
    'I could not find authentication anywhere in the codebase after looking at every file here.';
  // A non-empty workspace so the empty-workspace guard does not step aside.
  const calls: StubToolCall[] = [
    {
      toolName: 'submission_search',
      args: { query: 'foo' },
      result: { files: [{ filePath: 'a.ts' }] },
    },
  ];

  const first = runStep(fn, {
    text,
    requirement: 'Implement JWT authentication',
    calls,
    retryCount: 0,
  });
  assert.equal(first.aborted, true, 'should abort the first under-investigated MISSING');

  const atCap = runStep(fn, {
    text,
    requirement: 'Implement JWT authentication',
    calls,
    retryCount: falseNegativeConfig.maxRetries,
  });
  assert.equal(atCap.aborted, false, 'must accept (not abort) once maxRetries is reached');
});

test('cascade: FN guardrail steps aside on an empty workspace (no dead loop)', () => {
  // Empty workspace (0 files): even an under-investigated MISSING must NOT retry.
  const fn = new FalseNegativeGuardrail({}, () => 0);
  const text =
    '## Coverage Assessment\nVerdict: MISSING\nOverall Coverage Score: 0.1\n' +
    'Nothing to read — the submission appears to be empty or junk after inspection here.';
  const r = runStep(fn, {
    text,
    requirement: 'Implement JWT authentication',
    calls: [],
    retryCount: 0,
  });
  assert.equal(r.aborted, false, 'must not retry when there is nothing to read');
});

// --- False-Positive ---------------------------------------------------------

test('cascade: FP guardrail aborts a positive verdict with zero reads, then terminates at the cap', () => {
  const fp = new FalsePositiveGuardrail();
  const text =
    '## Coverage Assessment\nVerdict: COVERED\nOverall Coverage Score: 0.95\n' +
    '**File:** `backbone/integrations.py` implements it.';
  const calls: StubToolCall[] = [
    { toolName: 'submission_search', args: { query: 'integrations' }, result: { files: [] } },
  ];

  const first = runStep(fp, { text, calls, retryCount: 0 });
  assert.equal(first.aborted, true, 'should abort a positive verdict with no code reads');

  const atCap = runStep(fp, { text, calls, retryCount: falsePositiveConfig.maxRetries });
  assert.equal(atCap.aborted, false, 'must accept once maxRetries is reached');
});

// --- Output Quality ---------------------------------------------------------

test('cascade: Output-Quality guardrail aborts a stub report, then terminates at the cap', () => {
  const oq = new OutputQualityVerificationGuardrail();
  // Long enough to count as a conclusion, but missing every required section,
  // verdict, score and evidence — a structurally invalid stub.
  const text =
    'This is a stub conclusion that rambles on at some length without any of the required ' +
    'report sections, no verdict token, no coverage score, and no file or code evidence at all.';

  const first = runStep(oq, { text, retryCount: 0 });
  assert.equal(first.aborted, true, 'should abort a structurally invalid report');

  const atCap = runStep(oq, { text, retryCount: outputQualityConfig.maxStructureRetries });
  assert.equal(atCap.aborted, false, 'must accept once maxStructureRetries is reached');
});

// --- Result Consistency -----------------------------------------------------

test('cascade: Consistency guardrail aborts a verdict/score mismatch, then terminates at the cap', () => {
  const rc = new ResultConsistencyGuardrail();
  const text =
    '## Coverage Assessment\nVerdict: COVERED\nOverall Coverage Score: 0.30\n' +
    'Justification: the feature is fully implemented and verified across the codebase in detail.';

  const first = runStep(rc, { text, retryCount: 0 });
  assert.equal(first.aborted, true, 'should abort when verdict and score disagree on band');

  const atCap = runStep(rc, { text, retryCount: consistencyConfig.maxRetries });
  assert.equal(atCap.aborted, false, 'must accept once maxRetries is reached');
});

test('cascade: a clean, well-grounded COVERED conclusion passes every guardrail untouched', () => {
  const text =
    '## Requirement Summary\nImplement JWT authentication.\n' +
    '## Implementation Evidence\n**File:** `src/auth/jwt.ts`\n```ts\nexport function signJwt() { return true; }\n```\n' +
    '## Constraint Verification\nAll constraints met.\n' +
    '## Coverage Assessment\nVerdict: COVERED\nOverall Coverage Score: 0.90\n' +
    'Justification: the JWT signing and verification are implemented and read.';
  const calls: StubToolCall[] = [
    {
      toolName: 'submission_search',
      args: { query: 'jwt' },
      result: { files: [{ filePath: 'src/auth/jwt.ts' }] },
    },
    {
      toolName: 'submission_read',
      args: { path: 'src/auth/jwt.ts' },
      result: {
        filePath: 'src/auth/jwt.ts',
        content: 'export function signJwt() { return true; }',
      },
    },
  ];
  const requirement = 'Implement JWT authentication';

  for (const p of [
    new OutputQualityVerificationGuardrail(),
    new FalseNegativeGuardrail(),
    new FalsePositiveGuardrail(),
    new ResultConsistencyGuardrail(),
  ]) {
    const r = runStep(p, { text, requirement, calls, retryCount: 0 });
    assert.equal(r.aborted, false, `${(p as any).id} should not abort a clean conclusion`);
  }
});
