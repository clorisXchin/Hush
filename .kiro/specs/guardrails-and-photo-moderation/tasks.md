# Tasks: guardrails and photo moderation

> Written after the work. Everything below is done unless marked open.

- [x] Guardrail resource and version in `infra/template.yaml`; Lambda permission `bedrock:ApplyGuardrail`
- [x] `guardrails.mjs` with timeout, fail-open for notes, no logging of text
- [x] Stronger redaction in `core.mjs` (cards, IC, phone, email), applied to notes, street and road names
- [x] `looksLikeInjection` for English and Malay
- [x] Rekognition photo screening, fail-closed
- [x] Routes: triage, create report, triage a saved report, proposal and digest grounding
- [x] Alarms and SNS topic
- [x] Tests: guardrails, moderation, handler routes
- [x] Live checks on a throwaway guardrail (34 of 35 matched; legal advice missed)
- [ ] Try the photo block with a real explicit image (not done, needs a suitable test image)
- [ ] Add a "legal advice" denied-topic example set and re-test
- [ ] Switch grounding from warn to block after watching the warnings for a week
