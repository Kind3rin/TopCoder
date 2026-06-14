/**
 * Default options for the Requirement Analyzer Agent
 */

import type { Agent } from '@mastra/core/agent';
import { MAX_STEPS } from './utils';
import { onIterationComplete, onFinish } from './callbacks';

export const defaultOptions: NonNullable<ConstructorParameters<typeof Agent>[0]['defaultOptions']> = {
    activeTools: ['submission_search', 'submission_read', 'suggest_searches', 'verify_evidence'],
    maxSteps: MAX_STEPS,
    onIterationComplete,
    onFinish,
};
