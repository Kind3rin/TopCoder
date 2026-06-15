/**
 * Shared types and configuration for the Requirement Analyzer guardrails.
 *
 * The guardrails are deterministic (no LLM calls) so they add minimal latency
 * and never introduce a second model into the pipeline. They operate on:
 *   - the agent's textual analysis report (the "conclusion" step), and
 *   - the tool-call history reconstructed from the thread's message list.
 *
 * All configuration is overridable via environment variables so operators can
 * tune behaviour per deployment without code changes.
 */

import { z } from 'zod';

// ============================================================================
// Verdicts
// ============================================================================

/** Canonical coverage verdicts produced by the analyzer. */
export type Verdict = 'covered' | 'partial' | 'missing' | 'unknown';

/** A parsed verdict together with its coverage score and supporting text. */
export interface ParsedVerdict {
  verdict: Verdict;
  /** Overall coverage score in the 0..1 range, or null when not stated. */
  score: number | null;
  justification: string;
  /** True when the report explicitly states a verdict token. */
  explicit: boolean;
}

// ============================================================================
// Tool-call history
// ============================================================================

/**
 * A normalized record of a single tool invocation made by the agent.
 * Reconstructed either from the live Mastra message list (runtime) or from a
 * persisted `toolUsage.calls` array (tests / replay).
 */
export interface ToolCallRecord {
  toolName: string;
  args: Record<string, unknown>;
  /** Whether the call produced any usable result (false on error). */
  success: boolean;
  /** True when a search returned zero hits or a read returned an error. */
  empty: boolean;
  /** Paths surfaced by the call (search hits, or the path read). */
  paths: string[];
  step: number;
}

/** Aggregated view over a thread's tool-call history. */
export interface ToolCallSummary {
  totalCalls: number;
  searchCount: number;
  readCount: number;
  verifyCount: number;
  /** Lower-cased search queries, in call order. */
  searchQueries: string[];
  emptySearches: number;
  nonEmptySearches: number;
  /** Normalized paths that were actually read via submission_read. */
  readPaths: string[];
  /** Normalized paths surfaced by submission_search. */
  searchPaths: string[];
  records: ToolCallRecord[];
}

// ============================================================================
// Guardrail configs (mirrors the abstract interfaces from the challenge spec)
// ============================================================================

export interface FalseNegativeGuardrailConfig {
  /** Minimum distinct search attempts before "not found" is allowed. */
  minSearchAttempts: number;
  /** Minimum submission_read calls before a negative verdict is allowed. */
  minReadAttempts: number;
  /** Coverage score at/under which a verdict is treated as "negative". */
  negativeScoreThreshold: number;
  /**
   * Regexes that, when present in tool results, indicate a real implementation
   * the agent may have overlooked (spec: `implementationIndicators`). A negative
   * verdict reached while such an indicator appeared in search/read output is
   * treated as under-investigated and triggers a retry.
   */
  implementationIndicators: RegExp[];
  /** Maximum guardrail-triggered retries before accepting the conclusion. */
  maxRetries: number;
  /**
   * If the indexed workspace has at most this many code files, the workspace
   * is treated as empty/junk and the guardrail steps aside (no retries) to
   * avoid an infinite "search-for-nothing" loop.
   */
  emptyWorkspaceFileThreshold: number;
}

export interface FalsePositiveGuardrailConfig {
  /** Require at least one submission_read of code before a positive verdict. */
  requireCodeEvidence: boolean;
  /** Minimum length (chars) for a code snippet to count as evidence. */
  minEvidenceLength: number;
  /** Max claimed-but-unread code files tolerated before triggering a retry. */
  maxUnverifiedPaths: number;
  /** Cross-check cited `file:symbol` refs against the AST index (spec REQ2). */
  requireSymbolEvidence: boolean;
  /** Flag positive verdicts grounded in code that is an unimplemented stub. */
  detectStubs: boolean;
  /**
   * Regexes that, if matched in the report justification, indicate possible
   * hallucination/over-claiming (spec: `hallucinationIndicators`).
   */
  hallucinationIndicators: RegExp[];
  /** Maximum guardrail-triggered retries before accepting the conclusion. */
  maxRetries: number;
}

