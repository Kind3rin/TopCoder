# Requirement Analyzer Guardrails — Architecture

This document describes the guardrail architecture added to the
`requirement-analyzer` agent: what each guardrail does, where it sits in the
pipeline, how data flows through it, and how it maps to the codebase.

---

## 1. Background — the pipeline being guarded

The `tc-ai-reviewer` maps each challenge **requirement** to a **submission**
codebase and produces a coverage verdict. The relevant slice:

```
run-quality-gate.ts
  └─ requirementsAnalyzerWorkflow
       ├─ Requirement Analyzer agent   ← guardrails live here
       │    tools: submission_search, submission_read,
       │           suggest_searches (new), verify_evidence (new)
       │    inputProcessors:  ToolResultManager → ContextWindowGuardrail
       │    outputProcessors: OutputQuality → OutputQualityVerification
       │                      → FalseNegative → FalsePositive
       └─ Scoring Distiller agent       ← consumes the (now guarded) report
```

The agent runs a **multi-step tool loop**. On each step it may call tools or
emit text. The final step is the **conclusion**: the full Markdown analysis
report (a verdict + coverage score + evidence) with no further tool calls.

The two production failure modes the guardrails target (both reproduced from the
`test-data/` reports):

| Failure            | Real example                                                                                                         | Root cause                                                                   |
| ------------------ | -------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| **False positive** | `REQ_06` → `Implemented @0.95` with **0** `submission_read` calls, citing `backbone/integrations.py` it never opened | Verdict trusts search snippets / documentation prose instead of reading code |
| **False negative** | `REQ_15` → `MISSING @0.25` with **0** reads, never opening `/docs/agents.md` which the requirement _names_           | Concludes "not found" without enough searching/reading                       |

Both share one cure: **verdicts must be grounded in code that was actually
read**, and **negative verdicts must follow a thorough search**.

---

## 2. Design principles

1. **Deterministic guardrails, single model.** Every guardrail is pure
   TypeScript — no second LLM. This satisfies the "all guardrails use the same
   model" constraint (they use _none_), keeps added latency in the
   sub-millisecond range, and makes the logic unit-testable without Ollama.
2. **Separation of logic and adapter.** The decision logic lives in pure modules
   (`guardrails/*.ts` with no framework imports) consumed by thin Mastra
   `Processor` adapters. The same pure functions power the unit tests and the
   offline trace replay.
3. **Retry, don't rewrite.** When a conclusion is unsafe, the guardrail aborts
   the step with `args.abort(feedback, { retry: true })` and **specific**
   feedback, letting the model self-correct — the Mastra-idiomatic mechanism.
4. **Fail safe, never loop.** Every retrying guardrail has a hard `maxRetries`
   cap, and the false-negative guardrail steps aside on an empty/junk workspace
   so it can never spin forever.

---

## 3. Components

### 3.1 Shared substrate (pure)

| Module                          | Responsibility                                                                                  |
| ------------------------------- | ----------------------------------------------------------------------------------------------- |
| `guardrails/types.ts`           | Shared types + the config interfaces from the spec + a Zod `analysisReportSchema`               |
| `guardrails/config.ts`          | Env-overridable defaults; `MAX_CONTEXT_SIZE` (43960)                                            |
| `guardrails/path-utils.ts`      | Path normalization, code/doc classification, `pathWasRead`                                      |
| `guardrails/verdict.ts`         | Parse verdict + coverage score from the report; thresholds; quantization                        |
| `guardrails/tool-history.ts`    | `summarizeToolCalls` + rebuild history from persisted `toolUsage.calls`                         |
| `guardrails/message-inspect.ts` | Runtime adapter: live Mastra message list → `ToolCallRecord[]`, read-contents, requirement text |
| `guardrails/domain-synonyms.ts` | Domain knowledge base; concept→code-pattern expansion; missed-search analysis                   |
| `guardrails/evidence.ts`        | Claimed-path/snippet extraction; the FP and FN decision functions                               |
| `guardrails/report-schema.ts`   | Structural + quality validation, quality score, schema check                                    |
| `guardrails/context-window.ts`  | Pure `planContextCompaction` eviction planner                                                   |
| `guardrails/consistency.ts`     | `canonicalizeResult`, `resultsAreConsistent`                                                    |

