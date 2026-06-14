/**
 * Tool-call history reconstruction and summarization.
 *
 * `summarizeToolCalls` is the pure core consumed by every evidence-based
 * guardrail. `recordsFromUsageCalls` rebuilds history from a persisted
 * `toolUsage.calls` array (used by tests and trace replay), while the live
 * Mastra message-list adapter lives in `message-inspect.ts`.
 */

import type { ToolCallRecord, ToolCallSummary } from './types';
import { normalizePath } from './path-utils';

const SEARCH_TOOL = 'submission_search';
const READ_TOOL = 'submission_read';
const VERIFY_TOOL = 'verify_evidence';

/** Build an aggregated summary from raw tool-call records. */
export function summarizeToolCalls(records: ToolCallRecord[]): ToolCallSummary {
  const searchQueries: string[] = [];
  const readPaths: string[] = [];
  const searchPaths: string[] = [];
  let searchCount = 0;
  let readCount = 0;
  let verifyCount = 0;
  let emptySearches = 0;

  for (const r of records) {
    if (isSearch(r.toolName)) {
      searchCount++;
      const q = typeof r.args.query === 'string' ? r.args.query.trim().toLowerCase() : '';
      if (q) searchQueries.push(q);
      if (r.empty) emptySearches++;
      for (const p of r.paths) searchPaths.push(normalizePath(p));
    } else if (isRead(r.toolName)) {
      readCount++;
      const p = typeof r.args.path === 'string' ? r.args.path : '';
      if (p) readPaths.push(normalizePath(p));
      for (const rp of r.paths) readPaths.push(normalizePath(rp));
    } else if (r.toolName === VERIFY_TOOL) {
      verifyCount++;
    }
  }

  return {
    totalCalls: records.length,
    searchCount,
    readCount,
    verifyCount,
    searchQueries,
    emptySearches,
    nonEmptySearches: searchCount - emptySearches,
    readPaths: dedupe(readPaths),
    searchPaths: dedupe(searchPaths),
    records,
  };
}

// Exact id matching: the deterministic support tools (`suggest_searches`,
// `verify_evidence`) must NOT count as real searches/reads, otherwise the agent
// could satisfy the false-negative minimums without ever touching the codebase.
function isSearch(name: string): boolean {
  return name === SEARCH_TOOL;
}

function isRead(name: string): boolean {
  return name === READ_TOOL;
}

function dedupe(items: string[]): string[] {
  return [...new Set(items.filter(Boolean))];
}

/**
 * The persisted/serialized shape of a single tool call as found in
 * `toolUsage.calls` within a requirements-analysis report.
 */
export interface PersistedToolCall {
  toolName: string;
  args?: Record<string, unknown>;
  success?: boolean;
  result?: unknown;
}

/** Rebuild `ToolCallRecord`s from a persisted `toolUsage.calls` array. */
export function recordsFromUsageCalls(calls: PersistedToolCall[]): ToolCallRecord[] {
  return calls.map((c, i) => {
    const args = (c.args ?? {}) as Record<string, unknown>;
    const paths = extractResultPaths(c.toolName, c.result);
    const empty = isEmptyResult(c.toolName, c.result, c.success);
    return {
      toolName: c.toolName,
      args,
      success: c.success !== false,
      empty,
      paths,
      step: i,
    };
  });
}

/** Pull the paths a tool result surfaced (best-effort across known shapes). */
export function extractResultPaths(toolName: string, result: unknown): string[] {
  const out: string[] = [];
  if (!result || typeof result !== 'object') return out;
  const r = result as Record<string, unknown>;

  if (isSearch(toolName)) {
    for (const f of asArray(r.files)) {
      const file = f as Record<string, unknown>;
      if (typeof file.filePath === 'string') out.push(file.filePath);
      for (const s of asArray(file.symbols)) {
        const sym = s as Record<string, unknown>;
        if (typeof sym.symbolPath === 'string') out.push(sym.symbolPath);
      }
    }
    for (const d of asArray(r.documents)) {
      const doc = d as Record<string, unknown>;
      if (typeof doc.filePath === 'string') out.push(doc.filePath);
    }
  } else if (isRead(toolName)) {
    if (typeof r.filePath === 'string') out.push(r.filePath);
    if (typeof r.symbolPath === 'string') out.push(r.symbolPath);
  }
  return out;
}

function isEmptyResult(toolName: string, result: unknown, success?: boolean): boolean {
  if (success === false) return true;
  if (!result || typeof result !== 'object') return false;
  const r = result as Record<string, unknown>;
  if (isSearch(toolName)) {
    const files = asArray(r.files);
    const docs = asArray(r.documents);
    return files.length === 0 && docs.length === 0;
  }
  if (isRead(toolName)) {
    return typeof r.error === 'string' && r.error.length > 0;
  }
  return false;
}

function asArray(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}
