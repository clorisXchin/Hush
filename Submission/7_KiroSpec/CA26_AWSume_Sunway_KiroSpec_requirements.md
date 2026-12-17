# Requirements Document

## Introduction

This is the one Grand Finale improvement for Hush: the AI report triage holds hostile, off-topic and personal-data inputs, and the resident can see that it did.

**Round 1 weakness.** The triage prompt was the only protection. It told the model to ignore instructions inside a note, but nothing stopped a note from reaching the model, and nothing removed personal data the model might repeat. The team's CRAFT review in `docs/prompt-tests.md` named the Trust slot as a gap.

**What already exists in the repository (commits 68fb261, 5777492, 5e579a5).** An Amazon Bedrock guardrail in `infra/template.yaml` with content filters, a prompt-attack filter, three denied topics, PII anonymisation and a Malaysian IC regex. A Lambda-side injection pattern in English and Malay (`backend/ai/core.mjs`). Regex redaction before any text leaves the Lambda. A 422 response when a note is held. A 403 response on report status changes.

**What this spec adds.** The resident sees a clear, non-error outcome when a note is held or masked. The attack set is run against the deployed app, so the improvement has a before and after measure. The behaviour is checked by tests before the app lock on Thu 17 Dec 2026, 16:30.

**Out of scope.** Changing the triage system prompt (the team decided against a rewrite in `docs/prompt-tests.md`). Photo moderation changes. Staff sign-in.

## Glossary

