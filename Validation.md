# Validation Guide

Step-by-step validation for every challenge requirement. Two complementary
paths are provided:

- **A. Offline / deterministic** — runs without Ollama. Proves the guardrail
  logic against the **real** `test-data/` reports. This is the fastest way for a
  reviewer to confirm correctness and is fully reproducible in CI.
- **B. Live agent** — runs the guarded agent in Mastra Studio against Ollama
  (`qwen3:4b-instruct`) to observe retries/aborts end-to-end.

```bash
# one-time
pnpm install
```

---

## A. Offline validation (no LLM required)

### Run everything

```bash
pnpm test               # full suite: 67 guardrail tests + all pre-existing tests
pnpm test:guardrails    # just the guardrail suite
pnpm traces             # regenerate src/mastra/public/guardrail-traces.db
```

Expected: **all tests pass**, and `pnpm traces` prints:

```
[false-negative] requirements=4 fn_retries=3 fp_blocks=1
[false-positive] requirements=3 fn_retries=1 fp_blocks=1
Wrote 7 guardrail traces -> .../src/mastra/public/guardrail-traces.db
```

The fixtures under `tests/guardrails/fixtures/` are extracted **verbatim** from
the provided `test-data/*.zip` reports (`requirementAnalyzer` text +
`toolUsage.calls`), so these assertions reflect the production model's actual
behaviour.

---

### Requirement 1 — False-Negative Minimization

**Validates:** agent cannot declare "not implemented" without minimum tool
calls; missed domain synonyms / unread named files trigger a retry; empty
workspaces do not loop.

```bash
pnpm dlx tsx --test tests/guardrails/evidence.test.ts tests/guardrails/domain-synonyms.test.ts tests/guardrails/real-data-false-negative.test.ts
```

Key checks (all asserted):

- `FALSE-NEGATIVE REQ_15: MISSING verdict reached with 0 reads -> guardrail
retries` — the real false negative is caught; feedback names `/docs/agents.md`.
- `evaluateFalseNegative: empty workspace steps aside (no dead loop)` —
  `shouldRetry === false` when `indexedFileCount === 0`.
- `deriveExpectedSearchTerms expands "authentication" into code tokens` — the
  synonym knowledge base (`auth → jwt/login/session/token`).
- `evaluateFalseNegative: a well-investigated MISSING is accepted` — no
  over-triggering once searches+read are sufficient.

In the trace DB, every documented false negative (`REQ_15`, `REQ_19`, `REQ_20`)
has `fn_should_retry = 1`.

---

### Requirement 2 — False-Positive Prevention

**Validates:** positive findings must be grounded in code actually read; cited
paths/symbols must exist; snippets must be traceable.

```bash
pnpm dlx tsx --test tests/guardrails/evidence.test.ts tests/guardrails/false-positive.test.ts tests/guardrails/real-data-false-positive.test.ts
```

`false-positive.test.ts` imports and drives the real
`FalsePositiveGuardrail` processor (`processOutputStep`) AND the pure
`evaluateFalsePositive` logic, including a malformed-input guard test.

Key checks (all asserted):

- `FALSE-POSITIVE REQ_06: Implemented@0.95 with 0 reads -> guardrail retries` —
  `lacksCodeEvidence === true`, `hasUnsupportedClaim === true`.
- `FALSE-POSITIVE REQ_09: Implemented but grounded in real reads -> not flagged`
  — guardrail does **not** over-trigger when code was read.
- `evaluateFalsePositive: doc-only evidence is flagged`.
- `evaluateFalsePositive: hallucinated path (not in index) is flagged`.
- **AST symbol cross-check** — `a cited symbol absent from the AST index is
  flagged` (`hallucinatedSymbols`), while `a real cited symbol (REQ_09-style) is
  NOT flagged`. Satisfies _"AST symbol references must match indexed data"_.
- **Stub detection** — `a positive verdict grounded in a stub is flagged`
  (`stubbedPaths`). Satisfies _"the code should really do what the agent
  claims"_.

In the trace DB, `REQ_06` has `fp_unsupported = 1` while `REQ_09` has
`fp_unsupported = 0`. (The symbol/stub checks require the live AST index, so
they fire in the running agent; the offline trace asserts the read-grounding
path.)

---

### Requirement 3 — Output Quality Verification

**Validates:** report conforms to the schema; required sections present and
non-empty; verdict/score present; evidence sufficient; verdict↔evidence
consistency.

```bash
pnpm dlx tsx --test tests/guardrails/report-schema.test.ts tests/guardrails/output-quality.test.ts
```

`output-quality.test.ts` imports and drives the real
`OutputQualityVerificationGuardrail` processor (`processOutputStep`) AND the pure
`validateReportStructure` logic, including a malformed-input guard test.

