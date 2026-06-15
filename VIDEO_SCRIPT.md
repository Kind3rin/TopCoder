# Validation Video — Script & Storyboard (≤ 5 min)

A tight, reviewer-focused screencast proving the guardrails work, retry, and
handle errors. Record at 1080p; show the terminal large enough to read. Times
are budgets — aim to finish under 5:00.

> **Recording without voice-over?** Use the on-screen-caption workflow instead:
> follow [`video-demo/HOW-TO-RECORD.md`](./video-demo/HOW-TO-RECORD.md) and show
> the ready-made caption cards in [`video-demo/CAPTIONS.txt`](./video-demo/CAPTIONS.txt)
> before each command. This file is the narrated version of the same flow.

> Tooling note: use `pnpm` (or `corepack pnpm`) for every command. The repo is
> already installed; if not, run `pnpm install` before recording.

---

## 0. Setup (off-camera, before recording)

```bash
pnpm install
ollama pull qwen3:4b-instruct        # for the live segment only
# .env: WORKSPACE_PATH=<absolute path to ./workspace>, MAX_CONTEXT_SIZE=43960,
#       LLM_MODEL_NAME=qwen3:4b-instruct, LOCAL_DEV=true
```

Have two terminals ready and the challenge page closed (no spoilers on screen).

---

## 1. Intro — what this is (0:00 – 0:25)

Say:
> "Guardrails for the requirement-analyzer agent, built on Mastra's Processor
> API. Four major guardrails — false-negative, false-positive, output-quality,
> result-consistency — plus context-window management and two smart tools. All
> deterministic: no second LLM, sub-millisecond overhead."

Show: `architecture.md` §9 (the cascade diagram) on screen for 5 seconds.

---

## 2. Offline proof — the whole suite is green (0:25 – 1:15)

Run and let it scroll to the summary:

```bash
pnpm test:guardrails
```

Say while it runs:
> "67 deterministic tests, no Ollama needed. They run the real Processor
> adapters, not just helpers."

Point at the summary: **`# pass 67 / # fail 0`**.

Then the reproducible trace artifact:

```bash
pnpm traces
```

Point at:
> "`[false-negative] requirements=4 fn_retries=3 fp_blocks=1` and
> `[false-positive] requirements=3 ... fp_blocks=1` — replayed from the real
> test-data reports into a committed LibSQL DB under `src/mastra/public/`."

---

## 3. The two production failures, caught (1:15 – 2:15)

Open `tests/guardrails/real-data-false-positive.test.ts` /
`tests/guardrails/real-data-false-negative.test.ts` (or `evidence.test.ts`) and
narrate the two canonical cases from `test-data/`:

- **False positive REQ_06** — "COVERED @0.95 with **zero** `submission_read`
  calls. The false-positive guardrail flags `lacksCodeEvidence` and aborts with
  a retry asking for real reads."
- **False negative REQ_15** — "MISSING with **zero** reads, never opening
  `/docs/agents.md` which the requirement names. The false-negative guardrail
  names that exact file in its retry feedback."

Run just these:

```bash
pnpm dlx tsx --test tests/guardrails/real-data-false-negative.test.ts tests/guardrails/real-data-false-positive.test.ts
```

---

## 4. Spec criteria: symbol check + stub detection (2:15 – 3:00)

Say:
> "Two REQ2 criteria most solutions miss. First, AST symbol references must match
> indexed data — we cross-check cited `file:symbol` against
> `astIndexerService.getAllSymbols()`. Second, the code must really do what's
> claimed — we run stub detection on the cited code."

Run:

```bash
pnpm dlx tsx --test tests/guardrails/evidence.test.ts
```

Point at the passing tests:
- `a cited symbol absent from the AST index is flagged`
- `a positive verdict grounded in a stub is flagged`
- `a real cited symbol (REQ_09-style) is NOT flagged` (no over-triggering)

---

## 5. Termination — no infinite loops (3:00 – 3:30)

Say:
> "The spec demands no dead loops. This integration test drives the real
> processor cascade and proves each guardrail aborts on an unsafe conclusion AND
> stops aborting once maxRetries is reached."

Run:

```bash
pnpm dlx tsx --test tests/guardrails/processor-cascade.test.ts
```

Point at: `FN guardrail steps aside on an empty workspace (no dead loop)` and the
`terminates at the cap` assertions.

---

## 6. Live retry in Mastra Studio (3:30 – 4:40)

Say:
> "Now live on Ollama / qwen3:4b-instruct."

```bash
pnpm dev    # http://localhost:3000/studio
```

1. Open `studio/agents/requirement-analyzer-agent/chat/new`.
2. Paste the JSON for **REQ_15** (or REQ_06) as user input.
3. Watch the run timeline: the conclusion step is **aborted** by the guardrail;
   the log shows `[false-negative-guardrail]` / `[false-positive-guardrail]`
   with specific feedback; the agent then issues extra `submission_read` calls
   and re-concludes.

Error handling (quick):
> "If I stop Ollama mid-run, the APIErrorProcessor retries with backoff — and an
> empty submission folder makes the false-negative guardrail conclude MISSING
> without looping."

---

## 7. Close (4:40 – 5:00)

Say:
> "Four major guardrails, all wired and tested; single model end-to-end;
> context-window capped at MAX_CONTEXT_SIZE; 67 green tests plus a committed
> trace DB. Full steps in `Validation.md`, design in `architecture.md`. Thanks."

Show: `README.md` "What was implemented" table for the last 3 seconds.

---

### Recording tips

- Pre-run `pnpm install` so no install noise is on camera.
- Keep each test run to its scoped file (above) so output fits on screen.
- If the live segment is slow, pre-warm the model once before recording.
- Hard-cap at 5:00 — if tight, compress §3 and §4 by showing the test names
  scrolling rather than narrating each.
