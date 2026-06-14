# Come registrare il Validation Video (guida passo-passo)

Non serve esperienza. Segui questi passi nell'ordine. Durata finale: **≤ 5 min**.

---

## A. Cosa ti serve (una volta sola)

1. **Registratore schermo** — su Windows 11 hai già **Xbox Game Bar**:
   premi `Win + G`, poi il pulsante di registrazione (o direttamente
   `Win + Alt + R` per avviare/fermare). Il file finisce in
   `C:\Users\lucat\Videos\Captures\`.
   - In alternativa, gratis e più completo: **OBS Studio** o **ShareX**.
2. **Microfono** attivo (anche quello del laptop va bene). Parla in inglese
   seguendo le frasi qui sotto — oppure in italiano se preferisci, l'importante
   è mostrare i risultati.
3. **Ollama** avviato con il modello, **solo** per la parte live (Sezione 6):
   ```powershell
   ollama pull qwen3:4b-instruct
   ```
4. Dipendenze installate (già fatto): se dubbi, `corepack pnpm install`.

> Suggerimento: fai una prova di 20 secondi per controllare che audio + schermo
> vengano registrati, poi cancella la prova.

---

## B. Preparazione (PRIMA di premere REC)

1. Apri **un terminale PowerShell** nella cartella del progetto:
   `C:\Progetti\GIT\TopCoderChallenge`
2. Imposta `.env` con il percorso assoluto del workspace:
   ```
   WORKSPACE_PATH=C:\Progetti\GIT\TopCoderChallenge\workspace
   MAX_CONTEXT_SIZE=43960
   LLM_MODEL_NAME=qwen3:4b-instruct
   LOCAL_DEV=true
   ```
3. Ingrandisci il font del terminale (Ctrl + rotellina, o impostazioni) così il
   testo è leggibile nel video.
4. Tieni aperti questi due file in un editor, pronti da mostrare:
   - `architecture.md`
   - `video-demo/REQ_15-false-negative.json`

---

## C. La registrazione (premi REC e segui le 7 scene)

I comandi sono **copia-incolla**. Le frasi tra virgolette sono cosa dire (puoi
adattarle). I tempi sono indicativi.

### Scena 1 — Intro (0:00–0:25)
Mostra `architecture.md` (la sezione 9, il diagramma del cascade).
> "These are guardrails for the requirement-analyzer agent, built on Mastra's
> Processor API. Four major guardrails — false-negative, false-positive,
> output-quality, result-consistency — all deterministic, no second LLM."

### Scena 2 — Tutti i test verdi (0:25–1:15)
```powershell
corepack pnpm test:guardrails
```
> "67 deterministic tests, no Ollama needed. They run the real processor
> adapters, not just helper functions."

Aspetta la riga finale e indicala: **`# pass 67  # fail 0`**.

Poi l'artefatto di trace riproducibile:
```powershell
corepack pnpm exec tsx scripts/generate-guardrail-traces.ts
```
> "This replays the real test-data reports into a committed LibSQL trace DB:
> false-negatives retried, false-positives blocked."

Indica: `[false-negative] ... fn_retries=3 fp_blocks=1` e
`[false-positive] ... fp_blocks=1`.

### Scena 3 — I due fallimenti di produzione, catturati (1:15–2:15)
```powershell
corepack pnpm exec tsx --test tests/guardrails/real-data.test.ts
```
> "The two real failures from the test-data. REQ_06: COVERED at 0.95 with zero
> reads — the false-positive guardrail flags it. REQ_15: MISSING with zero
> reads, never opening /docs/agents.md which the requirement names — the
> false-negative guardrail names that exact file in its retry feedback."

### Scena 4 — Criteri spec: symbol check + stub detection (2:15–3:00)
```powershell
corepack pnpm exec tsx --test tests/guardrails/evidence.test.ts
```
> "Two REQ2 criteria: cited AST symbols must exist in the index, and the code
> must really do what's claimed — we run stub detection. And we don't
> over-trigger: a real cited symbol passes."

Indica i test: `a cited symbol absent from the AST index is flagged`,
`a positive verdict grounded in a stub is flagged`,
`a real cited symbol (REQ_09-style) is NOT flagged`.

### Scena 5 — Nessun loop infinito (3:00–3:30)
```powershell
corepack pnpm exec tsx --test tests/guardrails/processor-cascade.test.ts
```
> "The integration test proves every guardrail aborts on an unsafe conclusion
> AND stops once maxRetries is reached — no infinite loops — plus the
> empty-workspace step-aside."

