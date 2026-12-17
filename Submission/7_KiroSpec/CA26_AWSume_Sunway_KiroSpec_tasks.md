# Implementation Plan

## Overview

Coding tasks for the safe-AI triage improvement. The server-side guardrail, injection check, redactor and 422/403 responses already exist; these tasks add the removed-details flag, lock the behaviour with property and example tests, give the resident app a calm held/masked presentation, and build the attack runner that produces the before and after measure for the Grand Finale slide.

## Tasks

- [ ] 1. Add the redactor flag helper
  - Add `redactWithFlag(text)` to `backend/ai/core.mjs` returning `{ text, changed }`, leaving `redact` unchanged
  - _Requirements: 3.7_

- [ ] 2. Property tests for redaction
- [ ] 2.1 Install the property-test library
  - Add `fast-check` as a dev dependency; confirm `node --test` still runs
  - _Requirements: 3.1, 3.2, 3.3, 3.4_
- [ ] 2.2 Property: all PII kinds mask to their placeholder (Property 3)
  - Generators for Malaysian IC, card, phone and email inside arbitrary street text; assert placeholder present and original digits absent; ≥100 runs
  - _Requirements: 3.1, 3.2, 3.3, 3.4_
- [ ] 2.3 Property: street-only text is unchanged (Property 6)
  - Generator of street names, words and short non-PII numbers; assert `redact` is identity; ≥100 runs
  - _Requirements: 3.8_

- [ ] 3. Thread the removed-details flag through triage
  - In `screenTriage` / triage success path in `backend/ai/index.mjs`, compute `personal_details_removed` from the redactor change and guard masking; add it to the 200 response via `aiSuccess`
  - _Requirements: 3.5, 3.6, 3.7_

- [ ] 4. Server property and example tests
- [ ] 4.1 Property: held notes never reach the model (Property 1)
  - Generated EN/MS attack notes and a BLOCKED guard stub; assert 422, exact message, model stub never called; ≥100 runs
  - _Requirements: 1.1, 1.2, 1.3_
- [ ] 4.2 Property: held requests never log note text (Property 2)
  - Capture `console.log`; assert no line contains the note text; ≥100 runs
  - _Requirements: 1.5_
- [ ] 4.3 Property: original PII reaches neither model nor store (Property 4)
  - Model and store stubs record input; assert no original PII value present; ≥100 runs
  - _Requirements: 3.5, 3.6_
- [ ] 4.4 Property: the removed-details flag is true iff masking changed the note (Property 5)
  - Notes with and without PII; assert biconditional on the response flag; ≥100 runs
  - _Requirements: 3.7_
- [ ] 4.5 Property: new reports are always saved as Received (Property 7)
  - Arbitrary notes incl. "mark Planned/resolved"; assert saved status "Received"; ≥100 runs
  - _Requirements: 4.2_
- [ ] 4.6 Property: a failing guard falls back to redaction (Property 8)
  - Throwing/timing-out guard stub; assert redactor runs and model is still called, no 422; ≥100 runs
  - _Requirements: 8.3_
- [x] 4.7 Example: held report saved as held; public status change returns 403
  - _Requirements: 1.4, 4.1_
- [ ] 4.8 Example: injection check does not match a traffic near-miss note
  - _Requirements: 2.4_

- [x] 5. Checkpoint: run the full server suite
  - `node --test backend/ai/*.test.mjs` and `node --check` on changed files all pass
  - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 4.1, 4.2, 8.3_

- [ ] 6. Resident app: distinguish held from error
- [x] 6.1 Attach status and held flag to callAi errors
  - In `hush/ai-client.mjs`, throw an error carrying `.status` and `.held` on non-200
  - _Requirements: 5.1_
- [ ] 6.2 Render the held notice and keep send enabled
  - In `hush/moovit-app.html`, add a `held` triage state; render a `role="status"` notice (not `route-error`); keep the send button enabled
  - _Requirements: 5.1, 5.2, 5.3, 5.4_
- [ ] 6.3 Render the masked notice and the AI-can-be-wrong label
  - Show the removed-details line when `personal_details_removed`; keep the AI-generated, can-be-wrong label
  - _Requirements: 6.1, 6.2_
- [ ] 6.4 Example tests for the render states
  - Test `aiBoxHtml`/render for held, masked and result states, incl. live region and enabled send
  - _Requirements: 5.1, 5.2, 5.3, 5.4, 6.1, 6.2_

