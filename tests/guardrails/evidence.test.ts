import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractClaimedPaths,
  extractCodeSnippets,
  countEvidenceItems,
  evaluateFalsePositive,
  evaluateFalseNegative,
  type IndexView,
} from '../../src/mastra/agents/requirement-analyzer/guardrails/evidence.ts';
import {
  summarizeToolCalls,
  recordsFromUsageCalls,
} from '../../src/mastra/agents/requirement-analyzer/guardrails/tool-history.ts';
import { parseVerdict } from '../../src/mastra/agents/requirement-analyzer/guardrails/verdict.ts';
import {
  falsePositiveConfig,
  falseNegativeConfig,
} from '../../src/mastra/agents/requirement-analyzer/guardrails/config.ts';

test('extractClaimedPaths picks up File: refs and backticked paths', () => {
  const report = '**File:** `src/db/schema.ts`\nAlso see `backbone/models.py` and plain prose.';
  const paths = extractClaimedPaths(report);
  assert.ok(paths.includes('src/db/schema.ts'));
  assert.ok(paths.includes('backbone/models.py'));
});

test('extractCodeSnippets and countEvidenceItems', () => {
  const report = '**File:** `a.ts`\n```ts\nconst x = 1;\n```';
  assert.equal(extractCodeSnippets(report).length, 1);
  assert.equal(countEvidenceItems(report), 2); // 1 file ref + 1 code block
});

test('evaluateFalsePositive: positive verdict with zero reads is unsupported', () => {
  const parsed = parseVerdict('Verdict: COVERED\nOverall Coverage Score: 0.95');
  const summary = summarizeToolCalls(
    recordsFromUsageCalls([
      { toolName: 'submission_search', args: { query: 'integrations' }, success: true },
    ]),
  );
  const d = evaluateFalsePositive({
    parsed,
    report: '**File:** `backbone/integrations.py` implements it.',
    summary,
    config: falsePositiveConfig,
  });
  assert.equal(d.lacksCodeEvidence, true);
  assert.equal(d.hasUnsupportedClaim, true);
});

test('evaluateFalsePositive: positive verdict grounded in a read code file passes', () => {
  const parsed = parseVerdict('Verdict: COVERED\nOverall Coverage Score: 0.9');
  const summary = summarizeToolCalls(
    recordsFromUsageCalls([
      { toolName: 'submission_search', args: { query: 'models' }, success: true },
      { toolName: 'submission_read', args: { path: 'backbone/models.py' }, success: true },
    ]),
  );
  const d = evaluateFalsePositive({
    parsed,
    report: '**File:** `backbone/models.py`\n```py\nclass Account: ...\n```',
    summary,
    config: falsePositiveConfig,
  });
  assert.equal(d.lacksCodeEvidence, false);
  assert.equal(d.hasUnsupportedClaim, false);
});

test('evaluateFalsePositive: doc-only evidence is flagged', () => {
  const parsed = parseVerdict('Verdict: COVERED\nOverall Coverage Score: 0.8');
  const summary = summarizeToolCalls(
    recordsFromUsageCalls([
      { toolName: 'submission_search', args: { query: 'architecture' }, success: true },
      { toolName: 'submission_read', args: { path: 'docs/architecture.md' }, success: true },
    ]),
  );
  const d = evaluateFalsePositive({
    parsed,
    report:
      '**File:** `docs/architecture.md` describes it. **File:** `backbone/models.py` per the docs.',
    summary,
    config: falsePositiveConfig,
  });
  assert.equal(d.docOnlyEvidence, true);
  assert.equal(d.hasUnsupportedClaim, true);
});

test('evaluateFalsePositive: hallucinated path (not in index) is flagged', () => {
  const parsed = parseVerdict('Verdict: COVERED\nOverall Coverage Score: 0.9');
  const summary = summarizeToolCalls(
    recordsFromUsageCalls([
      { toolName: 'submission_read', args: { path: 'backbone/models.py' }, success: true },
    ]),
  );
  const index: IndexView = { files: new Set(['backbone/models.py']) };
  const d = evaluateFalsePositive({
    parsed,
    report: '**File:** `backbone/ghost.py`\n```py\ndef phantom(): ...\n```',
    summary,
    config: falsePositiveConfig,
    index,
  });
  assert.ok(d.hallucinatedPaths.includes('backbone/ghost.py'));
  assert.equal(d.hasUnsupportedClaim, true);
});