### 3.2 Processors (Mastra `Processor` adapters)

| Processor                            | Stage               | Major req           |
| ------------------------------------ | ------------------- | ------------------- |
| `ContextWindowGuardrail`             | `processInputStep`  | Context-window mgmt |
| `OutputQualityVerificationGuardrail` | `processOutputStep` | #3                  |
| `FalseNegativeGuardrail`             | `processOutputStep` | #1                  |
| `FalsePositiveGuardrail`             | `processOutputStep` | #2                  |
| `ResultConsistencyGuardrail`         | `processOutputStep` | #4                  |

### 3.3 Smart tools (new, deterministic)

- **`suggest_searches(requirement)`** — expands a requirement into the concrete
  code-pattern queries to try (e.g. _authentication_ → `jwt`, `login`,
  `session`) and lists files the requirement names. Supports FN minimization.
- **`verify_evidence(path, symbol?, snippet?)`** — checks a citation against the
  AST index and the real file on disk: does the file exist, is the symbol
  indexed, is the snippet present, is the code a stub? Supports FP prevention.

---

## 4. Guardrail #1 — False-Negative Minimization

**Where:** `processors/false-negative-processor.ts`
(per REQ_01 constraint `[CONSTR_01_1]` — the False-Negative guardrail is a
*processor* and lives under `processors/`) → `guardrails/evidence.ts:evaluateFalseNegative`,
`guardrails/domain-synonyms.ts:analyzeMissedSearches`.

**Trigger:** conclusion step whose verdict is `MISSING`/`PARTIAL` (or score ≤
`negativeScoreThreshold`, default 0.5).

**Decision (pure):**

```
reasons = []
if searchCount  < minSearchAttempts          → reasons += "too few searches"
if readCount    < minReadAttempts (1)         → reasons += "no submission_read evidence"
if requirement names a file never read        → reasons += "unread named file(s)"
if a domain concept was never searched         → reasons += "missed concept(s)"
if tool output matches implementationIndicators→ reasons += "real code overlooked"

shouldRetry = isNegative
            AND reasons not empty
            AND workspace NOT empty       ← dead-loop guard
```

**Implementation indicators** (`implementationIndicators`, spec REQ1): regexes
for `class`/`def`/`function`/route decorators/SQL DDL. If real code surfaces in
the tool output yet the agent still concludes negative, the conclusion is
treated as under-investigated and a retry is requested.

**Domain knowledge** (`DOMAIN_KNOWLEDGE`): ~20 concepts, each with _triggers_
(words in the requirement) and _expansions_ (literal code tokens). A concept is
"covered" only if one of its expansions appears in an actual search query.

**Retry feedback** names the exact files to `submission_read`, the code patterns
to `submission_search`, and the requirement keywords to try.

**Dead-loop safety:** when the indexed workspace has ≤
`emptyWorkspaceFileThreshold` files (junk/empty submission), `shouldRetry` is
forced `false` — the agent is allowed to conclude "missing" immediately.

**Data flow:**

```
report text ─┬─► parseVerdict ──────────► negative?
messageList ─┼─► collectToolCallRecords ─► summarizeToolCalls ─► counts/queries/reads
             └─► getRequirementText ─────► deriveExpectedSearchTerms ─► missed concepts/files
astIndexer  ───► getFilePaths().length ──► empty-workspace guard
                                         ▼
                      evaluateFalseNegative ─► abort(retry) | pass
```

---

## 5. Guardrail #2 — False-Positive Prevention

**Where:** `false-positive-processor.ts` → `evidence.ts:evaluateFalsePositive`.

**Trigger:** conclusion step whose verdict is positive (`COVERED`, or `PARTIAL`
with score ≥ 0.5).

**Decision (pure):** a positive verdict is **unsupported** if any of:

- `lacksCodeEvidence` — `requireCodeEvidence` and **zero** `submission_read`
  calls (the canonical false positive, e.g. `REQ_06`);
- `docOnlyEvidence` — evidence cites code files but only documentation was read
  (relaxed for documentation requirements — see §5.1);
