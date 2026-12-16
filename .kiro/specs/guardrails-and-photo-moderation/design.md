# Design: guardrails and photo moderation

> Written after the feature was built; it describes the code as it is.

- **Notes:** `backend/ai/guardrails.mjs` calls Amazon Bedrock `ApplyGuardrail` (guardrail `hush-guardrail`, defined in `infra/template.yaml`). It is a separate call rather than attached to a model because the first-choice model runs behind the programme gateway. Policies: content filters (hate, insults, sexual, violence, misconduct), prompt attack, PII anonymised, a Malaysian IC regex, denied topics (politics, general chat, discounts and advice).
- **Malay attacks:** the prompt-attack filter missed a Malay instruction, so `looksLikeInjection` in `core.mjs` (English and Malay patterns) runs first and also works when the guardrail is off.
- **Photos:** Amazon Rekognition `DetectModerationLabels` in `backend/ai/moderation.mjs`. Guardrails cannot take images in `ap-southeast-5`. Fails closed.
- **Grounding:** proposals and digests are checked with the guardrail's contextual grounding policy against the street data.
- **Outcomes:** abusive note or blocked photo = 422 and nothing saved. Held note = saved with `triage = { unavailable: true, held: 'guardrail' }`, AI skipped.
- **Testing without AWS:** the SDK is loaded lazily and clients are injected, so `guardrails.test.mjs`, `moderation.test.mjs` and `handler.test.mjs` run with plain Node.
- **Operations:** metric filters and alarms for "guardrail unavailable" and refusal spikes, plus Lambda errors and API 5xx, all to one SNS topic.
- **Known gaps:** "can I sue the council" is not caught by the denied topics. The photo-refusal path is only unit-tested, not tried with a real explicit image.
