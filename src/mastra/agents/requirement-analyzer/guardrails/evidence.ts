/**
 * Evidence extraction and grounding checks.
 *
 * These pure functions turn an analysis report + tool-call history into the
 * detections consumed by the False-Positive and False-Negative guardrails.
 */

import type {
  EvidenceValidation,
  FalseNegativeDetection,
  FalseNegativeGuardrailConfig,
  FalsePositiveDetection,
  FalsePositiveGuardrailConfig,
  ParsedVerdict,
  ToolCallSummary,
} from './types';
import { classifyFile, isCodeFile, looksLikePath, normalizePath, pathWasRead } from './path-utils';
import { analyzeMissedSearches } from './domain-synonyms';
import { isNegativeConclusion, isPositiveConclusion } from './verdict';
import { tcAILogger } from '../../../../utils/logger';

// ============================================================================
// Extraction
// ============================================================================

/** Extract file paths cited as evidence in the report. */
export function extractClaimedPaths(report: string): string[] {
  const found = new Set<string>();

  // "**File:** `path`" or "File: path" patterns (the template's evidence rows).
  // These are the agent's deliberate citations, so a bare filename here counts.
  for (const m of report.matchAll(/\*\*?File:\*\*?\s*`?([^\n`|]+?)`?(?:\s|$|\|)/gi)) {
    const t = m[1].trim();
    if (looksLikePath(t)) found.add(normalizePath(t));
  }
  // Backticked tokens elsewhere in the prose only count as a cited path when
  // they contain a directory separator (e.g. `src/auth/jwt.ts`). A bare
  // backticked filename like `models.py` is usually an inline mention, not an
  // evidence citation, so we don't treat it as a verifiable claim (avoids
  // false "unread/hallucinated path" retries on otherwise-correct verdicts).
  for (const m of report.matchAll(/`([^`\n]+)`/g)) {
    const t = m[1].trim();
    if (t.includes('/') && looksLikePath(t)) found.add(normalizePath(t));
  }
  return [...found];
}

/**
 * Extract `file:symbol` references cited as evidence. The report template pairs
 * a `**File:** path` row with a following `**Symbol:** name` row; we associate
 * each symbol with the nearest preceding file. Symbols quoted as prose (e.g.
 * `"Gmail API" section`) are ignored — only identifier-like symbols count.
 */