export interface OutputQualityGuardrailConfig {
  /** Section headings that must be present and non-empty. */
  requiredSections: string[];
  /** Minimum number of evidence items (file refs / code blocks) overall. */
  minEvidenceItems: number;
  /** Minimum evidence items required to support a positive finding (spec). */
  minEvidencePerFinding: number;
  /** Quality score (0..1) under which a retry is requested. */
  minQualityScore: number;
  /**
   * Per-dimension thresholds (spec: `qualityThresholds`). A report failing any
   * one of these (in addition to the blended `minQualityScore`) is retried.
   */
  qualityThresholds: {
    minCompleteness: number;
    minEvidence: number;
    minClarity: number;
  };
  /** Retries for empty responses. */
  maxEmptyResponseRetries: number;
  /** Retries for structurally invalid reports. */
  maxStructureRetries: number;
}

export interface ConsistencyGuardrailConfig {
  /** Rounding granularity applied to coverage scores (e.g. 0.05). */
  scoreQuantum: number;
  /** Max absolute score delta still considered "consistent". */
  scoreTolerance: number;
  /** Maximum guardrail-triggered retries before accepting the conclusion. */
  maxRetries: number;
}

export interface ContextWindowGuardrailConfig {
  /** Hard token budget for tool results (defaults to MAX_CONTEXT_SIZE - reserve). */
  maxToolResultTokens: number;
  /** Tokens reserved for the system prompt, requirement and model answer. */
  reserveTokens: number;
}

// ============================================================================
// Validation result shapes (surfaced for diagnostics / tests)
// ============================================================================

export interface FalseNegativeDetection {
  hasInsufficientSearch: boolean;
  missedPatterns: string[];
  suggestedSearches: string[];
  unreadNamedFiles: string[];
  summary: ToolCallSummary;
}

/**
 * The verification record for ONE piece of evidence cited in a report (a
 * `file:symbol` reference or code snippet). The False-Positive guardrail builds
 * one of these per claimed citation and aggregates them: a positive verdict is
 * only trusted when its evidence was actually read (`wasActuallyRead`), points
 * at real code (`isCode`, `existsInIndex`), and the cited snippet is traceable
 * back to the file (`snippetTraceable`). `confidenceScore` (0..1) rolls these
 * checks into a single number used by the guardrail's decision logic.
 */
export interface EvidenceValidation {
  /** Aliased as `claimedFilePath` in the spec interface. */
  claimedPath: string;
  isCode: boolean;
  /** Spec: `wasActuallyRead`. */
  wasActuallyRead: boolean;
  existsInIndex: boolean | null;
  /** Spec: `codeSnippetProvided`. */
  snippetProvided: boolean;
  /** Spec: `snippetMatchesFile` — null when not determinable. */
  snippetTraceable: boolean | null;
  /** Spec: `confidenceScore` (0..1) aggregating the checks above. */
  confidenceScore: number;
}

export interface FalsePositiveDetection {
  hasUnsupportedClaim: boolean;
  /** Positive verdict with zero code reads. */
  lacksCodeEvidence: boolean;
  /** Evidence cites only documentation, no code. */
  docOnlyEvidence: boolean;
  unreadClaimedPaths: string[];
  hallucinatedPaths: string[];
  /** Cited `file:symbol` references not present in the AST index. */
  hallucinatedSymbols: string[];
  /** Cited code paths that were read but look like unimplemented stubs. */
  stubbedPaths: string[];
  untraceableSnippets: number;
  evidence: EvidenceValidation[];
}

export type OutputIssueSeverity = 'error' | 'warning';

export interface OutputIssue {
  severity: OutputIssueSeverity;
  field: string;
  message: string;
  suggestion: string;
}

export interface OutputValidation {
  schemaValid: boolean;
  sectionsPresent: string[];
  sectionsMissing: string[];
  evidenceCount: number;
  qualityScore: number;
  hasVerdict: boolean;
  hasScore: boolean;
  issues: OutputIssue[];
}

// ============================================================================
// Structured analysis schema (used by the Output Quality guardrail)
// ============================================================================

/**
 * Minimal schema describing the *parsed* shape of a valid analysis report.
 * The analyzer emits Markdown; this schema validates the structured view we
 * extract from it, satisfying the "outputSchema: z.ZodSchema" requirement.
 */
export const analysisReportSchema = z.object({
  verdict: z.enum(['covered', 'partial', 'missing']),
  score: z.number().min(0).max(1),
  sectionsPresent: z.array(z.string()),
  evidenceCount: z.number().int().min(0),
  justification: z.string().min(1),
});

export type AnalysisReport = z.infer<typeof analysisReportSchema>;
