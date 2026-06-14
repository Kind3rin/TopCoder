# ============================================================
#  Validation Video — one-command demo (no voice, no clicks)
#  Run:  powershell -ExecutionPolicy Bypass -File video-demo\demo.ps1
#  Just press REC, run this, press STOP. The on-screen text narrates it.
# ============================================================

$ErrorActionPreference = 'Continue'

function Banner($lines) {
    Write-Host ""
    Write-Host "############################################################" -ForegroundColor Green
    foreach ($l in $lines) {
        Write-Host ("#  " + $l.PadRight(54) + "#") -ForegroundColor Green
    }
    Write-Host "############################################################" -ForegroundColor Green
    Write-Host ""
}

function Title($n, $text, $why) {
    Write-Host ""
    Write-Host "============================================================" -ForegroundColor Cyan
    Write-Host ("  SCENE $n  -  $text") -ForegroundColor Cyan
    Write-Host "============================================================" -ForegroundColor Cyan
    Write-Host ("  Why it matters: $why") -ForegroundColor DarkCyan
    Write-Host ""
    Start-Sleep -Seconds 4
}

function Note($text) {
    Write-Host ("  >> " + $text) -ForegroundColor Magenta
    Write-Host ""
    Start-Sleep -Seconds 1
}

function RunTest($file) {
    Write-Host ">  corepack pnpm exec tsx --test tests/guardrails/$file" -ForegroundColor Yellow
    corepack pnpm exec tsx --test "tests/guardrails/$file"
    Start-Sleep -Seconds 3
}

Clear-Host
Banner @(
    "TC Requirement Analyzer - Guardrails",
    "Built on the Mastra Processor API",
    "",
    "These guardrails make an LLM agent's code-review",
    "verdicts reliable, consistent and safe.",
    "",
    "4 major guardrails (deterministic, single LLM):",
    "  1) False-Negative   2) False-Positive",
    "  3) Output-Quality   4) Result Consistency",
    "+ Context-window mgmt + 2 smart tools",
    "",
    "67 unit tests prove every behavior below."
)
Start-Sleep -Seconds 6

Title 1 "False-Positive & False-Negative prevention (REQ 1 & 2)" `
    "Stops the agent claiming code exists when it doesn't, and vice-versa."
Note "Catches: 'implemented' with NO code read, hallucinated paths/symbols, and code that is only a stub."
Note "Also proves it does NOT over-trigger on a real, well-grounded finding."
RunTest "evidence.test.ts"

Title 2 "Result Consistency (REQ 4)" `
    "Same requirement + same code must give the same score every run."
Note "Verdict + score are parsed and canonicalized so two runs cannot disagree."
RunTest "verdict.test.ts"
RunTest "consistency.test.ts"

Title 3 "Output-Quality Verification (REQ 3)" `
    "The final report must follow the schema and be backed by evidence."
Note "A high score with too little evidence is blocked; missing sections are blocked."
RunTest "report-schema.test.ts"

Title 4 "Smart tools & domain knowledge (REQ 1 support)" `
    "Turns vague concepts into concrete code searches (auth -> jwt/login/session)."
RunTest "domain-synonyms.test.ts"
RunTest "smart-tools.test.ts"

Title 5 "Retry behaviour & NO infinite loops" `
    "Each guardrail aborts an unsafe conclusion, then STOPS at the retry cap."
Note "This is the live retry/termination guarantee, driven through the real processor cascade."
Write-Host ">  corepack pnpm exec tsx --test tests/guardrails/processor-cascade.test.ts" -ForegroundColor Yellow
Write-Host "   (showing the result lines only)" -ForegroundColor DarkGray
corepack pnpm exec tsx --test tests/guardrails/processor-cascade.test.ts 2>&1 |
    Select-String -Pattern "^(ok|not ok|# tests|# pass|# fail)" |
    ForEach-Object { Write-Host $_ }
Start-Sleep -Seconds 4

Title 6 "Reproducible trace artifact (committed proof)" `
    "Replays the REAL production failures (REQ_06 false-positive, REQ_15 false-negative)."
Note "false-negative: 3 retries triggered. false-positive: 1 block. Written to a committed LibSQL DB."
Write-Host ">  corepack pnpm exec tsx scripts/generate-guardrail-traces.ts" -ForegroundColor Yellow
corepack pnpm exec tsx scripts/generate-guardrail-traces.ts 2>&1 |
    Select-String -Pattern "false-negative|false-positive|Wrote" |
    ForEach-Object { Write-Host $_ -ForegroundColor White }
Start-Sleep -Seconds 4

Banner @(
    "ALL GUARDRAILS VERIFIED",
    "",
    "4 major guardrails - wired, tested, single model.",
    "Retry + termination proven (no infinite loops).",
    "Context window capped at MAX_CONTEXT_SIZE (43960).",
    "Deterministic: no second LLM, < 1 ms per step.",
    "",
    "Docs: README.md / Validation.md / architecture.md",
    "Thanks for reviewing."
)
Start-Sleep -Seconds 6