export function extractClaimedSymbols(report: string): string[] {
  const out = new Set<string>();
  const lines = report.split('\n');
  let currentFile = '';
  for (const line of lines) {
    const fileM = line.match(/\*\*?File:\*\*?\s*`?([^\n`|]+?)`?\s*$/i);
    if (fileM && looksLikePath(fileM[1].trim())) {
      currentFile = normalizePath(fileM[1].trim());
      continue;
    }
    const symM = line.match(/\*\*?Symbol:\*\*?\s*`?([A-Za-z_$][\w$.]*)`?/i);
    if (symM && currentFile) {
      const sym = symM[1].trim();
      // Skip prose tokens like "section"/"API" that slipped through.
      if (/^[A-Za-z_$][\w$.]*$/.test(sym)) out.add(`${currentFile}:${sym}`);
    }
  }
  return [...out];
}

/** Extract fenced code blocks as { lang, code } evidence items. */
export function extractCodeSnippets(report: string): { lang: string; code: string }[] {
  const out: { lang: string; code: string }[] = [];
  for (const m of report.matchAll(/```([a-zA-Z0-9]*)\n([\s\S]*?)```/g)) {
    out.push({ lang: m[1] || '', code: m[2].trim() });
  }
  return out;
}

/** Count evidence items (file references + code blocks) in a report. */
export function countEvidenceItems(report: string): number {
  const fileRefs = (report.match(/\*\*?File:\*\*?/gi) ?? []).length;
  const codeBlocks = extractCodeSnippets(report).length;
  return fileRefs + codeBlocks;
}

// ============================================================================
// Optional index adapter (for hallucination detection at runtime)
// ============================================================================

export interface IndexView {
  /** Normalized set of indexed file paths. */
  files: Set<string>;
  /** Symbol identifiers like "file.ts:symbolName". */
  symbols?: Set<string>;
  /** Content actually read, keyed by normalized path (for snippet tracing). */
  readContents?: Map<string, string>;
  /**
   * Optional stub detector: given a read file's path + content, returns true
   * when the code is an unimplemented stub (empty body, `pass`, `TODO`, `throw
   * NotImplemented`, …). Injected by the processor so the pure logic stays
   * framework-free and unit-testable.
   */
  isStub?: (path: string, content: string) => boolean;
}

// ============================================================================
// False-Positive evaluation
// ============================================================================

export interface FalsePositiveInput {
  parsed: ParsedVerdict;
  report: string;
  summary: ToolCallSummary;
  config: FalsePositiveGuardrailConfig;
  index?: IndexView;
  /**
   * The requirement under analysis. When the requirement is itself a
   * documentation deliverable (e.g. "the README must document X"), reading a
   * doc file IS valid evidence, so the code-evidence demand is relaxed.
   */
  requirementText?: string;
}

/**
 * Heuristic: is the requirement satisfied by documentation rather than code?
 * Such requirements (write a README/guide, document an API, add an ADR) are
 * legitimately evidenced by reading docs, so the FP guardrail must not demand a
 * code read for them.
 */
export function isDocRequirement(requirementText: string): boolean {
  const t = (requirementText ?? '').toLowerCase();
  if (!t) return false;
  // A documentation noun paired with a deliverable verb, or an explicit doc file.
  const docNoun =
    /\b(readme|documentation|docs?|guide|tutorial|changelog|adr|runbook|wiki|comment|docstring|javadoc|jsdoc)\b/;
  const deliverableVerb = /\b(document|describe|explain|write|add|provide|include|update|maintain)\b/;
  const docFile = /\.(md|mdx|markdown|rst|adoc|txt)\b/;
  if (docFile.test(t)) return true;
  return docNoun.test(t) && deliverableVerb.test(t);
}

/**
 * Evaluate whether a positive verdict is properly grounded in code that was
 * actually read. Catches the canonical false positive: "Implemented" with zero
 * `submission_read` calls, or citing files/symbols that were never read (and,
 * when an index is provided, do not exist).
 */
/** A safe, all-negative detection used when the input is unusable. */
function emptyFalsePositiveDetection(): FalsePositiveDetection {
  return {
    hasUnsupportedClaim: false,
    lacksCodeEvidence: false,
    docOnlyEvidence: false,
    unreadClaimedPaths: [],
    hallucinatedPaths: [],
    hallucinatedSymbols: [],
    stubbedPaths: [],
    untraceableSnippets: 0,
    evidence: [],
  };
}

export function evaluateFalsePositive(input: FalsePositiveInput): FalsePositiveDetection {
  // Defensive guards: malformed input must never crash the guardrail. Without a
  // parseable report or a tool-call summary there is nothing to ground, so we
  // return an all-negative detection (the guardrail simply does not fire).
  if (!input || typeof input.report !== 'string' || !input.summary) {
    tcAILogger.warn('[false-positive] Missing report/summary — skipping evaluation');
    return emptyFalsePositiveDetection();
  }
  const { parsed, report, summary, config, index } = input;
  const docRequirement = isDocRequirement(input.requirementText ?? '');

  const claimedPaths = extractClaimedPaths(report);
  const claimedSymbols = extractClaimedSymbols(report);
  const snippets = extractCodeSnippets(report).filter(
    (s) => s.code.length >= config.minEvidenceLength,
  );

  const evidence: EvidenceValidation[] = [];
  const unreadClaimedPaths: string[] = [];
  const hallucinatedPaths: string[] = [];

  for (const path of claimedPaths) {
    const code = isCodeFile(path);
    const wasRead = pathWasRead(path, summary.readPaths);
    // A file that was actually read demonstrably exists, even if the index is
    // empty/unavailable — so never treat a read path as a hallucination.
    const existsInIndex = wasRead ? true : index ? indexHasFile(index, path) : null;

    // Confidence aggregates the per-path checks into a 0..1 signal (spec field).
    let confidenceScore = 0.5;
    if (wasRead) confidenceScore += 0.3;
    if (existsInIndex === true) confidenceScore += 0.2;
    if (existsInIndex === false) confidenceScore = 0;
    if (code && !wasRead) confidenceScore = Math.min(confidenceScore, 0.3);

    evidence.push({
      claimedPath: path,
      isCode: code,
      wasActuallyRead: wasRead,
      existsInIndex,
      snippetProvided: snippets.length > 0,
      snippetTraceable: null,
      confidenceScore: Math.max(0, Math.min(1, confidenceScore)),
    });

    if (code && !wasRead) unreadClaimedPaths.push(path);
    if (existsInIndex === false) hallucinatedPaths.push(path);
  }

  // Symbol-level grounding (spec REQ2: "AST symbol references must match indexed
  // data"). A cited `file:symbol` whose symbol is absent from the index — yet
  // whose file IS indexed (so the index is trustworthy for that file) — is a
  // hallucinated symbol. Symbols in files not in the index are left to the
  // path-level checks above to avoid double-counting.
  const hallucinatedSymbols: string[] = [];
  if (config.requireSymbolEvidence && index?.symbols && index.symbols.size > 0) {
    for (const ref of claimedSymbols) {
      const filePart = normalizePath(ref.slice(0, ref.lastIndexOf(':')));
      if (!indexHasFile(index, filePart)) continue; // unknown file: path checks own it
      if (!symbolInIndex(index.symbols, ref)) hallucinatedSymbols.push(ref);
    }
  }

  // Stub detection (spec REQ2: "the code should really do what the agent
  // claims"). For each cited code path that was read, run the injected stub
  // detector over its content; a positive verdict grounded in a stub is unsafe.
  const stubbedPaths: string[] = [];
  if (config.detectStubs && index?.isStub && index.readContents) {
    for (const path of claimedPaths) {
      if (!isCodeFile(path)) continue;
      const content = readContentFor(index.readContents, path);
      if (content && index.isStub(path, content)) stubbedPaths.push(path);
    }
  }

  // Snippet traceability: when we know what was read, a snippet that appears in
  // no read content is untraceable (possible hallucination).
  let untraceableSnippets = 0;
  if (index?.readContents && index.readContents.size > 0) {
    const haystack = [...index.readContents.values()].join('\n').replace(/\s+/g, ' ');
    for (const s of snippets) {
      const needle = firstSignificantLine(s.code);
      if (needle && !haystack.includes(needle.replace(/\s+/g, ' '))) untraceableSnippets++;
    }
  }

  const positive = isPositiveConclusion(parsed);
  const readCode = summary.readPaths.filter(isCodeFile).length;
  const claimedCode = claimedPaths.filter(isCodeFile);

  // `lacksCodeEvidence` only requires *some* read (readCount), so it already
  // accepts a doc read for documentation requirements. `docOnlyEvidence`, which
  // rejects doc-only evidence, must NOT fire for a documentation requirement —
  // there, doc-only evidence is exactly correct.
  const lacksCodeEvidence = positive && config.requireCodeEvidence && summary.readCount === 0;
  const docOnlyEvidence =
    !docRequirement &&
    positive &&
    claimedCode.length > 0 &&
    readCode === 0 &&
    claimedPaths.some((p) => classifyFile(p) === 'doc');

  const hasUnsupportedClaim =
    positive &&
    (lacksCodeEvidence ||
      docOnlyEvidence ||
      unreadClaimedPaths.length > config.maxUnverifiedPaths ||
      hallucinatedPaths.length > 0 ||
      hallucinatedSymbols.length > 0 ||
      stubbedPaths.length > 0 ||
      untraceableSnippets > 0);

  // Observability: log when a positive verdict is rejected and why, so the
  // guardrail's decisions are traceable in production logs.
  if (hasUnsupportedClaim) {
    tcAILogger.warn('[false-positive] Unsupported positive verdict detected', {
      lacksCodeEvidence,
      docOnlyEvidence,
      unreadClaimedPaths: unreadClaimedPaths.length,
      hallucinatedPaths: hallucinatedPaths.length,
      hallucinatedSymbols: hallucinatedSymbols.length,
      stubbedPaths: stubbedPaths.length,
      untraceableSnippets,
    });
  }

  return {
    hasUnsupportedClaim,
    lacksCodeEvidence,
    docOnlyEvidence,
    unreadClaimedPaths,
    hallucinatedPaths,
    hallucinatedSymbols,
    stubbedPaths,
    untraceableSnippets,
    evidence,
  };
}

/** Whether a cited `file:symbol` reference exists in the indexed symbol set. */
function symbolInIndex(symbols: Set<string>, ref: string): boolean {
  if (symbols.has(ref)) return true;
  // Tolerant match: same basename:symbol (the agent may shorten the dir prefix).
  const colon = ref.lastIndexOf(':');
  const file = ref.slice(0, colon);
  const sym = ref.slice(colon + 1);
  const base = file.slice(file.lastIndexOf('/') + 1);
  for (const s of symbols) {
    const sc = s.lastIndexOf(':');
    if (s.slice(sc + 1) !== sym) continue;
    const sf = s.slice(0, sc);
    if (sf === file || sf.endsWith('/' + file) || file.endsWith('/' + sf)) return true;
    if (sf.slice(sf.lastIndexOf('/') + 1) === base) return true;
  }
  return false;
}

/** Look up read content for a cited path, tolerant of dir-prefix differences. */
function readContentFor(readContents: Map<string, string>, path: string): string | null {
  const target = normalizePath(path);
  if (readContents.has(target)) return readContents.get(target)!;
  for (const [k, v] of readContents) {
    if (k.endsWith('/' + target) || target.endsWith('/' + k)) return v;
  }
  return null;
}

function indexHasFile(index: IndexView, path: string): boolean {
  const norm = normalizePath(path);
  if (index.files.has(norm)) return true;
  for (const f of index.files) {
    if (f.endsWith('/' + norm) || norm.endsWith('/' + f)) return true;
    if (f === norm) return true;
  }
  // Basename fallback for bare filenames.
  if (!norm.includes('/')) {
    const base = norm.slice(norm.lastIndexOf('/') + 1);
    for (const f of index.files) {
      if (f.slice(f.lastIndexOf('/') + 1) === base) return true;
    }
  }
  return false;
}

function firstSignificantLine(code: string): string | null {
  for (const line of code.split('\n')) {
    const t = line.trim();
    if (t.length >= 12 && !t.startsWith('//') && !t.startsWith('#') && !t.startsWith('*')) return t;
  }
  return null;
}

// ============================================================================
// False-Negative evaluation
// ============================================================================

export interface FalseNegativeInput {
  parsed: ParsedVerdict;
  requirementText: string;
  summary: ToolCallSummary;
  config: FalseNegativeGuardrailConfig;
  /** Number of code files in the indexed workspace (0 => empty/junk submission). */
  indexedFileCount: number;
  /**
   * Concatenated text the agent's tools surfaced (search hits + read content).
   * Scanned for `implementationIndicators`: a real implementation showing up in
   * tool output while the agent concludes negative is a strong false-negative.
   */
  toolResultText?: string;
}

export interface FalseNegativeResult extends FalseNegativeDetection {
  /** True when the guardrail should request a retry. */
  shouldRetry: boolean;
  /** True when the workspace looks empty/junk and the guardrail steps aside. */
  workspaceEmpty: boolean;
  reasons: string[];
}

/**
 * Evaluate whether a negative ("not found"/PARTIAL/MISSING) conclusion was
 * reached without sufficient investigation. Guards against the empty-workspace
 * dead-loop by stepping aside when there is genuinely nothing to read.
 */
export function evaluateFalseNegative(input: FalseNegativeInput): FalseNegativeResult {
  const { parsed, requirementText, summary, config, indexedFileCount } = input;

  const missed = analyzeMissedSearches(requirementText, summary);
  const reasons: string[] = [];

  const negative = isNegativeConclusion(parsed, config.negativeScoreThreshold);
  const workspaceEmpty = indexedFileCount <= config.emptyWorkspaceFileThreshold;

  // Implementation-indicator scan (spec REQ1): real code surfaced by the tools
  // while the agent still concluded negative ⇒ it overlooked an implementation.
  const indicators = config.implementationIndicators ?? [];
  if (input.toolResultText && indicators.some((re) => re.test(input.toolResultText!))) {
    reasons.push(
      'tool results contain implementation indicators (class/function/route/SQL) — re-examine before concluding not-implemented',
    );
  }

  if (summary.searchCount < config.minSearchAttempts) {
    reasons.push(
      `only ${summary.searchCount} search(es) performed (min ${config.minSearchAttempts})`,
    );
  }
  if (summary.readCount < config.minReadAttempts) {
    reasons.push(
      `only ${summary.readCount} submission_read call(s) (min ${config.minReadAttempts}) — search snippets are not sufficient evidence`,
    );
  }
  if (missed.unreadNamedFiles.length > 0) {
    reasons.push(`requirement names file(s) never read: ${missed.unreadNamedFiles.join(', ')}`);
  }
  if (missed.missedConcepts.length > 0) {
    reasons.push(`did not search for concept(s): ${missed.missedConcepts.join(', ')}`);
  }

  const hasInsufficientSearch = reasons.length > 0;
  // Only act on negative conclusions; never block a positive one here.
  // Never loop forever on an empty/junk workspace.
  const shouldRetry = negative && hasInsufficientSearch && !workspaceEmpty;

  return {
    hasInsufficientSearch,
    missedPatterns: missed.missedPatterns,
    suggestedSearches: missed.suggestedSearches,
    unreadNamedFiles: missed.unreadNamedFiles,
    summary,
    shouldRetry,
    workspaceEmpty,
    reasons,
  };
}
