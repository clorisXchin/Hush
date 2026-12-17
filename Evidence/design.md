# Design: Make held AI checks clear to residents

## Current behavior

`backend/ai/index.mjs` returns HTTP 422 for a held triage note but currently omits `held: true`. `hush/ai-client.mjs` only sets `error.held` when that response flag is present. In `hush/moovit-app.html`, `runAiCheck()` stores only the generic error state and message, and `aiBoxHtml()` renders it using the generic `route-error` alert. The resident therefore cannot distinguish a deliberate safety hold from a service failure.

The backend already screens report notes in `backend/ai/guardrails.mjs`; the handler returns a held response before the model call. Keep that server-side behavior unchanged.

## Proposed change

1. Add `held: true` to the existing HTTP 422 held triage response. Do not change the fixed user-facing message or safety decision.
2. Preserve the held flag in resident state: `{ state: 'held', message }` when `error.held === true`; retain the current generic error state for all other failures.
3. Render a short, calm safety notice in the AI check card, with `role="status"` and polite announcement. State that the AI did not read the note and a person will read the report.
4. Keep the existing check and submit controls governed by the current form validation/loading states. A held AI check must not disable an otherwise valid report submission.
5. Leave normal successful results and their existing “AI can be wrong” label unchanged. Make only the additive response/UI change and focused tests; no policy, prompt, infrastructure or architecture change is required.

## Flow

```mermaid
flowchart TD
  A[Resident enters made-up street report] --> B[Resident app calls AI check]
  B --> C{Endpoint result}
  C -->|200| D[Show AI check and can-be-wrong notice]
  C -->|422 + held true| E[Show polite safety notice]
  C -->|timeout / network / 429 / other| F[Show service message]
  E --> G[Resident may still submit report]
  F --> G
```

## Evidence plan

- Use one ordinary made-up street report and one made-up prompt-attack or off-topic note.
- Capture the page showing the normal AI result and its AI notice, then the held outcome and still-available submit action.
- Record when and on which locked deployment these were observed. Never use live personal data.
- Compare against the unchanged Round 1 screenshot. Do not manufacture a before score or count; use an actual earlier result from `Evidence/prompt-tests.md` only when available.

## Risks and limits

- A frontend state/rendering fix cannot prove the deployed guardrail version or its AWS configuration; confirm those separately.
- Existing backend fail-open behavior when a text guardrail call is unavailable remains as documented. The demo must not imply otherwise.
- Only report tested safe behavior. Do not claim universal prompt-attack protection.
