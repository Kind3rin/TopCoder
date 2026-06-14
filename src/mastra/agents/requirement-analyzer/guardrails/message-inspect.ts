/**
 * Runtime adapter: turn a live Mastra message list into the framework-agnostic
 * structures the pure guardrail logic consumes. Imports only *types* from
 * Mastra (erased at compile time), so it never pulls the framework into tests.
 */

import type { MastraToolInvocationPart } from '@mastra/core/agent/message-list';
import type { ToolCallRecord } from './types';
import { extractResultPaths } from './tool-history';
import { normalizePath } from './path-utils';

/** Anything exposing Mastra's `get.all.db()` accessor. */
export interface MessageListLike {
  get: { all: { db: () => MessageLike[] } };
}

interface MessageLike {
  id?: string;
  role?: string;
  content?: { parts?: unknown[] } | unknown;
}

/** Reconstruct the ordered tool-call history from the thread. */
export function collectToolCallRecords(messageList: MessageListLike): ToolCallRecord[] {
  const records: ToolCallRecord[] = [];
  let step = 0;

  for (const msg of safeMessages(messageList)) {
    const parts = getParts(msg);
    for (const part of parts) {
      const p = part as { type?: string };
      if (p.type !== 'tool-invocation') continue;
      const inv = (part as MastraToolInvocationPart).toolInvocation;
      if (!inv || inv.state !== 'result') continue;

      const args = (inv.args ?? {}) as Record<string, unknown>;
      const result = inv.result;
      records.push({
        toolName: inv.toolName,
        args,
        success: !isError(result),
        empty: isEmpty(inv.toolName, result),
        paths: extractResultPaths(inv.toolName, result),
        step: step++,
      });
    }
  }
  return records;
}

/** Map normalized path -> read content (for snippet traceability checks). */
export function buildReadContents(messageList: MessageListLike): Map<string, string> {
  const out = new Map<string, string>();
  for (const msg of safeMessages(messageList)) {
    for (const part of getParts(msg)) {
      const p = part as { type?: string };
      if (p.type !== 'tool-invocation') continue;
      const inv = (part as MastraToolInvocationPart).toolInvocation;
      if (!inv || inv.state !== 'result' || inv.toolName !== 'submission_read') continue;
      const r = inv.result as Record<string, unknown> | undefined;
      if (!r) continue;
      const path =
        typeof r.filePath === 'string'
          ? r.filePath
          : typeof r.symbolPath === 'string'
            ? r.symbolPath
            : undefined;
      const content = extractContent(r);
      if (path && content) out.set(normalizePath(path), content);
    }
  }
  return out;
}

/** The first user message's text — the requirement under analysis. */
export function getRequirementText(messageList: MessageListLike): string {
  for (const msg of safeMessages(messageList)) {
    if (msg.role !== 'user') continue;
    const text = getText(msg);
    if (text.trim()) return text;
  }
  return '';
}

// ---------------------------------------------------------------------------

function safeMessages(messageList: MessageListLike): MessageLike[] {
  try {
    return messageList.get.all.db() ?? [];
  } catch {
    return [];
  }
}

function getParts(msg: MessageLike): unknown[] {
  const content = msg.content as { parts?: unknown[] } | undefined;
  return Array.isArray(content?.parts) ? content!.parts! : [];
}

function getText(msg: MessageLike): string {
  const parts = getParts(msg);
  const chunks: string[] = [];
  for (const part of parts) {
    const p = part as { type?: string; text?: string };
    if (p.type === 'text' && typeof p.text === 'string') chunks.push(p.text);
  }
  if (chunks.length) return chunks.join('\n');
  const content = msg.content;
  return typeof content === 'string' ? content : '';
}

function extractContent(r: Record<string, unknown>): string {
  if (typeof r.content === 'string') return r.content;
  const symbol = r.symbol as Record<string, unknown> | undefined;
  if (symbol && typeof symbol.body === 'string') return symbol.body;
  return '';
}

function isError(result: unknown): boolean {
  return (
    !!result &&
    typeof result === 'object' &&
    typeof (result as Record<string, unknown>).error === 'string'
  );
}

function isEmpty(toolName: string, result: unknown): boolean {
  if (!result || typeof result !== 'object') return false;
  const r = result as Record<string, unknown>;
  if (toolName === 'submission_search') {
    const files = Array.isArray(r.files) ? r.files : [];
    const docs = Array.isArray(r.documents) ? r.documents : [];
    return files.length === 0 && docs.length === 0;
  }
  if (toolName === 'submission_read') {
    return typeof r.error === 'string' && r.error.length > 0;
  }
  return false;
}
