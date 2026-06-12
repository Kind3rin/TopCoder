#!/usr/bin/env tsx
/**
 * Generates a LibSQL artifact at src/mastra/public/guardrail-traces.db that
 * records the guardrail verdicts for every requirement in the provided
 * test-data (the real false-positive and false-negative reviewer reports).
 *
 * This is an *offline, deterministic* verification trace — it replays the
 * production model's recorded analyses (report text + tool-call history) through
 * the guardrails without needing Ollama, so the artifact can be regenerated in
 * CI and inspected by reviewers:
 *
 *   pnpm dlx tsx scripts/generate-guardrail-traces.ts
 *
 * For full *agent-run* LibSQL traces (memory + observability) see README.md →
 * "Generating LibSQL trace artifacts", which runs the live workflow on Ollama.
 */

import { createClient } from '@libsql/client';
import { readFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  summarizeToolCalls,
  recordsFromUsageCalls,
} from '../src/mastra/agents/requirement-analyzer/guardrails/tool-history';
import { parseVerdict } from '../src/mastra/agents/requirement-analyzer/guardrails/verdict';
import {
  evaluateFalseNegative,
  evaluateFalsePositive,
} from '../src/mastra/agents/requirement-analyzer/guardrails/evidence';
import { validateReportStructure } from '../src/mastra/agents/requirement-analyzer/guardrails/report-schema';
import { canonicalizeResult } from '../src/mastra/agents/requirement-analyzer/guardrails/consistency';
import {
  falseNegativeConfig,
  falsePositiveConfig,
  DEFAULT_REQUIRED_SECTIONS,
} from '../src/mastra/agents/requirement-analyzer/guardrails/config';

interface Case {
  id: string;
  requirementText: string;
  report: string;
  toolCalls: { toolName: string; args?: Record<string, unknown>; success?: boolean }[];
  status: string;
  coverageScore: number;
}

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '..');
const fixturesDir = join(repoRoot, 'tests', 'guardrails', 'fixtures');
const outDir = join(repoRoot, 'src', 'mastra', 'public');
const outFile = join(outDir, 'guardrail-traces.db');

function load(name: string): Case[] {
  return JSON.parse(readFileSync(join(fixturesDir, name), 'utf-8')) as Case[];
}

async function main() {
  mkdirSync(outDir, { recursive: true });
  const db = createClient({ url: `file:${outFile}` });

  await db.execute('DROP TABLE IF EXISTS guardrail_traces');
  await db.execute('DROP TABLE IF EXISTS guardrail_runs');
  await db.execute(`
    CREATE TABLE guardrail_traces (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      created_at TEXT NOT NULL,
      dataset TEXT NOT NULL,
      requirement_id TEXT NOT NULL,
      original_status TEXT,
      original_score REAL,
      parsed_verdict TEXT,
      search_count INTEGER,
      read_count INTEGER,
      fn_should_retry INTEGER,
      fn_reasons TEXT,
      fp_unsupported INTEGER,
      fp_lacks_code_evidence INTEGER,
      fp_unread_paths TEXT,
      oq_quality_score REAL,
      oq_schema_valid INTEGER,
      canonical_verdict TEXT,
      canonical_score REAL
    )
  `);
  await db.execute(`
    CREATE TABLE guardrail_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      created_at TEXT NOT NULL,
      dataset TEXT NOT NULL,
      requirements INTEGER,
      fn_retries INTEGER,
      fp_blocks INTEGER
    )
  `);

  const datasets: { dataset: string; file: string }[] = [
    { dataset: 'false-negative', file: 'false-negative-cases.json' },
    { dataset: 'false-positive', file: 'false-positive-cases.json' },
  ];

  const now = new Date().toISOString();

  for (const { dataset, file } of datasets) {
    const cases = load(file);
    let fnRetries = 0;
    let fpBlocks = 0;

    for (const c of cases) {
      const parsed = parseVerdict(c.report);
      const summary = summarizeToolCalls(recordsFromUsageCalls(c.toolCalls));

      const fn = evaluateFalseNegative({
        parsed,
        requirementText: c.requirementText,
        summary,
        config: falseNegativeConfig,
        indexedFileCount: 50,
      });
      const fp = evaluateFalsePositive({
        parsed,
        report: c.report,
        summary,
        config: falsePositiveConfig,
      });
      const oq = validateReportStructure(c.report, DEFAULT_REQUIRED_SECTIONS, 1);
      const canon = canonicalizeResult(parsed);

      if (fn.shouldRetry) fnRetries++;
      if (fp.hasUnsupportedClaim) fpBlocks++;

      await db.execute({
        sql: `INSERT INTO guardrail_traces (
          created_at, dataset, requirement_id, original_status, original_score, parsed_verdict,
          search_count, read_count, fn_should_retry, fn_reasons, fp_unsupported,
          fp_lacks_code_evidence, fp_unread_paths, oq_quality_score, oq_schema_valid,
          canonical_verdict, canonical_score
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        args: [
          now,
          dataset,
          c.id,
          c.status,
          c.coverageScore,
          parsed.verdict,
          summary.searchCount,
          summary.readCount,
          fn.shouldRetry ? 1 : 0,
          fn.reasons.join(' | '),
          fp.hasUnsupportedClaim ? 1 : 0,
          fp.lacksCodeEvidence ? 1 : 0,
          fp.unreadClaimedPaths.join(', '),
          oq.qualityScore,
          oq.schemaValid ? 1 : 0,
          canon.verdict,
          canon.score,
        ],
      });
    }

    await db.execute({
      sql: `INSERT INTO guardrail_runs (created_at, dataset, requirements, fn_retries, fp_blocks)
            VALUES (?,?,?,?,?)`,
      args: [now, dataset, cases.length, fnRetries, fpBlocks],
    });

    console.log(
      `[${dataset}] requirements=${cases.length} fn_retries=${fnRetries} fp_blocks=${fpBlocks}`,
    );
  }

  const total = await db.execute('SELECT COUNT(*) AS n FROM guardrail_traces');
  console.log(`Wrote ${total.rows[0].n} guardrail traces -> ${outFile}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
