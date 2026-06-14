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

export const falseNegativeConfig: FalseNegativeGuardrailConfig = {
  minSearchAttempts: envInt('FN_MIN_SEARCH_ATTEMPTS', 2),
  minReadAttempts: envInt('FN_MIN_READ_ATTEMPTS', 1),
  negativeScoreThreshold: envFloat('FN_NEGATIVE_SCORE_THRESHOLD', 0.5),
  maxRetries: envInt('FN_MAX_RETRIES', 2),
  emptyWorkspaceFileThreshold: envInt('FN_EMPTY_WORKSPACE_FILES', 1),
};

export const falsePositiveConfig: FalsePositiveGuardrailConfig = {
  requireCodeEvidence: process.env.FP_REQUIRE_CODE_EVIDENCE !== 'false',
  minEvidenceLength: envInt('FP_MIN_EVIDENCE_LENGTH', 20),
  maxUnverifiedPaths: envInt('FP_MAX_UNVERIFIED_PATHS', 0),
  maxRetries: envInt('FP_MAX_RETRIES', 2),
};

export const outputQualityConfig: OutputQualityGuardrailConfig = {
  requiredSections: DEFAULT_REQUIRED_SECTIONS,
  minEvidenceItems: envInt('OQ_MIN_EVIDENCE_ITEMS', 1),
  minQualityScore: envFloat('OQ_MIN_QUALITY_SCORE', 0.6),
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