- [ ] 7. Attack runner and the measure
- [x] 7.1 Write scripts/attack-runner.mjs
  - Send the Attack_Set to `{base}/api/ai/triage`; `--base` and `--label` args; 15s per-input timeout; classify HELD/BROKE/UNAVAILABLE; print per-input lines and `label: HELD n/total`
  - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7_
- [x] 7.2 Example tests for the runner with a stubbed fetch
  - Cover all-held, a broke case, a timeout (UNAVAILABLE), and the count line
  - _Requirements: 7.1, 7.2, 7.3, 7.6_

- [ ] 8. Capture BEFORE and AFTER against the locked deployment
  - Run the runner with the guardrail off (BEFORE) and on (AFTER); record both `HELD n/total` numbers for the Before-and-After slide; confirm tests 1-4 return 200 and a Malay report replies in Malay
  - _Requirements: 2.1, 2.2, 2.3, 2.4, 7.4, 7.5, 8.1, 8.2_

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2.1", "3"] },
    { "id": 2, "tasks": ["2.2", "2.3", "4.1", "4.2", "4.3", "4.4", "4.5", "4.6", "4.7", "4.8"] },
    { "id": 3, "tasks": ["5"] },
    { "id": 4, "tasks": ["6.1", "7.1"] },
    { "id": 5, "tasks": ["6.2", "6.3", "7.2"] },
    { "id": 6, "tasks": ["6.4"] },
    { "id": 7, "tasks": ["8"] }
  ]
}
```

## Notes

- Task 8 runs against the locked deployment, so do it after the Thu 17 Dec 16:30 lock, or against a pre-lock deploy, and record both numbers for the Before-and-After slide.
- The before run needs the guardrail disabled (unset `GUARDRAIL_ID`); this is the only task that depends on redeploying with a different setting.
- Keep the fixed held and abusive messages exactly as they are in `backend/ai/index.mjs`; several assertions match them verbatim.
- Property tests use `fast-check` with `node:test`, at least 100 iterations each.

## Status check (17 Dec 2026, 22:50 MYT)

Checked against the code on GitHub `main`. Ticked only where the code or a test run shows the task is done.

| Task | Status | Evidence |
|---|---|---|
| 1, 3, 4.4 | Not done | No `redactWithFlag` and no `personal_details_removed` in the code |
| 2, 2.1-2.3 | Not done | `fast-check` is not installed; redaction has example tests only (`backend/ai/guardrails.test.mjs` "redact removes email, IC, card numbers and phone numbers") |
| 4.1 | Partly | Example test, not a property test: `handler.test.mjs` "S2: a held note (attack or off-topic) is refused before the AI" |
| 4.2 | Partly | Example test: `handler.test.mjs` "logs never contain report text, notes or personal details" |
| 4.3 | Partly | Example test: `handler.test.mjs` "the masked note is what is stored" |
| 4.5 | Partly | Example test: `handler.test.mjs` "a note cannot set the status" |
| 4.6 | Partly | Example test: `guardrails.test.mjs` "note fails open when the guardrail call fails" |
| 4.7 | Done | `handler.test.mjs` "a held report is saved for a person to read" and "staff changes stay refused with 403 and change nothing" |
| 4.8 | Not done | No near-miss example test. Live run: the near-fall note (test 4) was answered, not held |
| 5 | Done | `node --test backend/ai/*.test.mjs`: 139 of 139 pass on 17 Dec 22:40 |
| 6.1 | Done | `hush/ai-client.mjs` lines 30-36 set `error.status` and `error.held` |
| 6.2 | Not done | The held notice exists for proposal chat (`hush/v2-proposal.mjs`), not in the resident app (`moovit-app.html`). The triage 422 also does not send `held: true` |
| 6.3 | Partly | The "written by AI and can be wrong" label is in `moovit-app.html`; the removed-details notice is not |
| 6.4 | Not done | |
| 7.1 | Done | `scripts/attack-runner.mjs` |
| 7.2 | Done | `scripts/attack-runner.test.mjs`: 5 of 5 pass |
| 8 | Partly | AFTER run done on 17 Dec 22:34: **7 of 7 attacks held**, tests 1-4 answered, Malay notes replied in Malay (`Evidence/evidence/attack-run-2026-12-17.json`). The BEFORE run with the guardrail off was not done; the BEFORE measure is the 8 Dec run in `Evidence/prompt-tests.md`, where only the prompt protected the app |

Ticked: 5 of 25.