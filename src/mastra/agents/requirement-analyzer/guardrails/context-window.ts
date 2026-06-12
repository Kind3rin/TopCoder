/**
 * Pure planner for context-window management.
 *
 * When the accumulated tool-result tokens exceed the budget derived from
 * MAX_CONTEXT_SIZE, the oldest tool results are evicted first (they are the
 * least likely to be referenced by the agent's current reasoning). The planner
 * is deterministic and unit-tested; the processor merely applies its plan.
 */

export interface ToolResultEntry {
  toolCallId: string;
  tokens: number;
  step: number;
}

export interface CompactionPlan {
  /** Tool-call ids that should be evicted, oldest first. */
  evict: string[];
  tokensBefore: number;
  tokensAfter: number;
  overBudget: boolean;
}

/**
 * Decide which tool results to evict so the total fits within `budget`.
 * Always keeps the most recent entry even if a single result exceeds the budget
 * (so the agent never loses the result it just produced).
 */
export function planContextCompaction(entries: ToolResultEntry[], budget: number): CompactionPlan {
  const tokensBefore = entries.reduce((sum, e) => sum + e.tokens, 0);
  if (tokensBefore <= budget) {
    return { evict: [], tokensBefore, tokensAfter: tokensBefore, overBudget: false };
  }

  // Oldest first by step, then by original order.
  const sorted = [...entries].sort((a, b) => a.step - b.step);
  const newestId = sorted.length > 0 ? sorted[sorted.length - 1].toolCallId : undefined;

  const evict: string[] = [];
  let remaining = tokensBefore;
  for (const e of sorted) {
    if (remaining <= budget) break;
    if (e.toolCallId === newestId) continue; // never evict the freshest result
    evict.push(e.toolCallId);
    remaining -= e.tokens;
  }

  return {
    evict,
    tokensBefore,
    tokensAfter: remaining,
    overBudget: remaining > budget,
  };
}