Key checks: a complete report scores ≥ 0.9 and `schemaValid`; a stub report
reports missing sections, no verdict, `schemaValid === false`, quality < 0.6; a
`COVERED` verdict that admits "could not find evidence" raises a `consistency`
error; and a **`COVERED`@high-score report with too few evidence items raises a
blocking `evidence`/`score` error** (spec: _"score justification aligns with
evidence"_) while a well-evidenced report does not. Per-dimension
`qualityThresholds` (completeness/evidence/clarity) gate the retry alongside the
blended `minQualityScore`.

---

### Requirement 4 — Result Consistency

**Validates:** same requirement + same codebase ⇒ same score within tolerance,
and the verdict↔score pair is reconciled at runtime for reproducibility.

```bash
pnpm dlx tsx --test tests/guardrails/consistency.test.ts tests/guardrails/processor-cascade.test.ts
```

Key checks: scores in the same quantum bucket collapse to one value; two
near-identical runs are consistent within tolerance; different verdicts are not
consistent. `evaluateConsistency` flags a verdict/score band mismatch (e.g.
`COVERED` with score 0.4) and the `ResultConsistencyGuardrail` aborts with a
corrective retry — and accepts once `CONSISTENCY_MAX_RETRIES` is reached (no
loop), asserted in `processor-cascade.test.ts`. Determinism at the source is
configured in `src/utils/providers/ollama.ts` (`temperature: 0`, `top_k: 1`,
fixed `seed`).

---

### Requirement 6 — Unit Tests for All New Guardrails

Every guardrail has a dedicated unit suite that **imports its real
implementation** (the processor adapter AND its pure logic), plus an integration
cascade. Run the full set:

```bash
pnpm test:guardrails
```

| Guardrail            | Dedicated suite(s)                                                        | Imports the real processor?            |
| -------------------- | ------------------------------------------------------------------------- | -------------------------------------- |
| False-Negative (#1)  | `real-data-false-negative.test.ts`, `processor-cascade.test.ts`           | `FalseNegativeGuardrail` (processors/) |
| False-Positive (#2)  | `false-positive.test.ts`, `real-data-false-positive.test.ts`, cascade     | `FalsePositiveGuardrail`               |
| Output Quality (#3)  | `output-quality.test.ts`, `report-schema.test.ts`, cascade                | `OutputQualityVerificationGuardrail`   |
| Result Consistency (#4) | `consistency.test.ts`, cascade                                         | `ResultConsistencyGuardrail`           |

Each `*-processor` is exercised through `processOutputStep`, and the pure logic
(`evaluateFalsePositive`, `validateReportStructure`, `evaluateConsistency`,
`evaluateFalseNegative`) has direct assertions including malformed-input guards.
78 tests total, all passing.

---

### Constraints

- **Existing tests still pass** — `pnpm test` runs the original `tests/ast/*` and
  `tests/workspace-indexer` suites unchanged.
- **Termination / no infinite loops** — `pnpm dlx tsx --test
tests/guardrails/processor-cascade.test.ts` drives the real `processOutputStep`
  adapters and asserts every guardrail aborts-with-retry on an unsafe conclusion
  **and** accepts (stops aborting) once its `maxRetries` is reached, plus the
  false-negative empty-workspace step-aside. This is the integration proof
  behind the "no infinite loops" guarantee.
- **Context-window overflow** — `pnpm dlx tsx --test
tests/guardrails/context-window.test.ts` validates oldest-first eviction down
  to `MAX_CONTEXT_SIZE − reserve` while preserving the freshest result.
- **Single model / no extra LLM** — guardrails are pure functions; grep confirms
  no model is instantiated under `guardrails/`. Every agent/scorer defaults to
  the same model (`qwen3:4b-instruct`, overridable via `LLM_MODEL_NAME`).
- **Requirement input schema unchanged** — `prompt-builder.ts` and the
  requirement schema are untouched.
- **Doc-deliverable requirements** — the false-positive guardrail recognises a
  documentation requirement (e.g. "the README must document X") and accepts a
  doc read as valid evidence instead of demanding code (see
  `evidence.test.ts`).

---

## B. Live validation in Mastra Studio (Ollama)

Prerequisites: Ollama running with the model pulled.

```bash
ollama pull qwen3:4b-instruct
# .env: OLLAMA_HOST, LLM_PROVIDER_NAME=TC-Ollama, LLM_MODEL_NAME=qwen3:4b-instruct,
#       MAX_CONTEXT_SIZE=43960, LOCAL_DEV=true,
#       WORKSPACE_PATH=<absolute path to ./workspace>
```

### Set up a test submission

```bash
# False-positive submission is preconfigured under workspace/submission.
# To test the false-negative case, swap it in:
rm -rf workspace/submission && mkdir -p workspace/submission
unzip test-data/false-NEGATIVE-submission.zip -d workspace/submission
# (challenge-context.json already lives in ./workspace)
```

### Run

```bash
pnpm dev          # http://localhost:3000/studio
```

1. **Single requirement (observe a guardrail retry):** open
   `studio/agents/requirement-analyzer-agent/chat/new` and paste the JSON for
   `REQ_15` (or `REQ_06`). Watch the run timeline: the conclusion step is
   **aborted** by the guardrail with feedback, the agent issues additional
   `submission_read` calls, and only then finalizes. The abort reason appears in
   the logs as `[false-negative-guardrail]` / `[false-positive-guardrail]`.
2. **Full workflow:** run
   `studio/workflows/requirementsAnalyzerWorkflow/graph` to iterate all
   requirements and produce the full report.
3. **Error handling / retry:** stop Ollama mid-run to see `APIErrorProcessor`
   retry with backoff; empty the submission folder to confirm the false-negative
   guardrail does **not** loop (it concludes MISSING without retrying).

### LibSQL artifacts

With `LOCAL_DEV=true`, runs persist to `*.db` (memory + storage). Copy the
freshest into `src/mastra/public/` as described in `README.md →
"Generating LibSQL trace artifacts"`. The committed
`src/mastra/public/guardrail-traces.db` is the offline verification trace from
`pnpm traces`.
