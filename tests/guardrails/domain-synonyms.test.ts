import test from 'node:test';
import assert from 'node:assert/strict';
import {
  deriveExpectedSearchTerms,
  extractNamedFiles,
  analyzeMissedSearches,
  buildSearchSuggestions,
} from '../../src/mastra/agents/requirement-analyzer/guardrails/domain-synonyms.ts';
import {
  summarizeToolCalls,
  recordsFromUsageCalls,
} from '../../src/mastra/agents/requirement-analyzer/guardrails/tool-history.ts';

test('deriveExpectedSearchTerms expands "authentication" into code tokens', () => {
  const exp = deriveExpectedSearchTerms('Implement OAuth authentication with sessions');
  assert.ok(exp.concepts.includes('authentication'));
  for (const t of ['jwt', 'login', 'session', 'token']) {
    assert.ok(exp.terms.includes(t), `expected term "${t}"`);
  }
});

test('extractNamedFiles finds explicit file references', () => {
  const files = extractNamedFiles(
    'The file `docs/agents.md` must contain the prompts and data/seed.py seeds it.',
  );
  assert.ok(files.includes('docs/agents.md'));
  assert.ok(files.includes('data/seed.py'));
});

test('analyzeMissedSearches flags concepts the agent never searched', () => {
  const requirement = 'Provide multi-tenant isolation with authentication and seed data';
  // The agent only searched a generic term, missing auth/tenant/seed code patterns.
  const summary = summarizeToolCalls(
    recordsFromUsageCalls([
      { toolName: 'submission_search', args: { query: 'platform' }, success: true },
    ]),
  );
  const res = analyzeMissedSearches(requirement, summary);
  assert.ok(res.missedConcepts.includes('authentication'));
  assert.ok(res.missedConcepts.includes('multitenancy'));
  assert.ok(res.suggestedSearches.length > 0);
});

test('analyzeMissedSearches treats a covered concept as not missed', () => {
  const requirement = 'Implement authentication';
  const summary = summarizeToolCalls(
    recordsFromUsageCalls([
      { toolName: 'submission_search', args: { query: 'jwt login session' }, success: true },
    ]),
  );
  const res = analyzeMissedSearches(requirement, summary);
  assert.ok(!res.missedConcepts.includes('authentication'));
});

test('analyzeMissedSearches reports unread named files', () => {
  const requirement = 'The `docs/agents.md` file must include prompts';
  const summary = summarizeToolCalls(
    recordsFromUsageCalls([
      { toolName: 'submission_search', args: { query: 'prompts' }, success: true },
    ]),
  );
  const res = analyzeMissedSearches(requirement, summary);
  assert.deepEqual(res.unreadNamedFiles, ['docs/agents.md']);
});

test('buildSearchSuggestions prioritises unread named files', () => {
  const out = buildSearchSuggestions(['jwt'], ['signal'], ['docs/agents.md']);
  assert.ok(out[0].includes('docs/agents.md'));
});
