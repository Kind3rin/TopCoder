/**
 * False-Negative Minimization Guardrail (Major Requirement #1).
 *
 * Prevents the agent from declaring a requirement "not found"/PARTIAL/MISSING
 * without sufficient investigation. When a negative conclusion is reached with
 * too few searches/reads, missed domain synonyms, or an unread file the
 * requirement explicitly names, the step is aborted with a *specific* retry
 * instruction. An empty/junk workspace short-circuits the check to avoid an
 * infinite "search-for-nothing" loop.
 *
 * Implemented as an output-step processor: it fires on the conclusion step
 * (text, no further tool calls) — the moment the agent commits to a verdict.
 */

import type {
  ProcessOutputStepArgs,
  Processor,
  ProcessorMessageResult,
} from '@mastra/core/processors';
import { tcAILogger } from '../../../../utils/logger';
import { astIndexerService, indexedDocumentPaths } from '../../../workspaces';
import type { FalseNegativeGuardrailConfig } from './types';
import { falseNegativeConfig } from './config';
import { buildReadContents, collectToolCallRecords, getRequirementText } from './message-inspect';
import { summarizeToolCalls } from './tool-history';
import { parseVerdict } from './verdict';
import { evaluateFalseNegative } from './evidence';
import { isConclusionStep } from './step-utils';

export class FalseNegativeGuardrail implements Processor {
  id = 'false-negative-guardrail';

  private readonly config: FalseNegativeGuardrailConfig;
  /** Indexed-file counter; injectable so the empty-workspace guard is testable. */
  private readonly fileCounter: () => number;

  constructor(
    config: Partial<FalseNegativeGuardrailConfig> = {},
    fileCounter: () => number = countIndexedFiles,
  ) {
    this.config = { ...falseNegativeConfig, ...config };
    this.fileCounter = fileCounter;
  }

  processOutputStep(args: ProcessOutputStepArgs): ProcessorMessageResult {
    const text = args.text ?? '';
    if (!isConclusionStep(text, args.toolCalls)) return args.messageList;

    const parsed = parseVerdict(text);
    if (parsed.verdict === 'unknown') return args.messageList;

    const records = collectToolCallRecords(args.messageList);
    const summary = summarizeToolCalls(records);
    const requirementText = getRequirementText(args.messageList);
    const indexedFileCount = this.fileCounter();
    const toolResultText = [...buildReadContents(args.messageList).values()].join('\n');

    const result = evaluateFalseNegative({
      parsed,
      requirementText,
      summary,
      config: this.config,
      indexedFileCount,
      toolResultText,
    });

    if (!result.shouldRetry) return args.messageList;

    if (args.retryCount >= this.config.maxRetries) {
      tcAILogger.warn(`[${this.id}] Accepting negative verdict after ${args.retryCount} retries`, {
        reasons: result.reasons,
      });
      return args.messageList;
    }

    const feedback = this.buildFeedback(result);
    tcAILogger.warn(
      `[${this.id}] Negative verdict with insufficient investigation — requesting retry`,
      {
        verdict: parsed.verdict,
        searchCount: summary.searchCount,
        readCount: summary.readCount,
        reasons: result.reasons,
      },
    );
    args.abort(feedback, { retry: true });
    return args.messageList;
  }

  private buildFeedback(result: ReturnType<typeof evaluateFalseNegative>): string {
    const lines = [
      'GUARDRAIL: Do not conclude "not implemented / not found" yet — your investigation is insufficient:',
      ...result.reasons.map((r) => `  - ${r}`),
      '',
      'Before concluding, take these specific actions:',
      ...result.suggestedSearches.map((s) => `  - ${s}`),
      '',
      'Remember: submission_search only discovers files; you MUST submission_read the actual',
      'implementation before claiming it is missing. Search snippets are not sufficient evidence.',
    ];
    return lines.join('\n');
  }
}

function countIndexedFiles(): number {
  try {
    const code = astIndexerService.getStore().getFilePaths().length;
    return code + indexedDocumentPaths.length;
  } catch {
    // If the index is unavailable, assume a populated workspace so the
    // guardrail stays active (fail safe, not fail open).
    return Number.MAX_SAFE_INTEGER;
  }
}
