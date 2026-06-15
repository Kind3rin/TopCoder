# Come registrare il Validation Video — SENZA voce (didascalie a schermo)

Niente microfono, niente parlato. Mostri dei "cartelli" di testo a schermo e poi
lanci i comandi. Durata finale: **≤ 5 min**. È un metodo pulito e accettato dai
reviewer: l'importante è che si **vedano i guardrail funzionare**.

---

## A. Preparazione (una volta sola)

1. **Registratore schermo** — su Windows 11 è già incluso:
   `Win + Alt + R` avvia/ferma la registrazione. Il file finisce in
   `C:\Users\lucat\Videos\Captures\`.
   (Alternative gratis e più comode: **ShareX** o **OBS Studio**.)
   → **Non serve attivare il microfono.** Anzi, tienilo spento/mutato.
2. Dipendenze già installate. In dubbio: `corepack pnpm install`.
3. Solo per la parte live (Scena 6): `ollama pull qwen3:4b-instruct`.

---

## B. Disposizione dello schermo (il trucco anti-errore)

Apri **due finestre** e basta:

- **Blocco note** con il file `video-demo/CAPTIONS.txt` aperto.
  - Ingrandisci il font: menu *Formato/Visualizza > Carattere* → 20–24pt.
  - Premi `F11` o massimizza così riempie lo schermo.
- **PowerShell** nella cartella `C:\Progetti\GIT\TopCoderChallenge`.
  - Ingrandisci il font del terminale (Ctrl + rotellina del mouse).

Il flusso per OGNI scena è sempre lo stesso:
> **mostra il cartello (3 sec)** → **passa al terminale** → **lancia il comando**
> → **aspetta il risultato** → **torna al cartello successivo**.

Passi tra le due finestre con `Alt + Tab`.

---

## C. Setup `.env` (prima di registrare)

Controlla che `.env` contenga:
```
WORKSPACE_PATH=C:\Progetti\GIT\TopCoderChallenge\workspace
MAX_CONTEXT_SIZE=43960
LLM_MODEL_NAME=qwen3:4b-instruct
LOCAL_DEV=true
```

Fai una prova di 15 secondi (`Win + Alt + R`, mostra un cartello, ferma) e
guarda il file in `Videos\Captures` per essere sicuro che registri lo schermo.
Poi cancella la prova.

---

## D. Registrazione — le 7 scene

I cartelli sono già pronti in `CAPTIONS.txt` (uno per scena, nell'ordine). I
comandi sono **copia-incolla**. Niente da dire: il testo a schermo spiega tutto.

| Scena | Mostra il cartello… | Poi nel terminale lancia |
|------|----------------------|--------------------------|
| 1 | CAPTION 1 (intro) | *(facoltativo)* apri `architecture.md` per 5 sec |
| 2 | CAPTION 2 | `corepack pnpm test:guardrails` |
| 2b | CAPTION 2b | `corepack pnpm exec tsx scripts/generate-guardrail-traces.ts` |
| 3 | CAPTION 3 | `corepack pnpm exec tsx --test tests/guardrails/real-data-false-negative.test.ts tests/guardrails/real-data-false-positive.test.ts` |
| 4 | CAPTION 4 | `corepack pnpm exec tsx --test tests/guardrails/evidence.test.ts` |
| 5 | CAPTION 5 | `corepack pnpm exec tsx --test tests/guardrails/processor-cascade.test.ts` |
| 6 | CAPTION 6 | `corepack pnpm dev` → browser (vedi sotto) |
| 7 | CAPTION 7 (close) | *(niente, poi ferma la registrazione)* |

Dopo ogni comando, lascia che l'output resti a schermo **2–3 secondi** così si
legge il risultato (es. `# pass 67  # fail 0`), poi passa al cartello dopo.

### Dettaglio Scena 6 (la parte live)
1. Lancia `corepack pnpm dev` e lascialo girare.
2. Apri il browser su **http://localhost:3000/studio**
3. Vai su **Agents → requirement-analyzer-agent → Chat → New**
4. Apri `video-demo/REQ_06-false-positive.json`, **copia tutto**, **incolla**
   come messaggio e invia.
5. Inquadra la timeline del run: lo step di conclusione viene **abortito** dal
   guardrail (log `[false-positive-guardrail]`), poi l'agente legge i file e
   ri-conclude. Bastano ~30–40 secondi.

> Questa demo usa REQ_06 e **non richiede setup**: il workspace è già pronto.
> (La variante false-negative REQ_15 è in fondo, Sezione F — opzionale.)

**Ferma la registrazione** con `Win + Alt + R`.

---

## E. Dopo la registrazione

1. Controlla che duri **meno di 5:00**. Se sfori, taglia la Scena 2b o accorcia
   la Scena 6.
2. Rinomina il file `validation-video.mp4`.
3. **Consegna** (scegli UNA):
   - **Link (consigliato):** carica su YouTube come **"Non in elenco /
     Unlisted"**, o Google Drive con link condivisibile. Incolla l'URL nella
     submission TopCoder **e** nel `README.md` (dove c'è `<PASTE VIDEO LINK
     HERE>`).
   - **Incluso nello zip:** solo se il file è piccolo. I video sono pesanti — il
     link è quasi sempre meglio.
4. Quando hai il link, **fammelo sapere**: aggiorno il README e rigenero
   `submission.zip` in un attimo.

---

## F. (Opzionale) Demo del false-NEGATIVE REQ_15

Solo se vuoi anche questo caso. **Prima** di avviare `corepack pnpm dev`,
sostituisci il submission nel workspace:

```powershell
Remove-Item -Recurse -Force workspace\submission
New-Item -ItemType Directory workspace\submission | Out-Null
Expand-Archive test-data\false-NEGATIVE-submission.zip -DestinationPath workspace\submission
```
Poi incolla `video-demo/REQ_15-false-negative.json`. Atteso:
`[false-negative-guardrail]` aborta il MISSING e nomina `/docs/agents.md`.

Ripristino dopo la demo:
```powershell
Remove-Item -Recurse -Force workspace\submission
New-Item -ItemType Directory workspace\submission | Out-Null
Expand-Archive test-data\false-POSITIVE-submission.zip -DestinationPath workspace\submission
```

---

## G. Se qualcosa non va

- `corepack: command not found` → usa `pnpm` al posto di `corepack pnpm`.
- Studio non si apre → verifica che `corepack pnpm dev` sia ancora attivo e la
  porta sia `3000`.
- Game Bar non registra una finestra → registra a **schermo intero**, o usa
  ShareX/OBS.
- Vuoi nascondere il puntatore/tray → registra a schermo intero e chiudi le
  notifiche prima di iniziare.