- `unreadClaimedPaths` — cited code files that were never read (>
  `maxUnverifiedPaths`, default 0);
- `hallucinatedPaths` — cited paths absent from the AST index;
- **`hallucinatedSymbols`** — cited `file:symbol` references whose **symbol** is
  absent from `getAllSymbols()` (the file IS indexed, so the index is
  authoritative for it). Directly satisfies the spec criterion _"AST symbol
  references must match indexed data"_;
- **`stubbedPaths`** — cited code that was read but `detectStubInContent` flags
  as an unimplemented stub (empty body / `pass` / `TODO` / `NotImplemented`).
  Satisfies _"the code subject should really do what the agent claims"_;
- `untraceableSnippets` — code snippets not found in any read content.

Each `EvidenceValidation` row also carries a `confidenceScore` (0–1) aggregating
read-grounding + index existence, matching the spec interface.

**Evidence grounding** uses `IndexView` built from `astIndexerService`
(`getFilePaths`, `getAllSymbols`) plus the read-contents map from the message
list and an injected `isStub` detector, so claims are cross-referenced against
_what the agent actually saw_, _what the index actually contains_, and _whether
the code is real_. The stub detector is injected (not imported in the pure
module) so the decision logic stays framework-free and unit-testable.

**Retry feedback** lists exactly which files to read, which symbols/paths are
unverifiable, and which cited code is a stub — instructing the agent to confirm
the code _does what it claims_.

**Non-over-triggering:** `REQ_09` (`Implemented`, real reads of
`backbone/models.py` citing the real `add_signal`/`get_signals` symbols) is
**not** flagged — proven by `evidence.test.ts` and
`real-data-false-positive.test.ts`.

### 5.1 Documentation requirements