test('evaluateFalsePositive: a documentation requirement is satisfied by reading a doc', () => {
  // The requirement IS to produce documentation, so reading the .md is correct
  // evidence and must NOT be flagged as doc-only / lacking code evidence.
  const parsed = parseVerdict('Verdict: COVERED\nOverall Coverage Score: 0.9');
  const summary = summarizeToolCalls(
    recordsFromUsageCalls([
      { toolName: 'submission_read', args: { path: 'README.md' }, success: true },
    ]),
  );
  const d = evaluateFalsePositive({
    parsed,
    report: '**File:** `README.md` documents the setup steps.',
    summary,
    config: falsePositiveConfig,
    requirementText: 'The README must document the installation and configuration steps.',
  });
  assert.equal(d.docOnlyEvidence, false);
  assert.equal(d.lacksCodeEvidence, false);
  assert.equal(d.hasUnsupportedClaim, false);
});

test('extractClaimedPaths: a bare backticked filename in prose is not treated as a citation', () => {
  // `models.py` (no slash, in prose) is an inline mention, not an evidence path.
  const paths = extractClaimedPaths('The handler lives in `models.py` somewhere.');
  assert.equal(paths.includes('models.py'), false);
});

test('evaluateFalsePositive: a Windows-style read path matches a POSIX citation', () => {
  const parsed = parseVerdict('Verdict: COVERED\nOverall Coverage Score: 0.9');
  const summary = summarizeToolCalls(
    recordsFromUsageCalls([
      { toolName: 'submission_read', args: { path: 'backbone\\models.py' }, success: true },
    ]),
  );
  const d = evaluateFalsePositive({
    parsed,
    report: '**File:** `backbone/models.py`\n```py\nclass Account: ...\n```',
    summary,
    config: falsePositiveConfig,
  });
  // The read (backslashes) and the citation (slashes) normalize to the same path.
  assert.equal(d.unreadClaimedPaths.length, 0);
  assert.equal(d.hasUnsupportedClaim, false);
});

test('evaluateFalseNegative: MISSING with zero reads should retry', () => {
  const parsed = parseVerdict('Verdict: MISSING\nOverall Coverage Score: 0.2');
  const summary = summarizeToolCalls(
    recordsFromUsageCalls([
      { toolName: 'submission_search', args: { query: 'agents' }, success: true },
      { toolName: 'submission_search', args: { query: 'prompts' }, success: true },
    ]),
  );
  const res = evaluateFalseNegative({
    parsed,
    requirementText: 'The `docs/agents.md` file must include the actual prompts and cost/latency.',
    summary,
    config: falseNegativeConfig,
    indexedFileCount: 30,
  });
  assert.equal(res.shouldRetry, true);
  assert.ok(res.unreadNamedFiles.includes('docs/agents.md'));
  assert.ok(res.reasons.some((r) => r.includes('submission_read')));
});

test('evaluateFalseNegative: empty workspace steps aside (no dead loop)', () => {
  const parsed = parseVerdict('Verdict: MISSING\nOverall Coverage Score: 0.0');
  const summary = summarizeToolCalls(
    recordsFromUsageCalls([
      {
        toolName: 'submission_search',
        args: { query: 'anything' },
        result: { files: [], documents: [] },
        success: true,
      },
    ]),
  );
  const res = evaluateFalseNegative({
    parsed,
    requirementText: 'Implement authentication',
    summary,
    config: falseNegativeConfig,
    indexedFileCount: 0,
  });
  assert.equal(res.workspaceEmpty, true);
  assert.equal(res.shouldRetry, false);
});

test('evaluateFalseNegative: a well-investigated MISSING is accepted', () => {
  const parsed = parseVerdict('Verdict: MISSING\nOverall Coverage Score: 0.1');
  const summary = summarizeToolCalls(
    recordsFromUsageCalls([
      { toolName: 'submission_search', args: { query: 'jwt login session token' }, success: true },
      { toolName: 'submission_search', args: { query: 'auth middleware' }, success: true },
      { toolName: 'submission_read', args: { path: 'src/index.ts' }, success: true },
    ]),
  );
  const res = evaluateFalseNegative({
    parsed,
    requirementText: 'Implement authentication',
    summary,
    config: falseNegativeConfig,
    indexedFileCount: 30,
  });
  assert.equal(res.shouldRetry, false);
});
