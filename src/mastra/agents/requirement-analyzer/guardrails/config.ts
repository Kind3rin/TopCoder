/**
 * Centralised, environment-overridable defaults for every guardrail.
 *
 * Keeping configuration in one place makes the guardrails easy to tune for a
 * given model/deployment (e.g. a smaller context window) without touching the
 * processor logic.
 */

import type {
  FalseNegativeGuardrailConfig,
  FalsePositiveGuardrailConfig,
  OutputQualityGuardrailConfig,
  ConsistencyGuardrailConfig,
  ContextWindowGuardrailConfig,
} from './types';

/** Parse an integer env var with a fallback. */
function envInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : fallback;
}

/** Parse a float env var with a fallback. */
function envFloat(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = Number.parseFloat(raw);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * The Ollama/qwen3:4b-instruct context window the challenge targets.
 * MAX_CONTEXT_SIZE governs both the model `num_ctx` and the tool-result budget.
 */
export const MAX_CONTEXT_SIZE = envInt('MAX_CONTEXT_SIZE', 43960);

/** Required headings every analysis report must contain. */
export const DEFAULT_REQUIRED_SECTIONS = [
  'Requirement Summary',
  'Implementation Evidence',
  'Constraint Verification',
  'Coverage Assessment',
];

/**
 * Tool-result patterns that signal a real implementation (spec REQ1:
 * `implementationIndicators`). If any appears in search/read output yet the
 * agent still concludes negative, the conclusion is under-investigated.
 */
export const DEFAULT_IMPLEMENTATION_INDICATORS: RegExp[] = [
  /\b(?:class|interface|def|func(?:tion)?|async\s+def)\s+\w+/i,
  /\b(?:export|public|private|protected)\s+(?:class|function|const|async)/i,
  /@(?:app\.(?:get|post|put|delete)|router\.|RestController|RequestMapping)/i,
  /\b(?:CREATE\s+TABLE|INSERT\s+INTO|FOREIGN\s+KEY)\b/i,
];

/**
 * Justification phrasings that hint at over-claiming / hallucination (spec
 * REQ2: `hallucinationIndicators`) — e.g. asserting coverage while admitting
 * the evidence is indirect or assumed.
 */
export const DEFAULT_HALLUCINATION_INDICATORS: RegExp[] = [
  /\b(?:likely|presumably|should\s+(?:be|have)|appears?\s+to|seems?\s+to|assume[ds]?)\b/i,
  /\b(?:based\s+on\s+the\s+(?:docs?|documentation|readme)|per\s+the\s+docs?)\b/i,
  /\b(?:probably|I\s+believe|it\s+is\s+implied)\b/i,
];

export const falseNegativeConfig: FalseNegativeGuardrailConfig = {
  minSearchAttempts: envInt('FN_MIN_SEARCH_ATTEMPTS', 2),
  minReadAttempts: envInt('FN_MIN_READ_ATTEMPTS', 1),
  negativeScoreThreshold: envFloat('FN_NEGATIVE_SCORE_THRESHOLD', 0.5),
  implementationIndicators: DEFAULT_IMPLEMENTATION_INDICATORS,
  maxRetries: envInt('FN_MAX_RETRIES', 2),
  emptyWorkspaceFileThreshold: envInt('FN_EMPTY_WORKSPACE_FILES', 1),
};

export const falsePositiveConfig: FalsePositiveGuardrailConfig = {
  requireCodeEvidence: process.env.FP_REQUIRE_CODE_EVIDENCE !== 'false',
  minEvidenceLength: envInt('FP_MIN_EVIDENCE_LENGTH', 20),
  maxUnverifiedPaths: envInt('FP_MAX_UNVERIFIED_PATHS', 0),
  requireSymbolEvidence: process.env.FP_REQUIRE_SYMBOL_EVIDENCE !== 'false',
  detectStubs: process.env.FP_DETECT_STUBS !== 'false',
  hallucinationIndicators: DEFAULT_HALLUCINATION_INDICATORS,
  maxRetries: envInt('FP_MAX_RETRIES', 2),
};

export const outputQualityConfig: OutputQualityGuardrailConfig = {
  requiredSections: DEFAULT_REQUIRED_SECTIONS,
  minEvidenceItems: envInt('OQ_MIN_EVIDENCE_ITEMS', 1),
  // Default 2: a positive finding must cite at least two traceable evidence
  // items. One citation can be coincidental; two is the smallest corroborating
  // set. Override via OQ_MIN_EVIDENCE_PER_FINDING.
  minEvidencePerFinding: envInt('OQ_MIN_EVIDENCE_PER_FINDING', 2),
  minQualityScore: envFloat('OQ_MIN_QUALITY_SCORE', 0.6),
  qualityThresholds: {
    minCompleteness: envFloat('OQ_MIN_COMPLETENESS', 0.75),
    minEvidence: envFloat('OQ_MIN_EVIDENCE', 0.5),
    minClarity: envFloat('OQ_MIN_CLARITY', 0.5),
  },
  maxEmptyResponseRetries: envInt('OQ_MAX_EMPTY_RETRIES', 2),
  maxStructureRetries: envInt('OQ_MAX_STRUCTURE_RETRIES', 1),
};

export const consistencyConfig: ConsistencyGuardrailConfig = {
  scoreQuantum: envFloat('CONSISTENCY_SCORE_QUANTUM', 0.05),
  scoreTolerance: envFloat('CONSISTENCY_SCORE_TOLERANCE', 0.1),
  maxRetries: envInt('CONSISTENCY_MAX_RETRIES', 1),
};

export const contextWindowConfig: ContextWindowGuardrailConfig = {
  reserveTokens: envInt('CONTEXT_RESERVE_TOKENS', 8000),
  maxToolResultTokens: envInt(
    'MAX_TOOL_RESULT_TOKENS',
    Math.max(4000, MAX_CONTEXT_SIZE - envInt('CONTEXT_RESERVE_TOKENS', 8000)),
  ),
};
