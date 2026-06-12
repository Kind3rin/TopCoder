/**
 * Context-Window Management Guardrail.
 *
 * Enforces the MAX_CONTEXT_SIZE budget for qwen3:4b-instruct (43960 tokens by
 * default). On every input step it estimates the tokens held by tool results in
 * the thread and, when over budget, evicts the oldest results first — replacing
 * them with a compact, referenceable stub so the agent knows data was elided
 * (and can re-read if truly needed). The freshest result is always preserved.
 *
 * The eviction decision is delegated to the pure, unit-tested
 * `planContextCompaction`; this processor only applies the plan.
 */

import type {
  ProcessInputStepArgs,
  ProcessInputStepResult,
  Processor,
} from '@mastra/core/processors';
import type { MastraToolInvocationPart } from '@mastra/core/agent/message-list';
import { estimateTokenCount } from 'tokenx';
import { tcAILogger } from '../../../../utils/logger';
import type { ContextWindowGuardrailConfig } from './types';
import { contextWindowConfig } from './config';
import { planContextCompaction, type ToolResultEntry } from './context-window';

interface InvocationLocation extends ToolResultEntry {
  messageId: string;
}

export class ContextWindowGuardrail implements Processor {
  id = 'context-window-guardrail';

  private readonly config: ContextWindowGuardrailConfig;

  constructor(config: Partial<ContextWindowGuardrailConfig> = {}) {
    this.config = { ...contextWindowConfig, ...config };
  }

  processInputStep(args: ProcessInputStepArgs): ProcessInputStepResult {
    const { messageList } = args;
    const locations = this.collectInvocations(messageList);

    const plan = planContextCompaction(locations, this.config.maxToolResultTokens);
    if (plan.evict.length === 0) {
      return { messageList, systemMessages: args.systemMessages };
    }

    const evictSet = new Set(plan.evict);
    for (const loc of locations) {
      if (!evictSet.has(loc.toolCallId)) continue;
      this.evict(messageList, loc);
    }

    tcAILogger.info(`[${this.id}] Compacted context: evicted ${plan.evict.length} tool result(s)`, {
      tokensBefore: plan.tokensBefore,
      tokensAfter: plan.tokensAfter,
      budget: this.config.maxToolResultTokens,
      stillOverBudget: plan.overBudget,
    });

    return { messageList, systemMessages: args.systemMessages };
  }

  private collectInvocations(
    messageList: ProcessInputStepArgs['messageList'],
  ): InvocationLocation[] {
    const out: InvocationLocation[] = [];
    let step = 0;
    for (const msg of messageList.get.all.db()) {
      if (!Array.isArray(msg.content?.parts)) continue;
      for (const part of msg.content.parts) {
        if (part.type !== 'tool-invocation') continue;
        const inv = (part as MastraToolInvocationPart).toolInvocation;
        if (!inv || inv.state !== 'result') continue;
        if (this.isStub(inv.result)) {
          step++;
          continue;
        }
        out.push({
          messageId: msg.id,
          toolCallId: inv.toolCallId,
          tokens: estimateTokenCount(JSON.stringify(inv.result ?? '')),
          step: step++,
        });
      }
    }
    return out;
  }

  private evict(messageList: ProcessInputStepArgs['messageList'], loc: InvocationLocation): void {
    for (const msg of messageList.get.all.db()) {
      if (msg.id !== loc.messageId || !Array.isArray(msg.content?.parts)) continue;
      for (const part of msg.content.parts) {
        if (part.type !== 'tool-invocation') continue;
        const inv = (part as MastraToolInvocationPart).toolInvocation;
        if (inv?.toolCallId !== loc.toolCallId) continue;
        messageList.updateToolInvocation({
          type: 'tool-invocation',
          toolInvocation: {
            ...inv,
            result: {
              _evicted: true,
              _reason: 'context-window budget exceeded',
              _tokens: loc.tokens,
              _hint: 'Re-run the same submission_search/submission_read if you still need this.',
            },
          },
        });
        return;
      }
    }
  }

  private isStub(result: unknown): boolean {
    return !!result && typeof result === 'object' && ('_evicted' in result || '_dropped' in result);
  }
}
