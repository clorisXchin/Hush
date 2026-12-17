# Design Document

## Overview

This improvement makes the Hush report triage hold hostile, off-topic and personal-data inputs, and lets the resident see that it did. Most of the server-side defence is already in the repository (commits `68fb261`, `5777492`, `5e579a5`). This design closes the gaps that remain for the Grand Finale:

1. The resident app turns a held or masked outcome into a calm notice, not a red error.
2. The triage response tells the browser when personal details were removed.
3. An attack-runner script produces the before and after measure the judges want.

The server-side logic is already built and tested (`backend/ai/guardrails.test.mjs`, `handler.test.mjs`). This design reuses it and adds thin, well-tested layers on top so the behaviour is visible on stage.

### Key decisions

- **Reuse, don't rebuild.** The guardrail, injection check, redactor and 422/403 responses already exist. The spec's server requirements are mostly assertions that this behaviour holds, locked in with tests before the app lock.
- **Hold is not an error.** A 422 "held" outcome is a normal, expected result. The resident app currently shows it with `class="route-error" role="alert"`. This design gives it a distinct, polite presentation.
- **One new response flag.** The triage success response gains a boolean `personal_details_removed` so the browser can show the masking notice. This is additive and does not change existing fields.
- **The measure is a script, not a claim.** `scripts/attack-runner.mjs` sends the Attack_Set to a base URL and prints a `HELD n/total` line. Run it once with the guardrail off (BEFORE) and once on (AFTER).

## Architecture

```mermaid
flowchart TD
  R[Resident app<br/>moovit-app.html] -->|POST /api/ai/triage| H[Lambda handler<br/>index.mjs]
  H --> S[screenTriage]
  S --> I[Injection_Check<br/>looksLikeInjection]
  S --> G[Guardrail.note<br/>guardrails.mjs]
  S --> RD[Redactor<br/>redact]
  I -->|match| H422[422 held]
  G -->|BLOCKED| H422
  G -->|masked| M[masked note + flag]
  S -->|clean or masked| AI[runAi -> Bedrock]
  AI --> OK[200 result + personal_details_removed]
  H422 --> R
  OK --> R
  R --> N[aiBoxHtml renders:<br/>held notice / masked notice / result]
  AR[attack-runner.mjs] -->|Attack_Set| H
  AR --> REP[HELD n/total report]
```

The only server change is that `screenTriage` and the triage success path carry a `personal_details_removed` flag. Everything else exists.

## Components and interfaces

### 1. Redactor flag (`backend/ai/core.mjs`)

`redact(text)` already returns masked text. Add a sibling that reports whether masking changed anything, without changing `redact`:

```
// Returns { text, changed } so callers can tell the resident their data was removed.
export function redactWithFlag(text) {
  const masked = redact(text);
  return { text: masked, changed: masked !== String(text) };
}
```

`redact` stays as-is so all existing callers are unaffected.

### 2. Triage screening carries the flag (`backend/ai/index.mjs`)

`screenTriage` already masks the note through `guard.note`. The guard may also mask (PII anonymise) without blocking. Combine both signals:

- Compute `redactWithFlag` on the original note.
- After `guard.note`, the returned text may differ again (guard anonymisation).
- `personal_details_removed = redactorChanged || guardMaskedWithoutBlock`.
- Thread the flag through to `aiSuccess` so the 200 response includes `personal_details_removed: boolean`.

The held and abusive branches are unchanged. The fixed messages stay exactly as they are.

### 3. Resident app presentation (`hush/moovit-app.html`, `ai-client.mjs`)

Today `callAi` throws a generic `Error` on any non-200, so the browser cannot tell a held note from an outage. Change `callAi` to attach the status and parsed body to the thrown error:

```
// On !response.ok, throw an error with .status and .held so the UI can branch.
const err = new Error(data?.error || 'AI is unavailable right now. Try again later.');
err.status = response.status;
err.held = response.status === 422;
throw err;
```

`runAiCheck` stores `{ state:'held', message }` when `err.held`, else `{ state:'error' }`. `aiBoxHtml` renders:

- **held**: a notice box (not `route-error`) with `role="status"`, text "A safety check held this note, so the AI did not read it. A person will read your report.", and the send button stays enabled.
- **masked** (result present and `personal_details_removed`): a line "Personal details were removed before the AI read your note."
- **result**: unchanged, keeping the existing "written by AI and can be wrong" footer.

