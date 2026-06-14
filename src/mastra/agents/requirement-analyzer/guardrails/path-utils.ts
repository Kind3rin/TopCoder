/**
 * Path normalization and classification helpers shared by the evidence-based
 * guardrails. Pure functions only — no I/O, no framework imports.
 */

export type FileKind = 'code' | 'doc' | 'config' | 'data' | 'other';

const CODE_EXTENSIONS = new Set([
  'ts',
  'tsx',
  'js',
  'jsx',
  'mjs',
  'cjs',
  'py',
  'java',
  'go',
  'rb',
  'rs',
  'c',
  'cc',
  'cpp',
  'h',
  'hpp',
  'cs',
  'php',
  'kt',
  'kts',
  'swift',
  'scala',
  'sh',
  'bash',
  'sql',
  'prisma',
  'graphql',
  'gql',
  'proto',
  'vue',
  'svelte',
]);

const DOC_EXTENSIONS = new Set([
  'md',
  'mdx',
  'markdown',
  'txt',
  'rst',
  'adoc',
  'srt',
  'pdf',
  'doc',
  'docx',
  'html',
  'htm',
]);

const CONFIG_EXTENSIONS = new Set([
  'json',
  'yaml',
  'yml',
  'toml',
  'ini',
  'env',
  'cfg',
  'conf',
  'lock',
  'xml',
  'gradle',
]);

const DATA_EXTENSIONS = new Set(['csv', 'tsv', 'parquet', 'avro']);

/** Filenames that are code/config even without a conventional extension. */
const SPECIAL_CODE_FILENAMES = new Set([
  'dockerfile',
  'makefile',
  'compose.yml',
  'docker-compose.yml',
]);

/**
 * Normalize a path the agent might cite so it can be compared against the paths
 * it actually read. Strips surrounding backticks/quotes/markdown, the
 * `submission/` prefix, any `:symbol` suffix, and leading `./`.
 */
export function normalizePath(raw: string): string {
  let p = (raw ?? '').trim();
  // Strip markdown emphasis / code fences / quotes around the path.
  p = p
    .replace(/^[`'"*]+/, '')
    .replace(/[`'"*]+$/, '')
    .trim();
  // Normalize Windows separators so paths read on win32 (`a\b\c.ts`) compare
  // equal to citations written with POSIX slashes (`a/b/c.ts`).
  p = p.replace(/\\/g, '/');
  // Strip a trailing markdown link artefact or punctuation.
  p = p.replace(/[).,;]+$/, '').trim();
  // Drop a symbol selector: "file.ts:symbolName" -> "file.ts".
  // (Skip a leading drive letter like "C:/..." which is a path, not a selector.)
  const colon = p.indexOf(':');
  if (colon > 0 && !/^[a-zA-Z]:\//.test(p)) {
    // Only treat as a symbol selector when the part after ':' is not a path.
    const after = p.slice(colon + 1);
    if (!after.includes('/') && !after.includes('.')) {
      p = p.slice(0, colon);
    }
  }
  p = p.replace(/^\.\//, '');
  // Strip a leading repo-root slash (citations often write "/docs/agents.md").
  p = p.replace(/^\/+/, '');
  p = p.replace(/^submission\//, '');
  return p;
}

/** The bare filename portion of a path. */
export function basename(path: string): string {
  const norm = normalizePath(path);
  const idx = norm.lastIndexOf('/');
  return idx >= 0 ? norm.slice(idx + 1) : norm;
}

function extensionOf(path: string): string {
  const name = basename(path).toLowerCase();
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1) : '';
}

/** Classify a path into a coarse file kind for evidence weighting. */
export function classifyFile(path: string): FileKind {
  const name = basename(path).toLowerCase();
  if (SPECIAL_CODE_FILENAMES.has(name)) return 'config';
  const ext = extensionOf(path);
  if (CODE_EXTENSIONS.has(ext)) return 'code';
  if (DOC_EXTENSIONS.has(ext)) return 'doc';
  if (CONFIG_EXTENSIONS.has(ext)) return 'config';
  if (DATA_EXTENSIONS.has(ext)) return 'data';
  return 'other';
}

export function isCodeFile(path: string): boolean {
  return classifyFile(path) === 'code';
}

export function isDocFile(path: string): boolean {
  return classifyFile(path) === 'doc';
}

/**
 * Whether a cited path matches one of the paths actually read. Comparison is
 * tolerant: exact normalized match, or basename match when the cited path is a
 * bare filename (the agent often shortens directory prefixes).
 */
export function pathWasRead(claimed: string, readPaths: string[]): boolean {
  const target = normalizePath(claimed);
  if (!target) return false;
  const normalizedReads = readPaths.map(normalizePath);
  if (normalizedReads.includes(target)) return true;
  // Suffix match (claimed is a deeper or shallower slice of a read path).
  if (normalizedReads.some((r) => r.endsWith('/' + target) || target.endsWith('/' + r)))
    return true;
  // Basename match only when the claimed token is a bare filename.
  if (!target.includes('/')) {
    const base = basename(target);
    return normalizedReads.some((r) => basename(r) === base);
  }
  return false;
}

/** Whether a path looks like a file reference (has a slash or a known extension). */
export function looksLikePath(token: string): boolean {
  const t = normalizePath(token);
  if (!t || /\s/.test(t)) return false;
  if (t.includes('/')) return true;
  return extensionOf(t).length > 0 && classifyFile(t) !== 'other';
}