### Scena 6 — Retry dal vivo in Mastra Studio (3:30–4:40)

> **Usa REQ_06 (false-positive): NON richiede setup.** Il workspace è già
> preconfigurato col submission false-positive, quindi questa demo funziona
> subito. (La variante false-negative REQ_15 è documentata in fondo, Sezione F,
> e richiede uno swap del submission — falla solo se vuoi.)

Avvia il server (lascialo girare):
```powershell
corepack pnpm dev
```
Apri nel browser: **http://localhost:3000/studio**

1. Vai su **Agents → requirement-analyzer-agent → Chat → New**
   (URL diretto: `http://localhost:3000/studio/agents/requirement-analyzer-agent/chat/new`).
2. Apri il file `video-demo/REQ_06-false-positive.json`, **copia tutto** il
   contenuto e **incollalo** come messaggio utente, poi invia.
3. Osserva la timeline del run:
   - se l'agente prova a concludere COVERED senza leggere il codice, lo step di
     conclusione viene **abortito** dal guardrail;
   - nei log compare `[false-positive-guardrail]` con il feedback che chiede di
     leggere i file e verificare il codice;
   - l'agente fa `submission_read` sui file citati e ri-conclude con evidenze.

> "Live on Ollama qwen3:4b-instruct: the false-positive guardrail blocks a
> COVERED verdict that isn't grounded in code actually read, asks for the
> specific reads, and the agent self-corrects with real evidence."

(Facoltativo, se hai tempo) Error handling:
> "If I stop Ollama mid-run, the APIErrorProcessor retries with backoff."

### Scena 7 — Chiusura (4:40–5:00)
Mostra la tabella "What was implemented" in `README.md`.
> "Four major guardrails, wired and tested; single model end-to-end;
> context-window capped at MAX_CONTEXT_SIZE; 67 green tests plus a committed
> trace DB. Full steps in Validation.md. Thanks."

**Ferma la registrazione** (`Win + Alt + R`).

---

## D. Dopo la registrazione

1. Controlla che il video duri **meno di 5:00**. Se sfori, taglia la Scena 4
   (mostra solo i nomi dei test che scorrono, senza narrare ognuno).
2. Rinominalo `validation-video.mp4`.
3. **Come consegnarlo** (scegli UNA):
   - **Link** (consigliato se >50 MB): caricalo su YouTube come **"Non in
     elenco" (Unlisted)**, o su Google Drive / Loom, e incolla il link nella
     submission e in fondo al `README.md`.
   - **Incluso**: se è piccolo, mettilo nella cartella del progetto e
     ri-genera lo zip (ti aiuto io a rifarlo). Attenzione: i video sono pesanti,
     il link è quasi sempre la scelta migliore.

---

## E. Se qualcosa non va

- `corepack: command not found` → usa `pnpm` al posto di `corepack pnpm`.
- Studio non si apre → controlla che `corepack pnpm dev` sia ancora in
  esecuzione e che la porta sia `3000`.
- Il guardrail non aborta sul REQ_15 live → assicurati che
  `WORKSPACE_PATH` punti alla cartella `workspace` giusta e che dentro
  `workspace/submission` ci sia il submission false-negative (vedi `README.md`
  → "Test-data setup"). Per la demo del false-POSITIVE (REQ_06) va bene il
  submission già preconfigurato.
- Game Bar non registra una finestra → registra a schermo intero, oppure usa
  OBS/ShareX.

---

## F. (Opzionale) Demo del false-NEGATIVE REQ_15

Solo se vuoi mostrare anche il caso false-negative. Richiede di sostituire il
submission nel workspace **prima** di avviare `corepack pnpm dev`:

```powershell
Remove-Item -Recurse -Force workspace\submission
New-Item -ItemType Directory workspace\submission | Out-Null
Expand-Archive test-data\false-NEGATIVE-submission.zip -DestinationPath workspace\submission
```

Poi nella Scena 6 incolla `video-demo/REQ_15-false-negative.json` invece del
REQ_06. Atteso: `[false-negative-guardrail]` aborta il MISSING prematuro e
nomina `/docs/agents.md` da leggere.

**Per ripristinare** il submission false-positive dopo la demo:
```powershell
Remove-Item -Recurse -Force workspace\submission
New-Item -ItemType Directory workspace\submission | Out-Null
Expand-Archive test-data\false-POSITIVE-submission.zip -DestinationPath workspace\submission
```
(Oppure ripristina da git se il workspace è tracciato.)
