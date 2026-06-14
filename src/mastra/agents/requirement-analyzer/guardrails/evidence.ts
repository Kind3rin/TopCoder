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
export function evaluateFalsePositive(input: FalsePositiveInput): FalsePositiveDetection {
  const { parsed, report, summary, config, index } = input;
  const docRequirement = isDocRequirement(input.requirementText ?? '');

  const claimedPaths = extractClaimedPaths(report);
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

    evidence.push({
      claimedPath: path,
      isCode: code,
      wasActuallyRead: wasRead,
      existsInIndex,
      snippetProvided: snippets.length > 0,
      snippetTraceable: null,
    });

    if (code && !wasRead) unreadClaimedPaths.push(path);
    if (existsInIndex === false) hallucinatedPaths.push(path);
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
      untraceableSnippets > 0);

  return {
    hasUnsupportedClaim,
    lacksCodeEvidence,
    docOnlyEvidence,
    unreadClaimedPaths,
    hallucinatedPaths,
    untraceableSnippets,
    evidence,
  };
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