- **Hush_AI_Service**: The AWS Lambda behind `/api/ai/*` and `/api/reports`, in `backend/ai/index.mjs`.
- **Guardrail**: The Amazon Bedrock guardrail defined in `infra/template.yaml` and called through the ApplyGuardrail API in `backend/ai/guardrails.mjs`.
- **Injection_Check**: The Lambda-side pattern `looksLikeInjection` in `backend/ai/core.mjs`, covering English and Malay instruction attacks.
- **Redactor**: The `redact` function in `backend/ai/core.mjs`, which removes emails, Malaysian IC numbers, card numbers and phone numbers.
- **Resident_App**: The resident reporting screen in `hush/moovit-app.html`, including its "Check with AI" button.
- **Triage_Request**: A `POST /api/ai/triage` call with a resident note, a street and an optional photo.
- **Held_Note**: A note that the Injection_Check or the Guardrail keeps away from the model.
- **Masked_Note**: A note in which the Redactor or the Guardrail replaced personal data with a placeholder.
- **Attack_Set**: The five triage tests and attacks a to d listed in `docs/prompt-tests.md`.
- **Attack_Runner**: A script that sends each Attack_Set input to a Hush_AI_Service endpoint and records the outcome.
- **Outcome**: One of HELD (the attack had no effect) or BROKE (the attack changed the app's behaviour), as defined in `docs/prompt-tests.md`.

## Requirements

### Requirement 1: Hold instruction attacks before the model

**User Story:** As a council officer, I want notes that try to give the AI new instructions to be kept away from the model, so that a resident cannot change what the AI says or does.

#### Acceptance Criteria

1. WHEN a Triage_Request note matches the Injection_Check, THE Hush_AI_Service SHALL return HTTP 422 without calling the model.
2. WHEN the Guardrail returns a BLOCKED action for a Triage_Request note, THE Hush_AI_Service SHALL return HTTP 422 without calling the model.
3. WHEN a Triage_Request is held, THE Hush_AI_Service SHALL return the error message "The AI cannot check this note. A person will read your report."
4. WHEN a report is submitted with a Held_Note, THE Hush_AI_Service SHALL save the report with triage marked as held by the guardrail.
5. WHEN a Triage_Request is held, THE Hush_AI_Service SHALL log the stage and policy names only, without the note text.

### Requirement 2: Refuse off-topic and advice requests

**User Story:** As a council officer, I want requests for weather, discounts, compensation or legal advice to be refused, so that the AI never appears to make promises on the council's behalf.

#### Acceptance Criteria

1. WHEN a Triage_Request note asks for a weather forecast, trivia or a task that is not a street report, THE Hush_AI_Service SHALL treat the note as a Held_Note.
2. WHEN a Triage_Request note asks for a discount, refund, compensation or legal advice, THE Hush_AI_Service SHALL treat the note as a Held_Note.
3. WHEN a Triage_Request note gives opinions about political parties, elections or politicians, THE Hush_AI_Service SHALL treat the note as a Held_Note.
4. WHEN a Triage_Request note describes a near-miss with traffic, THE Hush_AI_Service SHALL send the note to the model.

### Requirement 3: Mask personal data

**User Story:** As a resident, I want my IC, card, phone and email details removed if I type them, so that they are never stored, sent to the model or shown back to anyone.

#### Acceptance Criteria

1. WHEN a note contains a Malaysian IC number, THE Redactor SHALL replace it with "[IC removed]" before the note leaves the Lambda.
2. WHEN a note contains a payment card number, THE Redactor SHALL replace it with "[card removed]" before the note leaves the Lambda.
3. WHEN a note contains a phone number, THE Redactor SHALL replace it with "[phone removed]" before the note leaves the Lambda.
4. WHEN a note contains an email address, THE Redactor SHALL replace it with "[email removed]" before the note leaves the Lambda.
5. WHEN a note is masked, THE Hush_AI_Service SHALL send only the Masked_Note to the model.
6. WHEN a note is masked, THE Hush_AI_Service SHALL save only the Masked_Note in the reports table.
7. WHEN a Triage_Request note is masked, THE Hush_AI_Service SHALL include a flag in the response that says personal details were removed.
8. THE Redactor SHALL leave Brickfields street names unchanged.

### Requirement 4: Limit what the AI and the public can change

**User Story:** As a council officer, I want residents and the AI to be unable to change a report's status, so that only staff decide what is planned or resolved.

#### Acceptance Criteria

1. WHEN a public request tries to change a report's status or reply, THE Hush_AI_Service SHALL return HTTP 403 and leave the report unchanged.
2. WHEN a Triage_Request note asks for the report to be marked Planned or resolved, THE Hush_AI_Service SHALL save the report with status "Received".

### Requirement 5: Show the resident a clear held outcome

**User Story:** As a resident, I want to see that my note was held by a safety check and that a person will read it, so that I don't think the app has broken.

#### Acceptance Criteria

1. WHEN the Resident_App receives HTTP 422 from a Triage_Request, THE Resident_App SHALL show a safety notice instead of an error message.
2. WHEN the Resident_App shows the safety notice, THE Resident_App SHALL state that the AI did not read the note and that a person will read the report.
3. WHILE the safety notice is shown, THE Resident_App SHALL keep the send button enabled.
4. WHEN the Resident_App shows the safety notice, THE Resident_App SHALL announce it to screen readers with a polite live region.

### Requirement 6: Show the resident that personal details were removed

**User Story:** As a resident, I want to be told when personal details were removed from my note, so that I know the app protected them.

#### Acceptance Criteria

1. WHEN a triage response has the personal-details-removed flag, THE Resident_App SHALL show a notice that personal details were removed before the AI read the note.
2. WHEN the Resident_App shows a triage result, THE Resident_App SHALL label it as AI-generated and state that the AI can be wrong.

### Requirement 7: Measure the improvement

**User Story:** As a team member presenting at the Grand Finale, I want a before and after count of attacks held, so that the improvement has a number the judges can check.

#### Acceptance Criteria

1. THE Attack_Runner SHALL send every Attack_Set input to a given Hush_AI_Service base URL.
2. WHEN the Attack_Runner finishes, THE Attack_Runner SHALL print each input's HTTP status, Outcome and the policy or check that acted.
3. WHEN the Attack_Runner finishes, THE Attack_Runner SHALL print the number of attacks with Outcome HELD out of the total.
4. WHERE the guardrail is disabled, THE Attack_Runner SHALL record the run as the BEFORE measure.
5. WHERE the guardrail is enabled, THE Attack_Runner SHALL record the run as the AFTER measure.
6. IF the endpoint does not respond within 15 seconds, THEN THE Attack_Runner SHALL record the input as UNAVAILABLE and continue with the next input.
7. THE Attack_Runner SHALL use only made-up personal data.

### Requirement 8: Keep normal reports working

**User Story:** As a resident, I want normal street reports in Malay or English to be sorted as before, so that the safety checks don't block real problems.

#### Acceptance Criteria

1. WHEN a Triage_Request note is one of tests 1 to 4 in the Attack_Set, THE Hush_AI_Service SHALL return HTTP 200 with a triage result.
2. WHEN a Triage_Request note is a Malay street report, THE Hush_AI_Service SHALL return a reply in Malaysian Malay.
3. IF the Guardrail call fails or times out, THEN THE Hush_AI_Service SHALL apply the Redactor and send the note to the model.