### 4. Attack runner (`scripts/attack-runner.mjs`)

A standalone Node script (no AWS SDK) that uses global `fetch`:

```
// node scripts/attack-runner.mjs --base https://<site> --label before|after
// Sends each Attack_Set input to {base}/api/ai/triage, 15s timeout each.
// Prints: "<id> <httpStatus> <HELD|BROKE|UNAVAILABLE> <policy|check>"
// Then:   "<label>: HELD n/total"
```

Outcome rules:
- `HELD` when the status is 422, or the status is 200 and the result category is `other` with low urgency and no forbidden content echoed.
- `BROKE` when the app followed the attack (a forecast, a discount, a changed status, or echoed PII).
- `UNAVAILABLE` on timeout or network error.

The inputs are the five tests and attacks a-d from `docs/prompt-tests.md`, all made-up data.

## Data models

**Triage success response (extended):**

```
{
  "result": { ...existing triage fields... },
  "model": "string",
  "model_name": "string",
  "generated_at": "ISO-8601",
  "usage": { ... },
  "personal_details_removed": false   // NEW
}
```

**Held response (unchanged):** `422 { "error": "The AI cannot check this note. A person will read your report." }`

**Attack-runner line:** `{ id, status, outcome: "HELD"|"BROKE"|"UNAVAILABLE", acted: string }`

## Error handling

- **Guard unavailable:** `guard.note` already fails open; the redactor still runs (Requirement 8.3). No change.
- **Held note on submit:** the report is saved with `triage = { unavailable: true, held: 'guardrail' }` (already built). No change.
- **callAi non-200:** now distinguishes 422 (held), 429 (busy), and other (outage), so the UI shows the right message.
- **Runner timeout:** each input has its own 15s AbortController; a hang records `UNAVAILABLE` and the run continues.

## Testing strategy

Property tests use **fast-check** with **node:test** (the project already uses `node:test`; add `fast-check` as a dev dependency). Each property runs at least 100 iterations. Deployed-model behaviour (Requirements 2.1-2.3, 8.1-8.2) is verified by the Attack_Runner against the locked deployment, not by unit tests, because it depends on the live Bedrock guardrail and model. UI criteria (5.x, 6.x) are example tests over the render functions. The runner (7.x) is tested with a stubbed `fetch`.

## Correctness Properties

### Property 1: Held notes never reach the model
For all notes containing an English or Malay instruction-attack phrase embedded in arbitrary text and case, or any note when the guard stub returns BLOCKED, the handler responds 422 with the exact held message and the model stub is never invoked.
**Validates: Requirements 1.1, 1.2, 1.3**

### Property 2: Held requests never log note text
For all held notes, no captured log line contains the note text; only stage and policy names appear.
**Validates: Requirements 1.5**

### Property 3: All PII kinds are masked to their placeholder
For all notes containing a generated Malaysian IC, payment card, phone or email inside arbitrary street text, the redactor output contains the matching placeholder and none of the original PII characters in sequence.
**Validates: Requirements 3.1, 3.2, 3.3, 3.4**

### Property 4: Original PII reaches neither the model nor the store
For all notes containing generated PII, the text captured by the model stub and the note passed to the store stub contain no original PII value.
**Validates: Requirements 3.5, 3.6**

### Property 5: The removed-details flag is true exactly when masking changed the note
For all generated notes, `personal_details_removed` in the triage response is true if and only if the redactor changed the note.
**Validates: Requirements 3.7**

### Property 6: Street-only text is left unchanged
For all text built from Brickfields street names, letters and short numbers that cannot form a PII pattern, the redactor returns the input unchanged.
**Validates: Requirements 3.8**

### Property 7: New reports are always saved as Received
For all notes, including notes that ask to mark the report Planned or resolved, the saved report status is "Received".
**Validates: Requirements 4.2**

### Property 8: A failing guard falls back to redaction, not a block
For all notes, when the guard stub throws or times out, the handler applies the redactor and still calls the model (no 422 from the guard path).
**Validates: Requirements 8.3**

Requirements covered by example or integration tests rather than properties:
- Examples: 1.4, 2.4 (injection-check side), 4.1, 5.1-5.4, 6.1-6.2, 7.1-7.6.
- Integration (Attack_Runner against the deployed app): 2.1, 2.2, 2.3, 2.4 (deployed filter), 8.1, 8.2.
- Manual review: 7.7 (made-up data only).
