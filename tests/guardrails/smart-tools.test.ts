/**
 * Tests for the deterministic "smart" tools' core logic.
 *
 * The tools themselves (`suggest_searches`, `verify_evidence`) are thin Mastra
 * `createTool` wrappers over pure functions; here we exercise that pure core so
 * the tools' behaviour is covered without standing up the AST index or disk I/O.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  deriveExpectedSearchTerms,
  extractNamedFiles,
} from '../../src/mastra/agents/requirement-analyzer/guardrails/domain-synonyms.ts';
import { isDocRequirement } from '../../src/mastra/agents/requirement-analyzer/guardrails/evidence.ts';

// --- suggest_searches core ---------------------------------------------------

test('suggest_searches core: expands a concept and surfaces named files', () => {
  const exp = deriveExpectedSearchTerms(
    'Implement JWT authentication; see /docs/auth.md for the spec.',
  );
  // Concept expansion (authentication -> concrete code tokens).
  assert.ok(exp.terms.some((t) => /jwt|login|session|token|auth/.test(t)));
  // The explicitly named file is captured for the agent to read.
  assert.ok(extractNamedFiles('see /docs/auth.md for the spec').includes('docs/auth.md'));
});

test('suggest_searches core: a requirement with no known concept still yields keywords', () => {
  const exp = deriveExpectedSearchTerms('Add a widget frobnicator to the dashboard');
  assert.ok(Array.isArray(exp.keywords));
  assert.ok(exp.keywords.length > 0);
});

// --- doc-requirement detection (feeds verify/false-positive grounding) -------

test('isDocRequirement: detects documentation deliverables', () => {
  assert.equal(isDocRequirement('The README must document the setup steps'), true);
  assert.equal(isDocRequirement('Provide a deployment guide in docs/deploy.md'), true);
  assert.equal(isDocRequirement('Add an architecture.md describing the system'), true);
});

test('isDocRequirement: does NOT misclassify a code requirement', () => {
  assert.equal(isDocRequirement('Implement JWT authentication in the auth service'), false);
  assert.equal(isDocRequirement('Add a REST endpoint for creating orders'), false);
  assert.equal(isDocRequirement(''), false);
});
