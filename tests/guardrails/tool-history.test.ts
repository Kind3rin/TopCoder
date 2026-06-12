import test from 'node:test';
import assert from 'node:assert/strict';
import {
  summarizeToolCalls,
  recordsFromUsageCalls,
  extractResultPaths,
} from '../../src/mastra/agents/requirement-analyzer/guardrails/tool-history.ts';

test('summarizeToolCalls counts searches and reads and collects queries/paths', () => {
  const records = recordsFromUsageCalls([
    { toolName: 'submission_search', args: { query: 'Auth' }, success: true },
    { toolName: 'submission_search', args: { query: 'login' }, success: true },
    { toolName: 'submission_read', args: { path: 'submission/src/auth.ts' }, success: true },
    { toolName: 'verify_evidence', args: { path: 'src/auth.ts' }, success: true },
  ]);
  const s = summarizeToolCalls(records);
  assert.equal(s.searchCount, 2);
  assert.equal(s.readCount, 1);
  assert.equal(s.verifyCount, 1);
  assert.deepEqual(s.searchQueries, ['auth', 'login']);
  // submission/ prefix is stripped on read paths.
  assert.deepEqual(s.readPaths, ['src/auth.ts']);
});

test('recordsFromUsageCalls detects empty search results', () => {
  const records = recordsFromUsageCalls([
    {
      toolName: 'submission_search',
      args: { query: 'x' },
      result: { files: [], documents: [] },
      success: true,
    },
    {
      toolName: 'submission_search',
      args: { query: 'y' },
      result: { files: [{ filePath: 'a.ts', symbols: [] }], documents: [] },
      success: true,
    },
  ]);
  const s = summarizeToolCalls(records);
  assert.equal(s.emptySearches, 1);
  assert.equal(s.nonEmptySearches, 1);
});

test('extractResultPaths reads search and read result shapes', () => {
  const searchPaths = extractResultPaths('submission_search', {
    files: [{ filePath: 'a.ts', symbols: [{ symbolPath: 'a.ts:foo' }] }],
    documents: [{ filePath: 'README.md' }],
  });
  assert.ok(searchPaths.includes('a.ts'));
  assert.ok(searchPaths.includes('a.ts:foo'));
  assert.ok(searchPaths.includes('README.md'));

  const readPaths = extractResultPaths('submission_read', { filePath: 'a.ts' });
  assert.deepEqual(readPaths, ['a.ts']);
});
