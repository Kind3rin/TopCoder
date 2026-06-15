/**
 * Requirement Analyzer guardrails.
 *
 * Deterministic input/output processors (Mastra Processor API) that make the
 * agent's analyses reliable, consistent and safe:
 *
 *  - FalseNegativeGuardrail            (Major #1) — block unjustified "not found"
 *  - FalsePositiveGuardrail            (Major #2) — block ungrounded "implemented"
 *  - OutputQualityVerificationGuardrail(Major #3) — enforce report schema/quality
 *  - ResultConsistencyGuardrail         (Major #4) — reproducible verdict/score
 *  - ContextWindowGuardrail            — keep tool results within MAX_CONTEXT_SIZE
 *
 * The heavy lifting lives in pure, unit-tested modules; the processors are thin
 * adapters over them.
 */

// Processors
// NOTE: FalseNegativeGuardrail (REQ_01) is implemented under ../processors/ per
// constraint [CONSTR_01_1]. It is re-exported here for backward-compatible
// imports; the canonical location is ../processors/false-negative-processor.ts.
export { FalseNegativeGuardrail } from '../processors/false-negative-processor';
export { FalsePositiveGuardrail } from './false-positive-processor';
export { OutputQualityVerificationGuardrail } from './output-quality-processor';
export { ResultConsistencyGuardrail } from './consistency-processor';
export { ContextWindowGuardrail } from './context-window-processor';

// Pure logic (exported for reuse + tests)
export * from './types';
export * from './config';
export * from './path-utils';
export * from './verdict';
export * from './domain-synonyms';
export * from './tool-history';
export * from './evidence';
export * from './report-schema';
export * from './context-window';
export * from './consistency';
export { isConclusionStep } from './step-utils';
