/**
 * suggest_searches — a deterministic "smart" tool supporting False-Negative
 * minimization. Given the requirement text, it returns the domain-expanded
 * search terms and code patterns the agent should try (e.g. "authentication"
 * -> "jwt", "login", "session"), plus any file paths the requirement names
 * explicitly. Cheap, no LLM, no I/O — pure domain knowledge.
 */

import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import { deriveExpectedSearchTerms } from '../guardrails/domain-synonyms';

export const suggestSearchesTool = createTool({
  id: 'suggest_searches',
  description:
    'Suggest concrete code-pattern search queries for a requirement before concluding it is missing. ' +
    'Expands concepts into the literal tokens that actually appear in code (e.g. "authentication" -> ' +
    '"jwt", "login", "session") and lists files the requirement names explicitly. Use this when initial ' +
    'searches return little, to avoid false "not found" conclusions.',
  inputSchema: z.object({
    requirement: z
      .string()
      .describe(
        'The requirement text (title + description + constraints) to expand into searches.',
      ),
  }),
  outputSchema: z.object({
    concepts: z.array(z.string()),
    suggestedQueries: z.array(z.string()),
    namedFiles: z.array(z.string()),
    keywords: z.array(z.string()),
  }),
  execute: async ({ requirement }) => {
    const expected = deriveExpectedSearchTerms(requirement ?? '');
    return {
      concepts: expected.concepts,
      suggestedQueries: expected.terms,
      namedFiles: expected.namedFiles,
      keywords: expected.keywords,
    };
  },
});
