/**
 * Regression tests against the REAL reports shipped in test-data/.
 *
 * These prove the guardrails catch the exact failures the challenge documents:
 *  - the False-NEGATIVE submission, where the agent declared requirements
 *    MISSING/PARTIAL without ever reading the files that implement them; and
 *  - the False-POSITIVE submission, where the agent declared requirements
 *    Implemented@0.95 without reading any code.
 *
 * Fixtures (tests/guardrails/fixtures/*.json) are extracted verbatim from the
 * `requirementAnalyzer` report text and `toolUsage.calls` of the provided
 * artifacts, so the assertions reflect the production model's actual behaviour.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  summarizeToolCalls,
  recordsFromUsageCalls,
} from '../../src/mastra/agents/requirement-analyzer/guardrails/tool-history.ts';
import { parseVerdict } from '../../src/mastra/agents/requirement-analyzer/guardrails/verdict.ts';
import {
  evaluateFalseNegative,
  evaluateFalsePositive,
} from '../../src/mastra/agents/requirement-analyzer/guardrails/evidence.ts';
import {
  falseNegativeConfig,
  falsePositiveConfig,
} from '../../src/mastra/agents/requirement-analyzer/guardrails/config.ts';

interface Case {
  id: string;
  requirementText: string;
  report: string;
  toolCalls: { toolName: string; args?: Record<string, unknown>; success?: boolean }[];
  status: string;
  coverageScore: number;
}

const here = dirname(fileURLToPath(import.meta.url));
function load(name: string): Case[] {
  return JSON.parse(readFileSync(join(here, 'fixtures', name), 'utf-8')) as Case[];
}

const fnCases = load('false-negative-cases.json');
const fpCases = load('false-positive-cases.json');

function byId(cases: Case[], id: string): Case {
  const c = cases.find((x) => x.id === id);
  if (!c) throw new Error(`fixture ${id} not found`);
  return c;
}

function summaryFor(c: Case) {
  return summarizeToolCalls(recordsFromUsageCalls(c.toolCalls));
}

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
