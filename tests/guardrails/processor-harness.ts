/**
 * Shared test harness for driving the real Mastra `Processor` guardrail
 * adapters (`processOutputStep`) without a live agent.
 *
 * It builds a minimal message-list stub exposing the `get.all.db()` accessor the
 * guardrails read, and a fake `args` object that records whether the processor
 * aborted (i.e. requested a retry). Used by the per-guardrail unit suites and
 * the integration cascade so the stubbing lives in one place.
 */

export interface StubToolCall {
  toolName: string;
  args?: Record<string, unknown>;
  result?: unknown;
}

/** Build a fake message list exposing `get.all.db()` + a leading user message. */
export function stubMessageList(requirement: string, calls: StubToolCall[]) {
  const messages: any[] = [
    { id: 'u', role: 'user', content: { parts: [{ type: 'text', text: requirement }] } },
  ];
  calls.forEach((c, i) => {
    messages.push({
      id: `t${i}`,
      role: 'assistant',
      content: {
        parts: [
          {
            type: 'tool-invocation',
            toolInvocation: {
              state: 'result',
              toolName: c.toolName,
              toolCallId: `call-${i}`,
              args: c.args ?? {},
              result: c.result ?? {},
            },
          },
        ],
      },
    });
  });
  return { get: { all: { db: () => messages } } };
}

export interface RunStepOpts {
  text: string;
  requirement?: string;
  calls?: StubToolCall[];
  retryCount: number;
}

export interface RunStepResult {
  aborted: boolean;
  abortReason: string;
}

/** Returns a `runStep(processor, opts)` helper that captures abort/retry. */
export function makeStepRunner() {
  return function runStep(
    processor: { processOutputStep: (a: any) => unknown },
    opts: RunStepOpts,
  ): RunStepResult {
    let aborted = false;
    let abortReason = '';
    const args = {
      text: opts.text,
      toolCalls: [],
      retryCount: opts.retryCount,
      stepNumber: 1,
      usage: {},
      systemMessages: [],
      steps: [],
      state: {},
      messageList: stubMessageList(opts.requirement ?? 'Requirement under test', opts.calls ?? []),
      abort: (reason: string) => {
        aborted = true;
        abortReason = reason;
      },
    };
    processor.processOutputStep(args);
    return { aborted, abortReason };
  };
}
