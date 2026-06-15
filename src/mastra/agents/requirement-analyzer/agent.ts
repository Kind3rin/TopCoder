/**
 * Requirement Analyzer Agent
 * 
 * Maps software requirements to codebase implementations using AST-aware search.
 * 
 * **Context requirements:**
 * - Minimum 16K context recommended (tool results can be large)
 * - 32K context optimal for analyzing larger codebases
 * 
 * Set model via environment variable: LLM_MODEL_NAME=qwen3:14b
 */

import { Agent } from '@mastra/core/agent';
import { APIErrorProcessor, createModel } from '../../../utils';
import { submissionTools } from './tools';
import { AGENT_INSTRUCTIONS } from './instructions';
import { defaultOptions } from './options';
import { requirementAnalyzerAgentMemory } from './memory';
import {
    OutputQualityProcessor,
    ToolResultManager,
    // REQ_01 (CONSTR_01_1): the False-Negative guardrail is a processor and is
    // imported from its canonical location, ./processors.
    FalseNegativeGuardrail,
} from './processors';
import {
    ContextWindowGuardrail,
    FalsePositiveGuardrail,
    OutputQualityVerificationGuardrail,
    ResultConsistencyGuardrail,
} from './guardrails';

// Feature flag: Enable scorers only in local dev
const IS_LOCAL_DEV = process.env.LOCAL_DEV === 'true';

// Model configuration - override via LLM_MODEL_NAME env var.
// The challenge targets a single model (qwen3:4b-instruct); every agent and any
// LLM step share it, and MAX_CONTEXT_SIZE (43960) is tuned for this model.
const DEFAULT_MODEL = 'qwen3:4b-instruct';
const MODEL_ID = process.env.LLM_MODEL_NAME || DEFAULT_MODEL;
const PROVIDER_NAME = process.env.LLM_PROVIDER_NAME || 'TC-Ollama';

// Shared processor instance for hybrid input+output processing
const toolResultManager = new ToolResultManager();
const outputQualityProcessor = new OutputQualityProcessor();

// Guardrails (deterministic; no extra LLM calls, so no added model/latency cost).
const contextWindowGuardrail = new ContextWindowGuardrail();
const outputQualityVerificationGuardrail = new OutputQualityVerificationGuardrail();
const falseNegativeGuardrail = new FalseNegativeGuardrail();
const falsePositiveGuardrail = new FalsePositiveGuardrail();
const resultConsistencyGuardrail = new ResultConsistencyGuardrail();

export const requirementAnalyzerAgent = new Agent({
    id: 'requirement-analyzer-agent',
    name: 'Requirement Analyzer',
    description: 'Analyzes a SINGLE requirement against submission code. Call with a specific requirement description. Returns: detailed analysis report with code evidence, coverage score (0-1), and implementation verification. Use for each requirement separately.',
    instructions: AGENT_INSTRUCTIONS,
    // Model with extended context and timeout-friendly settings
    // Override model via LLM_MODEL_NAME env var (see recommendations above)
    model: createModel(PROVIDER_NAME, MODEL_ID),
    // Per-tool invocation caps + result caching: prevent tool abuse and keep
    // tool-result tokens bounded (complements the context-window guardrail).
    tools: submissionTools,
    memory: IS_LOCAL_DEV ? requirementAnalyzerAgentMemory : undefined,
    scorers: IS_LOCAL_DEV ? {} : undefined,
    defaultOptions,
    // Input processors run before each LLM step.
    // Order: dedup tool results first, then enforce the context-window budget.
    inputProcessors: [
        // new RequirementAnalyzerInputStepProcessor(MAX_STEPS),
        toolResultManager,
        contextWindowGuardrail,
    ],
    // Output processors form a guardrail cascade on the conclusion step:
    //   1. empty-response check, 2. report schema/quality, 3. false-negative,
    //   4. false-positive, 5. result-consistency. The first that finds a problem
    //   requests a retry. Ordering is intentional: structure/grounding are fixed
    //   before the verdict↔score reconciliation, which assumes a parseable report.
    outputProcessors: [
        outputQualityProcessor,
        outputQualityVerificationGuardrail,
        falseNegativeGuardrail,
        falsePositiveGuardrail,
        resultConsistencyGuardrail,
    ],
    maxProcessorRetries: 2, // Max retries for processors before failing the agent run
    // Error processors handle API failures with retry
    errorProcessors: [
        new APIErrorProcessor({
            maxRetries: 2,
            retryablePatterns: [
                'timeout',
                'ETIMEDOUT',
                'ECONNRESET',
                'ECONNREFUSED',
                'socket hang up',
                '503',
                '502',
                '504',
                'rate limit',
                'overloaded',
                /context.*length.*exceeded/i,
                /model.*busy/i,
            ],
        }),
    ],
});
