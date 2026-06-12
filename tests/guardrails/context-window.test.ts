import test from 'node:test';
import assert from 'node:assert/strict';
import { planContextCompaction } from '../../src/mastra/agents/requirement-analyzer/guardrails/context-window.ts';

test('planContextCompaction is a no-op when under budget', () => {
  const plan = planContextCompaction(
    [
      { toolCallId: 'a', tokens: 100, step: 0 },
      { toolCallId: 'b', tokens: 100, step: 1 },
    ],
    1000,
  );
  assert.deepEqual(plan.evict, []);
  assert.equal(plan.overBudget, false);
});

test('planContextCompaction evicts oldest first until within budget', () => {
  const plan = planContextCompaction(
    [
      { toolCallId: 'old', tokens: 600, step: 0 },
      { toolCallId: 'mid', tokens: 600, step: 1 },
      { toolCallId: 'new', tokens: 600, step: 2 },
    ],
    1000,
  );
  // Total 1800 > 1000; evict oldest 'old' (1200 left), then 'mid' (600 left <= 1000).
  assert.deepEqual(plan.evict, ['old', 'mid']);
  assert.equal(plan.tokensAfter, 600);
  assert.equal(plan.overBudget, false);
});

test('planContextCompaction never evicts the freshest result', () => {
  const plan = planContextCompaction(
    [
      { toolCallId: 'old', tokens: 500, step: 0 },
      { toolCallId: 'new', tokens: 5000, step: 1 },
    ],
    1000,
  );
  assert.ok(!plan.evict.includes('new'));
  // Single oversized fresh result remains, so we stay over budget but stable.
  assert.equal(plan.overBudget, true);
});
