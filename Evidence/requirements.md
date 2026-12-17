# Requirements: Make held AI checks clear to residents

## Goal

Make one safety improvement easy for a resident and a judge to recognize: when the report check holds a message, explain that the safety check acted and keep the report submission path available. Reuse the existing Bedrock Guardrails and server response. Do not change guardrail policies, the allowed report workflow, or the model.

## User story

As a resident reporting a street problem, I want to know when a safety check kept my note away from the AI, so I can understand what happened and still send my report for a person to read.

## Requirements

### 1. Distinguish a held result from an outage

1. WHEN the report safety check holds a note, THE Hush_AI_Service SHALL return HTTP 422 with `held: true` and THE Resident_App SHALL show a safety notice that says the AI did not read the note and a person will read the report.
2. WHEN the triage endpoint returns a timeout, network failure, 429 response or other non-held error, THE Resident_App SHALL continue to show the applicable service or retry message and SHALL NOT label it as a guardrail hold.
3. WHEN a safety notice is displayed, THE Resident_App SHALL render it as a status message announced politely to assistive technology, not as a generic error alert.
4. WHILE a safety notice is displayed, THE Resident_App SHALL keep the report submit action available whenever the ordinary report validation rules pass.

### 2. Preserve safe handling

1. WHEN a request is held by the server safety check, THE Hush_AI_Service SHALL NOT send that note to a model.
2. WHEN a request is held, THE Hush_AI_Service SHALL NOT include the unmasked note in application logs.
3. WHEN a normal valid note is submitted, THE Resident_App SHALL continue to allow the resident to submit the report if the AI check is unavailable or held, subject to existing report validation.
4. WHEN a user enters personal data into a made-up demo note, THE Hush_AI_Service SHALL apply the existing redaction behavior before model processing or persistence.

### 3. Demonstrate and record the improvement

1. THE Demo_Evidence SHALL include one normal report-check result and one made-up held-input result from the same deployed build.
2. THE Demo_Evidence SHALL record the date/time, app URL, deployed commit or version, input category and observed result, without recording real personal data.
3. THE Before_After_Slide SHALL use an unchanged Round 1 screenshot and one truthful before/after measure or example for this single improvement.
4. THE Presenter SHALL state the user risk, the guardrail behavior, the model/service choice and one additional user protection.

## Out of scope

- Changing the guardrail definition, model, AWS architecture, or report decision process.
- Claiming that every prompt attack is blocked; describe only the cases actually tested.
- Disabling a guardrail to produce a before measurement.
- Using real personal data in a demo or evidence capture.
