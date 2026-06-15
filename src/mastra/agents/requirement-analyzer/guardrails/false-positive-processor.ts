/**
 * False-Positive Prevention Guardrail (Major Requirement #2).
 *
 * Prevents the agent from claiming a requirement is implemented based on
 * hallucinated code, documentation prose, or search snippets it never actually
 * read. A positive verdict must be grounded in at least one `submission_read`
 * of a code file; cited file paths must have been read (and, when an index is
 * available, must exist); code snippets must be traceable to real read content.
 * Otherwise the step is aborted with a retry asking for the specific reads.
 */

import type {
  ProcessOutputStepArgs,
  Processor,
  ProcessorMessageResult,
} from '@mastra/core/processors';
import { tcAILogger } from '../../../../utils/logger';
import { astIndexerService } from '../../../workspaces';
import { detectStubInContent } from '../../../../utils/ast';
import type { FalsePositiveGuardrailConfig } from './types';
import { falsePositiveConfig } from './config';
import { buildReadContents, collectToolCallRecords, getRequirementText } from './message-inspect';
import { summarizeToolCalls } from './tool-history';
import { parseVerdict } from './verdict';
import { evaluateFalsePositive, type IndexView } from './evidence';
import { classifyFile, normalizePath } from './path-utils';
import { isConclusionStep } from './step-utils';

/** Map a file extension to the language token `detectStubInContent` expects. */
function languageFor(path: string): string {
  const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
  if (ext === 'py') return 'python';
  if (ext === 'java') return 'java';
  if (ext === 'ts' || ext === 'tsx') return 'typescript';
  return 'javascript';
}

export class FalsePositiveGuardrail implements Processor {
  id = 'false-positive-guardrail';

  private readonly config: FalsePositiveGuardrailConfig;

  constructor(config: Partial<FalsePositiveGuardrailConfig> = {}) {
    this.config = { ...falsePositiveConfig, ...config };
  }

  processOutputStep(args: ProcessOutputStepArgs): ProcessorMessageResult {
    try {
      return this.evaluate(args);
    } catch (err) {
      // Fail-open: a guardrail must never crash the analysis step. On any
      // unexpected error we log and let the conclusion through unchanged.
      tcAILogger.error(`[${this.id}] Unexpected error — passing step through`, {
        error: err instanceof Error ? err.message : String(err),
      });
      return args.messageList;
    }
  }

  private evaluate(args: ProcessOutputStepArgs): ProcessorMessageResult {
    const text = args.text ?? '';
    if (!isConclusionStep(text, args.toolCalls)) return args.messageList;

    const parsed = parseVerdict(text);
    if (parsed.verdict === 'unknown') return args.messageList;

    const records = collectToolCallRecords(args.messageList);
    const summary = summarizeToolCalls(records);

    const detection = evaluateFalsePositive({
      parsed,
      report: text,
      summary,
      config: this.config,
      index: this.buildIndexView(args),
      requirementText: getRequirementText(args.messageList),
    });

    if (!detection.hasUnsupportedClaim) return args.messageList;

    if (args.retryCount >= this.config.maxRetries) {
      tcAILogger.warn(`[${this.id}] Accepting positive verdict after ${args.retryCount} retries`, {
        lacksCodeEvidence: detection.lacksCodeEvidence,
        unreadClaimedPaths: detection.unreadClaimedPaths,
        hallucinatedPaths: detection.hallucinatedPaths,
      });
      return args.messageList;
    }

    const feedback = this.buildFeedback(detection);
    tcAILogger.warn(
      `[${this.id}] Positive verdict lacks verifiable code evidence — requesting retry`,
      {
        verdict: parsed.verdict,
        readCount: summary.readCount,
        unreadClaimedPaths: detection.unreadClaimedPaths,
        hallucinatedPaths: detection.hallucinatedPaths,
        hallucinatedSymbols: detection.hallucinatedSymbols,
        stubbedPaths: detection.stubbedPaths,
        untraceableSnippets: detection.untraceableSnippets,
      },
    );
    args.abort(feedback, { retry: true });
    return args.messageList;
  }

  private buildIndexView(args: ProcessOutputStepArgs): IndexView | undefined {
    const isStub = (path: string, content: string): boolean => {
      if (classifyFile(path) !== 'code') return false;
      try {
        return detectStubInContent(content, '', languageFor(path)).isStub;
      } catch {
        return false;
      }
    };
    try {
      const store = astIndexerService.getStore();
      const files = new Set(store.getFilePaths().map(normalizePath));
      const symbols = new Set(
        store.getAllSymbols().map((s) => normalizePath(`${s.filePath}:${s.symbolName}`)),
      );
      const readContents = buildReadContents(args.messageList);
      return { files, symbols, readContents, isStub };
    } catch {
      // Without an index we still validate read-grounding via the history.
      const readContents = buildReadContents(args.messageList);
      return { files: new Set<string>(), readContents, isStub };
    }
  }

  private buildFeedback(detection: ReturnType<typeof evaluateFalsePositive>): string {
    const lines = [
      'GUARDRAIL: Your positive verdict is not yet grounded in verifiable code evidence:',
    ];

    if (detection.lacksCodeEvidence) {
      lines.push(
        '  - You concluded the requirement is implemented but never used submission_read on any code file.',
      );
    }
    if (detection.docOnlyEvidence) {
      lines.push(
        '  - Your evidence cites only documentation/markdown. Documentation claims are NOT proof of implementation.',
      );
    }
    if (detection.unreadClaimedPaths.length > 0) {
      lines.push(
        `  - These cited files were never read — read them to confirm: ${detection.unreadClaimedPaths.join(', ')}`,
      );
    }
    if (detection.hallucinatedPaths.length > 0) {
      lines.push(
        `  - These cited paths are not in the indexed submission (possible hallucination): ${detection.hallucinatedPaths.join(', ')}`,
      );
    }
    if (detection.hallucinatedSymbols.length > 0) {
      lines.push(
        `  - These cited symbols do not exist in the AST index (possible hallucination): ${detection.hallucinatedSymbols.join(', ')}. Cite a symbol that submission_search/read actually returned.`,
      );
    }
    if (detection.stubbedPaths.length > 0) {
      lines.push(
        `  - These cited files look like unimplemented stubs (empty body / TODO / NotImplemented): ${detection.stubbedPaths.join(', ')}. A stub does not satisfy the requirement — verify the code really does what you claim.`,
      );
    }
    if (detection.untraceableSnippets > 0) {
      lines.push(
        `  - ${detection.untraceableSnippets} code snippet(s) could not be traced to any file you read.`,
      );
    }

    lines.push(
      '',
      'Action: use submission_read on the actual implementation files and verify the code really does',
      'what you claim (not just that a file or doc mentions it). Only then state your verdict.',
    );
    return lines.join('\n');
  }
}
