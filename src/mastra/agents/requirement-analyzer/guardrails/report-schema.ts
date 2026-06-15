/**
 * Structural validation and quality scoring for the analyzer's report.
 * Powers the Output Quality Verification guardrail.
 */

import type { OutputIssue, OutputValidation } from './types';
import { analysisReportSchema } from './types';
import { countEvidenceItems } from './evidence';
import { parseVerdict } from './verdict';
import { tcAILogger } from '../../../../utils/logger';

/** A defensive empty result returned when the report input is unusable. */
function emptyValidation(reason: string): OutputValidation {
  tcAILogger.warn(`[output-quality] ${reason}; treating report as structurally invalid`);
  return {
    schemaValid: false,
    sectionsPresent: [],
    sectionsMissing: [],
    evidenceCount: 0,
    qualityScore: 0,
    hasVerdict: false,
    hasScore: false,
    issues: [
      {
        severity: 'error',
        field: 'report',
        message: reason,
        suggestion: 'Emit a complete Markdown report with all required sections.',
      },
    ],
  };
}

/** Whether a section heading is present AND has non-whitespace body text. */
function sectionPresentAndNonEmpty(report: string, section: string): boolean {
  // Match "## <n>. Section" or "## Section" headings, case-insensitive.
  const escaped = section.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(
    `#{1,6}\\s*(?:\\d+\\.\\s*)?${escaped}[^\\n]*\\n([\\s\\S]*?)(?:\\n#{1,6}\\s|$)`,
    'i',
  );
  const m = report.match(re);
  if (!m) return false;
  const body = m[1].replace(/[-*|\s]/g, '');
  return body.length > 0;
}

/**
 * Validate the report structure, presence of a verdict/score, evidence count
 * and overall internal consistency. Returns a 0..1 quality score plus issues.
 */
export function validateReportStructure(
  report: string,
  requiredSections: string[],
  minEvidenceItems: number,
  minEvidencePerFinding = minEvidenceItems,
): OutputValidation {
  // Defensive guards: never throw on malformed input — a guardrail that crashes
  // would take down the whole analysis step. An unusable report is simply
  // reported as structurally invalid (which triggers the normal retry path).
  if (typeof report !== 'string' || report.trim().length === 0) {
    return emptyValidation('Report is missing, empty or not a string');
  }
  const sections = Array.isArray(requiredSections) ? requiredSections : [];

  const issues: OutputIssue[] = [];
  const sectionsPresent: string[] = [];
  const sectionsMissing: string[] = [];

  for (const section of sections) {
    if (sectionPresentAndNonEmpty(report, section)) {
      sectionsPresent.push(section);
    } else {
      sectionsMissing.push(section);
      issues.push({
        severity: 'error',
        field: section,
        message: `Required section "${section}" is missing or empty.`,
        suggestion: `Add a "## ${section}" section with concrete content.`,
      });
    }
  }

  const parsed = parseVerdict(report);
  const hasVerdict = parsed.verdict !== 'unknown';
  const hasScore = parsed.score !== null;
  if (!hasVerdict) {
    issues.push({
      severity: 'error',
      field: 'verdict',
      message: 'No explicit COVERED/PARTIAL/MISSING verdict found.',
      suggestion: 'State "**Verdict:** COVERED | PARTIAL | MISSING" in the Coverage Assessment.',
    });
  }
  if (!hasScore) {
    issues.push({
      severity: 'error',
      field: 'score',
      message: 'No "Overall Coverage Score" (0.0–1.0) found.',
      suggestion: 'State "**Overall Coverage Score:** 0.0–1.0".',
    });
  }

  const evidenceCount = countEvidenceItems(report);
  if (evidenceCount < minEvidenceItems) {
    issues.push({
      severity: 'warning',
      field: 'evidence',
      message: `Only ${evidenceCount} evidence item(s); expected at least ${minEvidenceItems}.`,
      suggestion: 'Cite specific files/symbols (**File:** `path`) and include brief code snippets.',
    });
  }

  // Internal consistency: a positive verdict that admits "no evidence".
  if (
    parsed.verdict === 'covered' &&
    /no evidence|not found|could not find|unable to (?:find|locate)/i.test(parsed.justification)
  ) {
    issues.push({
      severity: 'error',
      field: 'consistency',
      message: 'Verdict is COVERED but the justification reports missing evidence.',
      suggestion: 'Align the verdict with the evidence, or downgrade to PARTIAL/MISSING.',
    });
  }

  // Score ↔ evidence alignment (spec REQ3: "score justification aligns with
  // evidence"). A high coverage score must be backed by enough evidence items;
  // a confident verdict on thin evidence is a blocking error, not a warning.
  if (parsed.verdict === 'covered' && evidenceCount < minEvidencePerFinding) {
    issues.push({
      severity: 'error',
      field: 'evidence',
      message: `COVERED verdict is backed by only ${evidenceCount} evidence item(s); a positive finding needs at least ${minEvidencePerFinding}.`,
      suggestion: 'Add concrete file/symbol citations with code snippets, or lower the verdict/score.',
    });
  }
  if (parsed.score !== null && parsed.score >= 0.7 && evidenceCount < minEvidencePerFinding) {
    issues.push({
      severity: 'error',
      field: 'score',
      message: `Coverage score ${parsed.score} is not justified by the evidence (${evidenceCount} item(s)).`,
      suggestion: 'Either provide more traceable evidence or reduce the score to match it.',
    });
  }

  const qualityScore = computeQualityScore({
    sectionRatio: sections.length ? sectionsPresent.length / sections.length : 1,
    hasVerdict,
    hasScore,
    evidenceCount,
    minEvidenceItems,
    errorCount: issues.filter((i) => i.severity === 'error').length,
  });

  // Schema validity: does the structured projection parse?
  const schemaValid =
    hasVerdict &&
    hasScore &&
    parsed.verdict !== 'unknown' &&
    analysisReportSchema.safeParse({
      verdict: parsed.verdict,
      score: parsed.score ?? 0,
      sectionsPresent,
      evidenceCount,
      justification: parsed.justification || 'n/a',
    }).success;

  return {
    schemaValid,
    sectionsPresent,
    sectionsMissing,
    evidenceCount,
    qualityScore,
    hasVerdict,
    hasScore,
    issues,
  };
}

function computeQualityScore(args: {
  sectionRatio: number;
  hasVerdict: boolean;
  hasScore: boolean;
  evidenceCount: number;
  minEvidenceItems: number;
  errorCount: number;
}): number {
  const completeness = args.sectionRatio; // 0..1
  const verdictClarity = (args.hasVerdict ? 0.5 : 0) + (args.hasScore ? 0.5 : 0);
  const evidence =
    args.minEvidenceItems > 0 ? Math.min(1, args.evidenceCount / args.minEvidenceItems) : 1;
  let score = completeness * 0.45 + verdictClarity * 0.35 + evidence * 0.2;
  // Hard penalty for each blocking error.
  score -= args.errorCount * 0.1;
  return Math.max(0, Math.min(1, Math.round(score * 1000) / 1000));
}
