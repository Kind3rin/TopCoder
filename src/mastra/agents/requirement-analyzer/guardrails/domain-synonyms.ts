/**
 * Domain knowledge base powering the False-Negative guardrail.
 *
 * The analyzer often concludes "not found" simply because it searched for a
 * concept verbatim (e.g. "authentication") instead of the concrete tokens that
 * actually appear in code ("jwt", "login", "session"). This module maps
 * concepts mentioned in a requirement to the synonyms / code patterns the agent
 * SHOULD have searched, then reports which were missed and suggests next steps.
 *
 * Pure functions only — fully unit-testable without a model.
 */

import type { ToolCallSummary } from './types';
import { normalizePath } from './path-utils';

interface ConceptEntry {
  /** Tokens in the requirement text that signal this concept. */
  triggers: string[];
  /** Concrete search terms / code patterns that evidence the concept. */
  expansions: string[];
}

/**
 * Concept -> { triggers, expansions } knowledge base. Triggers are matched
 * against the requirement text; expansions are the searches we expect to see.
 */
export const DOMAIN_KNOWLEDGE: Record<string, ConceptEntry> = {
  authentication: {
    triggers: [
      'auth',
      'authentication',
      'authenticate',
      'sign in',
      'sign-in',
      'oauth',
      'login',
      'credential',
    ],
    expansions: [
      'auth',
      'login',
      'session',
      'jwt',
      'oauth',
      'token',
      'passport',
      'credential',
      'bearer',
    ],
  },
  authorization: {
    triggers: ['authorization', 'authorize', 'permission', 'role', 'access control', 'rbac'],
    expansions: ['authorize', 'permission', 'role', 'rbac', 'policy', 'guard', 'scope', 'acl'],
  },
  persistence: {
    triggers: [
      'database',
      'persist',
      'persistence',
      'storage',
      'store',
      'data model',
      'schema',
      'orm',
    ],
    expansions: [
      'prisma',
      'sqlalchemy',
      'schema',
      'migration',
      'repository',
      'model',
      'table',
      'postgres',
      'sql',
      'db',
    ],
  },
  multitenancy: {
    triggers: ['multi-tenant', 'multi tenant', 'multitenant', 'tenant', 'isolation'],
    expansions: [
      'tenant',
      'tenantid',
      'tenant_id',
      'rls',
      'row level',
      'row-level',
      'organization',
      'org_id',
      'workspace',
    ],
  },
  tests: {
    triggers: ['test', 'tests', 'unit test', 'integration test', 'coverage', 'e2e', 'end-to-end'],
    expansions: [
      '.test.',
      '.spec.',
      'describe(',
      'it(',
      'test(',
      'pytest',
      'unittest',
      '__tests__',
      'assert',
    ],
  },
  seed: {
    triggers: ['seed', 'demo data', 'sample data', 'fixture', 'demo environment', 'seeded'],
    expansions: ['seed', 'seed_data', 'fixtures', 'factory', 'sample', 'demo', 'faker'],
  },
  indexing: {
    triggers: ['index', 'indexing', 'query pattern', 'scale', 'performance'],
    expansions: ['index(', 'index=true', 'create_index', 'idx_', '@index', 'createindex', 'btree'],
  },
  caching: {
    triggers: ['cache', 'caching', 'memoize'],
    expansions: ['cache', 'redis', 'lru_cache', 'memo', 'memcached', 'ttl'],
  },
  validation: {
    triggers: ['validate', 'validation', 'schema validation', 'input validation'],
    expansions: ['validate', 'validator', 'zod', 'pydantic', 'yup', 'joi', 'schema'],
  },
  ratelimiting: {
    triggers: ['rate limit', 'rate-limit', 'throttle', 'throttling'],
    expansions: ['ratelimit', 'rate_limit', 'throttle', 'limiter', 'bucket'],
  },
  errorhandling: {
    triggers: ['error handling', 'failure', 'retry', 'resilience', 'fallback', 'exception'],
    expansions: ['try', 'catch', 'except', 'retry', 'backoff', 'raise', 'error', 'fallback'],
  },
  logging: {
    triggers: ['logging', 'log', 'observability', 'trace', 'monitoring'],
    expansions: ['logger', 'logging', 'console.log', 'log.', 'winston', 'pino', 'trace'],
  },
  api: {
    triggers: ['api', 'endpoint', 'rest', 'route', 'http', 'service'],
    expansions: [
      'route',
      'router',
      'endpoint',
      'controller',
      'fastapi',
      'express',
      '@app',
      '@router',
      'app.get',
      'app.post',
    ],
  },
  ui: {
    triggers: ['ui', 'frontend', 'front-end', 'page', 'screen', 'component', 'dashboard', 'view'],
    expansions: [
      'component',
      'page',
      '.tsx',
      'render',
      'react',
      'next',
      'usestate',
      'useeffect',
      'jsx',
    ],
  },
  prompt: {
    triggers: ['prompt', 'instruction', 'llm', 'system prompt', 'agent'],
    expansions: [
      'prompt',
      'system',
      'instruction',
      'template',
      'messages.create',
      'completion',
      'chat',
    ],
  },
  cost: {
    triggers: ['cost', 'latency', 'token usage', 'metrics', 'measured', 'performance'],
    expansions: ['cost', 'latency', 'token', 'usage', 'duration', 'metric', 'ms', 'seconds'],
  },
  container: {
    triggers: ['docker', 'container', 'compose', 'deployment', 'deploy'],
    expansions: ['docker', 'dockerfile', 'compose', 'container', 'image', 'kubernetes', 'k8s'],
  },
  orchestration: {
    triggers: ['orchestration', 'workflow', 'pipeline', 'agent', 'step', 'stage'],
    expansions: ['orchestr', 'workflow', 'pipeline', 'step', 'stage', 'graph', 'node', 'task'],
  },
  oauth: {
    triggers: ['oauth', 'oauth2', 'openid', 'sso'],
    expansions: ['oauth', 'oidc', 'openid', 'client_id', 'authorize', 'callback', 'token'],
  },
};

const STOPWORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'that',
  'this',
  'must',
  'should',
  'from',
  'into',
  'all',
  'any',
  'are',
  'not',
  'use',
  'using',
  'used',
  'data',
  'each',
  'least',
  'minimum',
  'support',
  'include',
  'including',
  'real',
  'new',
  'via',
  'per',
  'has',
  'have',
  'will',
  'shall',
  'they',
  'them',
  'then',
  'than',
  'such',
  'over',
  'across',
  'a',
  'an',
  'of',
  'to',
  'in',
  'on',
  'at',
  'as',
  'be',
  'by',
  'or',
  'it',
  'is',
]);

export interface ExpectedSearchTerms {
  /** Concepts detected in the requirement text. */
  concepts: string[];
  /** Flattened set of expected search tokens. */
  terms: string[];
  /** File paths explicitly named in the requirement (must be read). */
  namedFiles: string[];
  /** Salient nouns from the requirement, used as fallback search terms. */
  keywords: string[];
}

/** Extract concrete file paths mentioned in the requirement (e.g. `docs/agents.md`). */
export function extractNamedFiles(requirementText: string): string[] {
  const found = new Set<string>();
  // Backticked paths.
  for (const m of requirementText.matchAll(/`([^`]+)`/g)) {
    const t = m[1].trim();
    if (/[\w-]+\.[a-z0-9]{1,6}(?:$|[\s/])/i.test(t) || t.includes('/')) {
      if (/\.[a-z0-9]{1,6}\b/i.test(t)) found.add(normalizePath(t));
    }
  }
  // Bare path-like tokens with a slash and an extension.
  for (const m of requirementText.matchAll(/(?:^|[\s(])([\w./-]+\.[a-z]{1,6})\b/gi)) {
    const t = m[1].trim();
    if (/\.[a-z]{1,6}$/i.test(t) && t.length > 3) found.add(normalizePath(t));
  }
  return [...found];
}

/** Derive the searches an agent should perform for a given requirement. */
export function deriveExpectedSearchTerms(requirementText: string): ExpectedSearchTerms {
  const lower = requirementText.toLowerCase();
  const concepts: string[] = [];
  const terms = new Set<string>();

  for (const [concept, entry] of Object.entries(DOMAIN_KNOWLEDGE)) {
    if (entry.triggers.some((t) => lower.includes(t))) {
      concepts.push(concept);
      for (const e of entry.expansions) terms.add(e.toLowerCase());
    }
  }

  const keywords = extractKeywords(requirementText);
  return {
    concepts,
    terms: [...terms],
    namedFiles: extractNamedFiles(requirementText),
    keywords,
  };
}

/** Salient lower-cased nouns (length>3, non-stopword) from the requirement. */
export function extractKeywords(requirementText: string): string[] {
  const counts = new Map<string, number>();
  for (const m of requirementText.toLowerCase().matchAll(/[a-z][a-z-]{3,}/g)) {
    const w = m[0];
    if (STOPWORDS.has(w)) continue;
    counts.set(w, (counts.get(w) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([w]) => w);
}

export interface MissedSearchAnalysis {
  missedConcepts: string[];
  missedPatterns: string[];
  suggestedSearches: string[];
  unreadNamedFiles: string[];
}

/**
 * Compare the searches actually performed against the expected ones and report
 * what was missed. A concept counts as "covered" when any of its expansion
 * tokens (or the concept's own triggers) appears as a substring of any query.
 */
export function analyzeMissedSearches(
  requirementText: string,
  summary: ToolCallSummary,
): MissedSearchAnalysis {
  const expected = deriveExpectedSearchTerms(requirementText);
  const queriesJoined = summary.searchQueries.join('  ').toLowerCase();

  const missedConcepts: string[] = [];
  const missedPatterns: string[] = [];

  for (const concept of expected.concepts) {
    const entry = DOMAIN_KNOWLEDGE[concept];
    const covered =
      entry.expansions.some((e) => queriesJoined.includes(e.toLowerCase())) ||
      entry.triggers.some((t) => queriesJoined.includes(t.toLowerCase()));
    if (!covered) {
      missedConcepts.push(concept);
      // Surface a few representative tokens to retry with.
      for (const e of entry.expansions.slice(0, 4)) missedPatterns.push(e);
    }
  }

  // Named files that were never read are the strongest miss signal.
  const readNorm = summary.readPaths.map(normalizePath);
  const unreadNamedFiles = expected.namedFiles.filter(
    (f) => !readNorm.some((r) => r === f || r.endsWith('/' + f) || f.endsWith('/' + r)),
  );

  const suggestedSearches = buildSearchSuggestions(
    missedPatterns,
    expected.keywords,
    unreadNamedFiles,
  );

  return { missedConcepts, missedPatterns, suggestedSearches, unreadNamedFiles };
}

/** Compose concrete, deduplicated retry suggestions. */
export function buildSearchSuggestions(
  missedPatterns: string[],
  keywords: string[],
  unreadNamedFiles: string[],
): string[] {
  const out: string[] = [];
  for (const f of unreadNamedFiles) {
    out.push(`submission_read("${f}")  // the requirement names this file explicitly`);
  }
  if (missedPatterns.length > 0) {
    const uniq = [...new Set(missedPatterns)].slice(0, 8);
    out.push(`submission_search for code patterns: ${uniq.map((p) => `"${p}"`).join(', ')}`);
  }
  if (keywords.length > 0) {
    out.push(
      `submission_search for requirement keywords: ${keywords
        .slice(0, 5)
        .map((k) => `"${k}"`)
        .join(', ')}`,
    );
  }
  return out;
}
