/**
 * Unit tests for the Output Quality Verification guardrail (Major #3).
 *
 * Covers BOTH layers:
 *  - the pure validation logic (`validateReportStructure` in report-schema.ts), and
 *  - the Mastra processor adapter (`OutputQualityVerificationGuardrail`),
 *    imported from its real implementation file so this suite validates the
 *    actual shipped guardrail, not a re-implementation.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { OutputQualityVerificationGuardrail } from '../../src/mastra/agents/requirement-analyzer/guardrails/output-quality-processor.ts';
import { validateReportStructure } from '../../src/mastra/agents/requirement-analyzer/guardrails/report-schema.ts';
import { outputQualityConfig } from '../../src/mastra/agents/requirement-analyzer/guardrails/config.ts';
import { makeStepRunner } from './processor-harness.ts';

const runStep = makeStepRunner();

const GOOD_REPORT =
  '## Requirement Summary\nImplement JWT authentication.\n' +
  '## Implementation Evidence\n**File:** `src/auth/jwt.ts`\n```ts\nexport function signJwt() { return true; }\n```\n' +
  '**File:** `src/auth/verify.ts`\n```ts\nexport function verify() { return true; }\n```\n' +
  '## Constraint Verification\nAll constraints met.\n' +
  '## Coverage Assessment\nVerdict: COVERED\nOverall Coverage Score: 0.90\nJustification: implemented and read.';

// --- pure logic -------------------------------------------------------------

test('validateReportStructure: a complete report scores high with no blocking errors', () => {
  const v = validateReportStructure(
    GOOD_REPORT,
    outputQualityConfig.requiredSections,
    outputQualityConfig.minEvidenceItems,
    outputQualityConfig.minEvidencePerFinding,
  );
  assert.equal(v.hasVerdict, true);
  assert.equal(v.hasScore, true);
  assert.equal(v.issues.filter((i) => i.severity === 'error').length, 0);
  assert.ok(v.qualityScore >= outputQualityConfig.minQualityScore);
});

test('validateReportStructure: malformed input does not throw and is marked invalid', () => {
  // @ts-expect-error — deliberately passing a non-string report
  const v1 = validateReportStructure(null, outputQualityConfig.requiredSections, 1, 2);
  assert.equal(v1.schemaValid, false);
  assert.ok(v1.issues.some((i) => i.severity === 'error'));
  const v2 = validateReportStructure('', outputQualityConfig.requiredSections, 1, 2);
  assert.equal(v2.qualityScore, 0);
});

test('validateReportStructure: a stub report flags missing sections, verdict and score', () => {
  const v = validateReportStructure(
    'A rambling stub with no structure, no verdict, no score and no evidence whatsoever here.',
    outputQualityConfig.requiredSections,
    outputQualityConfig.minEvidenceItems,
    outputQualityConfig.minEvidencePerFinding,
  );
  assert.equal(v.hasVerdict, false);
  assert.equal(v.hasScore, false);
  assert.ok(v.sectionsMissing.length > 0);
  assert.ok(v.issues.some((i) => i.severity === 'error'));
});

test('validateReportStructure: COVERED on thin evidence is a blocking error', () => {
  const thin =
    '## Requirement Summary\nx\n## Implementation Evidence\n**File:** `a.ts`\n' +
    '## Constraint Verification\nok\n## Coverage Assessment\nVerdict: COVERED\nOverall Coverage Score: 0.9';
  const v = validateReportStructure(thin, outputQualityConfig.requiredSections, 1, 2);
  assert.ok(
    v.issues.some((i) => i.severity === 'error' && i.field === 'evidence'),
    'COVERED with < minEvidencePerFinding must be a blocking error',
  );
});

// --- processor adapter ------------------------------------------------------

test('OutputQualityVerificationGuardrail.processOutputStep aborts a stub report, then terminates at the cap', () => {
  const oq = new OutputQualityVerificationGuardrail();
  const stub =
    'This is a stub conclusion that rambles on at length without any required sections, ' +
    'no verdict token, no coverage score, and no file or code evidence at all.';

  const first = runStep(oq, { text: stub, retryCount: 0 });
  assert.equal(first.aborted, true, 'should abort a structurally invalid report');

  const atCap = runStep(oq, { text: stub, retryCount: outputQualityConfig.maxStructureRetries });
  assert.equal(atCap.aborted, false, 'must accept once maxStructureRetries is reached');
});

test('OutputQualityVerificationGuardrail.processOutputStep leaves a complete report untouched', () => {
  const oq = new OutputQualityVerificationGuardrail();
  const r = runStep(oq, { text: GOOD_REPORT, retryCount: 0 });
  assert.equal(r.aborted, false);
});
