import type {
    ProcessOutputStepArgs,
    Processor,
    ProcessorMessageResult,
} from '@mastra/core/processors';
import { tcAILogger } from '../../../../utils/logger';

interface OutputQualityConfig {
    maxEmptyResponseRetries?: number;
}

const DEFAULT_CONFIG: Required<OutputQualityConfig> = {
    maxEmptyResponseRetries: 2,
};

/**
 * Guards against blank model outputs so the agent can self-correct with retry feedback.
 */
export class OutputQualityProcessor implements Processor {
    id = 'output-quality-processor';

    private readonly config: Required<OutputQualityConfig>;

    constructor(config: OutputQualityConfig = {}) {
        this.config = { ...DEFAULT_CONFIG, ...config };
    }

    processOutputStep(args: ProcessOutputStepArgs): ProcessorMessageResult {
        const text = args.text?.trim() ?? '';
        const hasToolCalls = Array.isArray(args.toolCalls) && args.toolCalls.length > 0;
        const retryLimitReached = args.retryCount >= this.config.maxEmptyResponseRetries;

        if (text.length === 0 && !hasToolCalls) {
            const reason = 'The previous response was empty (no text or tool calls). Regenerate the step with a complete response.';

            tcAILogger.warn(`[${this.id}] Empty AI response detected at step ${args.stepNumber}`, {
                retryCount: args.retryCount,
                finishReason: args.finishReason,
                toolCalls: args.toolCalls?.length ?? 0,
                usage: args.usage,
            });

            args.abort(reason, { retry: !retryLimitReached });
        }
        // Note: a stricter "long response without any submission_read" check was
        // intentionally dropped — it dead-looped on empty/junk submissions where
        // the model legitimately has no code to read. The false-negative
        // guardrail (with its empty-workspace guard) covers under-investigation
        // safely instead.

        return args.messageList;
    }
}
