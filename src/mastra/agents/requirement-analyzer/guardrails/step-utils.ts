/**
 * Shared helper for detecting the agent's "conclusion" step.
 *
 * The analyzer concludes by emitting its full Markdown report as text with no
 * further tool calls. Guardrails that validate the final verdict only act on
 * such steps so they never interrupt mid-investigation tool use.
 */

/** Minimum characters before a text-only step is treated as a real conclusion. */
const MIN_CONCLUSION_LENGTH = 120;

export function isConclusionStep(text: string, toolCalls: unknown): boolean {
  const hasToolCalls = Array.isArray(toolCalls) && toolCalls.length > 0;
  if (hasToolCalls) return false;
  return (text ?? '').trim().length >= MIN_CONCLUSION_LENGTH;
}
