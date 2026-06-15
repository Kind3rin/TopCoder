/**
 * Shared fixtures + helpers for the real-data regression tests.
 *
 * The real-data suite is split by guardrail for maintainability:
 *  - real-data-false-negative.test.ts  (False-NEGATIVE submission)
 *  - real-data-false-positive.test.ts  (False-POSITIVE submission)
 *
 * Both import the loaders/helpers from here so the fixture wiring lives in one
 * place. Fixtures (tests/guardrails/fixtures/*.json) are extracted verbatim
 * from the `requirementAnalyzer` report text and `toolUsage.calls` of the
 * provided artifacts, so the assertions reflect the production model's actual
 * behaviour.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  summarizeToolCalls,
  recordsFromUsageCalls,
} from '../../src/mastra/agents/requirement-analyzer/guardrails/tool-history.ts';

export interface Case {
  id: string;
  requirementText: string;
  report: string;
  toolCalls: { toolName: string; args?: Record<string, unknown>; success?: boolean }[];
  status: string;
  coverageScore: number;
}

const here = dirname(fileURLToPath(import.meta.url));

/** Load a fixture file (an array of real, captured analysis cases). */
export function load(name: string): Case[] {
  return JSON.parse(readFileSync(join(here, 'fixtures', name), 'utf-8')) as Case[];
}

/** Look up a single case by its requirement id, failing loudly if absent. */
export function byId(cases: Case[], id: string): Case {
  const c = cases.find((x) => x.id === id);
  if (!c) throw new Error(`fixture ${id} not found`);
  return c;
}

/** Build a tool-call summary from a case's captured `toolUsage.calls`. */
export function summaryFor(c: Case) {
  return summarizeToolCalls(recordsFromUsageCalls(c.toolCalls));
}
