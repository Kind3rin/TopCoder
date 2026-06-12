import test from 'node:test';
import assert from 'node:assert/strict';
import { validateReportStructure } from '../../src/mastra/agents/requirement-analyzer/guardrails/report-schema.ts';
import { DEFAULT_REQUIRED_SECTIONS } from '../../src/mastra/agents/requirement-analyzer/guardrails/config.ts';

const GOOD_REPORT = `# Requirement Analysis Report

## 1. Requirement Summary
**ID:** REQ_01

## 2. Implementation Evidence
**File:** \`src/db/schema.ts\`
\`\`\`ts
export const accounts = table('accounts', {});
\`\`\`

## 3. Constraint Verification
| Constraint | Status | Evidence |
| persistence | Verified | schema.ts |

## 4. Coverage Assessment
**Overall Coverage Score:** 0.85
**Verdict:** COVERED
**Justification:** schema.ts defines the tables.
`;

test('validateReportStructure accepts a complete report', () => {
  const v = validateReportStructure(GOOD_REPORT, DEFAULT_REQUIRED_SECTIONS, 1);
  assert.deepEqual(v.sectionsMissing, []);
  assert.equal(v.hasVerdict, true);
  assert.equal(v.hasScore, true);
  assert.equal(v.schemaValid, true);
  assert.ok(v.qualityScore >= 0.9);
  assert.equal(v.issues.filter((i) => i.severity === 'error').length, 0);
});

test('validateReportStructure flags missing sections and verdict', () => {
  const v = validateReportStructure(
    '## 1. Requirement Summary\nsome text',
    DEFAULT_REQUIRED_SECTIONS,
    1,
  );
  assert.ok(v.sectionsMissing.includes('Coverage Assessment'));
  assert.equal(v.hasVerdict, false);
  assert.equal(v.schemaValid, false);
  assert.ok(v.qualityScore < 0.6);
  assert.ok(v.issues.some((i) => i.field === 'verdict'));
});

test('validateReportStructure flags COVERED verdict that admits no evidence', () => {
  const report = GOOD_REPORT.replace(
    '**Justification:** schema.ts defines the tables.',
    '**Justification:** could not find any evidence in the codebase.',
  );
  const v = validateReportStructure(report, DEFAULT_REQUIRED_SECTIONS, 1);
  assert.ok(v.issues.some((i) => i.field === 'consistency'));
});

test('validateReportStructure warns on insufficient evidence', () => {
  const report = GOOD_REPORT.replace('**File:** `src/db/schema.ts`', 'no file ref here').replace(
    /```ts[\s\S]*?```/,
    'no code block',
  );
  const v = validateReportStructure(report, DEFAULT_REQUIRED_SECTIONS, 1);
  assert.ok(v.issues.some((i) => i.field === 'evidence'));
});
