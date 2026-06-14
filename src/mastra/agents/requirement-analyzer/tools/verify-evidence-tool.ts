/**
 * verify_evidence — a "smart" tool supporting False-Positive prevention.
 *
 * Given a file path the agent is about to cite as evidence (optionally a symbol
 * and/or a code snippet), it confirms — against the AST index and the real file
 * on disk — that the file exists, the symbol is indexed, the snippet is
 * actually present, and whether the code looks like an unimplemented stub.
 * This lets the agent self-verify before asserting "implemented", turning a
 * guess into grounded evidence.
 */

import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import * as fs from 'fs/promises';
import * as path from 'path';
import { astIndexerService } from '../../../workspaces/review';
import { detectStubInContent } from '../../../../utils/ast';
import { tcAILogger } from '../../../../utils/logger';

const workspacePath = process.env.WORKSPACE_PATH || process.cwd();

function stripSubmission(p: string): string {
  return p.replace(/^submission\//, '');
}

async function resolveOnDisk(inputPath: string): Promise<string | null> {
  const candidates = [
    inputPath,
    path.join('submission', inputPath),
    path.join('submission', stripSubmission(inputPath)),
  ];
  for (const c of candidates) {
    const full = path.isAbsolute(c) ? c : path.join(workspacePath, c);
    try {
      await fs.access(full);
      return full;
    } catch {
      // try next candidate
    }
  }
  return null;
}

function fileIsIndexed(filePath: string): boolean {
  try {
    const target = stripSubmission(filePath);
    return astIndexerService
      .getStore()
      .getFilePaths()
      .some((p) => {
        const norm = stripSubmission(p);
        return norm === target || norm.endsWith('/' + target) || target.endsWith('/' + norm);
      });
  } catch {
    return false;
  }
}

function symbolIsIndexed(filePath: string, symbol: string): boolean {
  try {
    const store = astIndexerService.getStore();
    const all = store.getAllSymbols();
    const target = stripSubmission(filePath);
    return all.some(
      (s) =>
        s.symbolName === symbol &&
        (stripSubmission(s.filePath) === target ||
          stripSubmission(s.filePath).endsWith('/' + target)),
    );
  } catch {
    return false;
  }
}

export const verifyEvidenceTool = createTool({
  id: 'verify_evidence',
  description:
    'Verify a piece of evidence before citing it in a positive finding. Confirms the file exists in the ' +
    'indexed submission, the symbol is real, an optional code snippet is actually present, and whether the ' +
    'code is just a stub. Use this to avoid claiming an implementation exists when it does not.',
  inputSchema: z.object({
    path: z.string().describe('File path to verify, e.g. "backbone/models.py".'),
    symbol: z.string().optional().describe('Optional symbol name expected in the file.'),
    snippet: z.string().optional().describe('Optional code snippet expected verbatim in the file.'),
  }),
  outputSchema: z.object({
    path: z.string(),
    existsOnDisk: z.boolean(),
    indexedInAst: z.boolean(),
    symbolFound: z.boolean().nullable(),
    snippetFound: z.boolean().nullable(),
    looksLikeStub: z.boolean().nullable(),
    verdict: z.enum(['verified', 'unverified', 'not_found']),
    notes: z.string(),
  }),
  execute: async ({ path: pathArg, symbol, snippet }) => {
    const inputPath = stripSubmission(pathArg ?? '');
    const full = await resolveOnDisk(inputPath);
    const indexedInAst = fileIsIndexed(inputPath);

    if (!full) {
      return {
        path: inputPath,
        existsOnDisk: false,
        indexedInAst,
        symbolFound: symbol ? false : null,
        snippetFound: snippet ? false : null,
        looksLikeStub: null,
        verdict: 'not_found' as const,
        notes: `File "${inputPath}" was not found in the submission. Do not cite it as evidence.`,
      };
    }

    let content = '';
    let readFailed = false;
    try {
      content = await fs.readFile(full, 'utf-8');
    } catch (err) {
      readFailed = true;
      tcAILogger.debug(`[verify_evidence] read failed for ${full}: ${String(err)}`);
    }

    // The file exists but could not be read: we cannot confirm anything about
    // its contents, so report "unverified" rather than silently returning
    // "verified" for code we never actually inspected.
    if (readFailed) {
      return {
        path: inputPath,
        existsOnDisk: true,
        indexedInAst,
        symbolFound: symbol ? false : null,
        snippetFound: snippet ? false : null,
        looksLikeStub: null,
        verdict: 'unverified' as const,
        notes: `File "${inputPath}" exists but could not be read; its contents are unverified. Do not cite it as confirmed evidence.`,
      };
    }

    const symbolFound = symbol ? symbolIsIndexed(inputPath, symbol) : null;
    const snippetFound = snippet ? normalize(content).includes(normalize(snippet)) : null;

    let looksLikeStub: boolean | null = null;
    if (symbol && content) {
      const lang = guessLanguage(inputPath);
      looksLikeStub = detectStubInContent(content, symbol, lang).isStub;
    }

    const evidenceOk = symbolFound !== false && snippetFound !== false && looksLikeStub !== true;
    const verdict = evidenceOk ? ('verified' as const) : ('unverified' as const);

    return {
      path: inputPath,
      existsOnDisk: true,
      indexedInAst,
      symbolFound,
      snippetFound,
      looksLikeStub,
      verdict,
      notes: buildNotes({ symbolFound, snippetFound, looksLikeStub }),
    };
  },
});

function normalize(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

function guessLanguage(filePath: string): string {
  const ext = filePath.slice(filePath.lastIndexOf('.') + 1).toLowerCase();
  if (ext === 'py') return 'python';
  if (ext === 'java') return 'java';
  if (ext === 'ts' || ext === 'tsx') return 'typescript';
  return 'javascript';
}

function buildNotes(v: {
  symbolFound: boolean | null;
  snippetFound: boolean | null;
  looksLikeStub: boolean | null;
}): string {
  const notes: string[] = [];
  if (v.symbolFound === false) notes.push('Symbol not found in the indexed file.');
  if (v.snippetFound === false)
    notes.push('Snippet not present in the file — possible hallucination.');
  if (v.looksLikeStub === true) notes.push('The code looks like an unimplemented stub.');
  if (notes.length === 0) notes.push('Evidence verified against the real submission.');
  return notes.join(' ');
}
