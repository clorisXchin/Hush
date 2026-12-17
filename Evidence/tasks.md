# Tasks: Make held AI checks clear to residents

- [ ] 1. Mark held triage responses
  - In `backend/ai/index.mjs`, add `held: true` to the existing HTTP 422 response when the note safety check holds the input.
  - Keep ordinary validation errors and service failures distinguishable; do not change policy behavior or the fixed message.
  - Requirements: 1.1, 2.1, 2.2

- [ ] 2. Carry the held outcome into resident UI state
  - In `hush/moovit-app.html`, branch on `err.held` in `runAiCheck()`.
  - Keep status, network, quota and generic errors on the existing error path.
  - Requirements: 1.1, 1.2

- [ ] 3. Render a clear, accessible safety notice
  - Add a held state in `aiBoxHtml()` with calm text: the safety check held the note, AI did not read it, a person will read the report.
  - Use a polite status role; do not use the generic outage/error presentation.
  - Preserve normal result text and AI accuracy notice.
  - Requirements: 1.1, 1.3

- [ ] 4. Keep the report path available
  - Confirm held state leaves report submit available when ordinary validation passes.
  - Confirm loading and invalid-form states still disable actions as before.
  - Requirements: 1.4, 2.3

- [ ] 5. Add focused regression coverage
  - Cover held 422 separately from timeout, network, 429 and generic errors.
  - Cover accessible held copy and available submit action.
  - Cover unchanged normal result and AI accuracy notice.
  - Requirements: 1.1–1.4, 2.3

- [ ] 6. Review safe handling and prompt evidence
  - Trace the held response to verify it returns before model invocation and logs contain no note text.
  - Verify masking behavior against made-up personal-data examples using existing tests or reviewed evidence.
  - Fill blank AFTER fields in `Evidence/prompt-tests.md` only with actual observed model results; retain unknown cases as unknown.
  - Requirements: 2.1, 2.2, 2.4, 3.1–3.4

- [ ] 7. Capture finale evidence from the locked build
  - Record one ordinary report flow and one held input with date/time, URL and locked commit/version.
  - Keep input synthetic; capture an unchanged Round 1 screenshot and the after state.
  - Prepare one defensible before/after measure or concrete example for the three-line card.
  - Requirements: 3.1–3.4

- [ ] 8. Rehearse the six-minute presentation
  - Show the main user task and this single safety improvement live.
  - Explain model, AWS service choices, the demonstrated guardrail behavior and one added protection.
  - Time the full slides-plus-demo slot to finish before 6:00.
  - Requirements: 3.4