A requirement that is itself a documentation deliverable (e.g. _"the README must
document X"_) is detected by `isDocRequirement`, and a doc read counts as valid
evidence — the code-evidence demand and `docOnlyEvidence` check are relaxed so a
correct doc-grounded `COVERED` is not wrongly retried.

---

## 6. Guardrail #3 — Output Quality Verification

**Where:** `output-quality-processor.ts` → `report-schema.ts:validateReportStructure`.

Validates the conclusion against the analysis schema:

- **Required sections** present _and non-empty_: Requirement Summary,
  Implementation Evidence, Constraint Verification, Coverage Assessment.
- **Verdict + coverage score** present and parseable.
- **Evidence count** ≥ `minEvidenceItems`.
- **Score ↔ evidence alignment** — a `COVERED` verdict or a coverage score
  ≥ 0.7 backed by fewer than `minEvidencePerFinding` evidence items is a
  **blocking error** (spec: _"score justification aligns with evidence"_).
- **Internal consistency** — a `COVERED` verdict whose justification admits "no
  evidence / not found" is a blocking error.
- **`qualityScore`** (0–1) = 0.45·completeness + 0.35·verdict-clarity +
  0.2·evidence − 0.1·errors. Below `minQualityScore` ⇒ retry.
- **Per-dimension thresholds** (`qualityThresholds`: `minCompleteness`,
  `minEvidence`, `minClarity`) — failing any single dimension also triggers a
  retry, exposing the three sub-scores the spec interface enumerates.
- **Schema check** — the structured projection is validated with Zod
  (`analysisReportSchema`).

This complements the pre-existing lightweight `OutputQualityProcessor`
(empty-response detection only), which is kept in the cascade.

---

## 7. Guardrail #4 — Result Consistency

**Where:** `providers/ollama.ts` (decoding) + `consistency-processor.ts` →
`consistency.ts` (canonicalization).

Two mechanisms guarantee _same requirement + same codebase ⇒ same score within
tolerance_:

1. **Deterministic decoding** — `temperature: 0`, `top_k: 1`, `top_p: 1`, fixed
   `seed` (env `LLM_SEED`, default 42). Removes sampling jitter at the source.
2. **Output-step reconciliation** — `ResultConsistencyGuardrail` runs on the
   conclusion step. `evaluateConsistency` (pure) canonicalizes the verdict/score
   via `canonicalizeResult` — quantizing the score to a fixed grid
   (`scoreQuantum`, default 0.05) and clamping it into the band implied by the
   explicit verdict. When the report's stated verdict and score disagree on band
   (e.g. `COVERED` with score 0.4), the conclusion is **non-reproducible** (a
   later run could round the other way), so the guardrail aborts with retry
   feedback naming the canonical (verdict, score). Bounded by
   `CONSISTENCY_MAX_RETRIES` (default 1). `resultsAreConsistent` checks two runs
   agree on verdict and on score within `scoreTolerance` (default 0.1).

---

## 8. Context-Window Management

**Where:** `context-window-processor.ts` → `context-window.ts:planContextCompaction`.

On every input step it estimates (via `tokenx`) the tokens held by tool results
in the thread. When the total exceeds the budget (`MAX_CONTEXT_SIZE −
reserveTokens`, i.e. `43960 − 8000`), it **evicts oldest results first**,
replacing each with a small referenceable stub (`_evicted: true` + a hint to
re-read), and **always preserves the freshest result**. The eviction set is
chosen by the pure, unit-tested `planContextCompaction`; the processor only
applies it. This runs after `ToolResultManager` (which already de-duplicates
results), so eviction is a last-resort hard cap that keeps the prompt under the
qwen3:4b-instruct window.

---

## 9. Processor ordering & control flow

```
INPUT  step: ToolResultManager (dedup) → ContextWindowGuardrail (budget)
OUTPUT step (conclusion only):
   OutputQualityProcessor            (empty response?)         ┐
   OutputQualityVerificationGuardrail(schema/quality OK?)      │ first to find
   FalseNegativeGuardrail            (negative & under-searched?) a problem
   FalsePositiveGuardrail            (positive & ungrounded?)   │ aborts+retries
   ResultConsistencyGuardrail        (verdict↔score reproducible?)┘
```

The cascade is intentional: quality/structure is fixed first (so a verdict is
parseable at all), then grounding is enforced, and finally the verdict↔score
pair is reconciled for reproducibility. Each guardrail is a no-op on
non-conclusion steps, so mid-investigation tool calls are never interrupted.

---

## 10. Performance

All guardrails are string/array operations over already-in-memory data; measured
overhead is < 1 ms per conclusion step (negligible against the < 90 s/req
budget). They add **no** network or LLM calls. The only repeated cost is token
estimation in the context-window guardrail, which is O(tool-results) and bounded
by the dedup step that precedes it.

---

## 11. File map

```
src/mastra/agents/requirement-analyzer/
├─ agent.ts                         # wires processors + tools (+ determinism)
├─ options.ts                       # activeTools incl. suggest_searches, verify_evidence
├─ processors/
│  ├─ index.ts                      # barrel (processors)
│  ├─ false-negative-processor.ts   # Major #1  (REQ_01 / CONSTR_01_1: lives in processors/)
│  ├─ output-quality.ts             # empty-response guard
│  └─ tools-result-manager.ts       # tool-result dedup/cache
├─ guardrails/
│  ├─ index.ts                      # barrel (re-exports FalseNegative for compat)
│  ├─ types.ts  config.ts  path-utils.ts  verdict.ts
│  ├─ tool-history.ts  message-inspect.ts  step-utils.ts
│  ├─ domain-synonyms.ts  evidence.ts  report-schema.ts
│  ├─ context-window.ts  consistency.ts
│  ├─ false-positive-processor.ts   # Major #2
│  ├─ output-quality-processor.ts   # Major #3
│  ├─ consistency-processor.ts      # Major #4
│  └─ context-window-processor.ts   # context-window mgmt
└─ tools/
   ├─ suggest-searches-tool.ts      # smart tool (FN)
   └─ verify-evidence-tool.ts       # smart tool (FP)

src/utils/providers/ollama.ts       # temperature 0 + seed (Major #4)
scripts/generate-guardrail-traces.ts # offline LibSQL trace artifact
tests/guardrails/*.test.ts           # 78 unit + integration + real-data tests
                                     #   per-guardrail suites import the real
                                     #   processors; processor-harness.ts shared
src/mastra/public/guardrail-traces.db# committed LibSQL artifact
```
