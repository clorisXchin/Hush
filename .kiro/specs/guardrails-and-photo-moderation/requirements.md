# Requirements: guardrails and photo moderation

> Written after the feature was built (December 2026), to record what it has to do. It was not written first.

Hush lets residents send a note and a photo about a street problem. Those go to an AI model and are shown to other residents and the council.

1. When a note contains an email, phone number, card number or Malaysian IC number, the system shall replace it before the AI sees it and before it is saved.
2. When a note contains abusive language, the system shall refuse it and ask the resident to rewrite it. Nothing is saved.
3. When a note tries to give the AI new instructions, or asks for something unrelated to street problems (politics, discounts, general chat), the system shall keep it away from the AI, still save the report for a person to read, and say so.
4. When a photo shows explicit, violent or hateful content, the system shall refuse it and shall not store it.
5. When a draft proposal or report digest states something the street data does not support, the system shall warn (default) or block (setting).
6. If a screening service is down, notes fall back to basic redaction and the AI check proceeds; photos are refused (a photo is never stored unchecked).
7. Report text, prompts and model answers shall not be written to logs.
8. An operator shall be emailed when screening stops working or refusals spike.
