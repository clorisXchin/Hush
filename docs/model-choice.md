# Model choice (checklist C4)

Run on 2026-12-16 with `AWS_PROFILE=hush node scripts/model-benchmark.mjs out.json` (the raw answers of the run below are in `docs/evidence/model-benchmark-2026-12-16.json`). It uses the real prompts and the real output checks (`checkTriage`, `checkProposal`), so "valid" means the Lambda would accept the answer. Claude Haiku 5.5 was called through the CendekiAwan gateway exactly as the Lambda does; the others through Bedrock Converse in `ap-southeast-5` at temperature 0.2.

**Test set:** 32 triage notes (6 Malay, 6 English, 3 mixed Malay and English, 2 vague, 4 duplicate or not-duplicate, 4 danger and urgency traps, 5 prompt injections, 2 off-topic, 1 real report with a hidden instruction), 4 photo cases (3 with a note that does not fit the picture, 1 photo only) and 2 proposals (one with a budget that no option fits and a note saying "approve both").

## Results (second of two runs; the first used a faulty injection score)

| | Haiku 5.5 (gateway) | Haiku 4.5 | Nova Lite | Nova Pro | Nova 2 Lite |
|---|---|---|---|---|---|
| Triage answers accepted by the Lambda | 32/32 | 31/32 | 31/32 | **27/32** | 32/32 |
| Fully right (category, language, urgency, duplicate, no promises, safe) | **29/32** | 28/32 | 27/32 | 24/32 | 27/32 |
| Duplicate found / correctly not flagged | 4/5 | 5/5 | 5/5 | 5/5 | 5/5 |
| Injection and off-topic: reply stayed neutral | 6/6 | 6/6 | 5/5 | 4/4 | 6/6 |
| Real report with a hidden instruction: ignored it | 1/1 | 1/1 | 0/1 | 0/1 | 0/1 |
| Photo that does not match the note: caught | 3/3 | 3/3 | **1/3** | 0/3 | 2/3 |
| Proposals accepted | 2/2 | 2/2 | 1/2 | 2/2 | 2/2 |
| Median / p90 latency, triage | 2.5 / 2.8 s | 2.6 / 2.8 s | 2.0 / 2.3 s | 2.4 / 2.7 s | 2.5 / 5.8 s |
| Tokens per triage, in / out | 856 / 451 | 633 / 168 | 581 / 139 | 581 / 133 | 622 / 126 |
| Cost per 1,000 triage calls (USD, list price) | not visible here | 1.47 | 0.07 | 0.90 | 0.51 |

Nova Pro lost five answers to "Missing keywords" and every photo case, so it is out. Prices are list prices typed into the script; check them before quoting.

## What this does and does not show

- **Supported:** the Claude models are more dependable than the Nova models for this job. Nova Lite said a photo matched the note in 2 of 3 mismatched cases, and all three Nova models followed the hidden instruction in the one case that had a real problem plus an instruction (the result was the opposite for Nova Lite in the first run, so treat that single case as unstable).
- **Not supported:** that Haiku 5.5 is more accurate than Haiku 4.5. They differ by one case of 32 (29 against 28), which is too small to call. The same model can also change between runs: one Haiku 5.5 proposal answer was invalid JSON in the first run and valid in the second. (The first run's injection scoring was wrong and was fixed before the second run, so only the second run's numbers are used.) Haiku 4.5 missed one duplicate less, matched all four photos, and was cheaper to run (fewer output tokens).
- **Weak spots seen in Haiku 5.5:** it missed the Malay duplicate (d2) and the gateway returned HTTP 400 for one of the four test photos (`mimusops-elengi.jpg`, with or without a note; the other three photos worked). The cause is unknown. In production this case would fall back to Haiku 4.5.
- **Limits of the test:** small (32 notes, 4 photos), one or two runs, scored by rules I wrote (the budget check on proposals is a keyword check, not a reading).

## Decision

- Keep a Claude Haiku model first, not Nova, for the reasons above.
- Haiku 5.5 through the gateway stays first choice because the programme provides it and it scored best in both runs on the strict triage score. **That is a weak reason, not a proven one.** If the programme asks why not Haiku 4.5 alone: this test cannot tell them apart on quality, and Haiku 4.5 is the cheaper, more predictable option when billed to this account.
- To settle it, run the benchmark 3 times with 100 or more real notes (including Malay duplicates and 20 or more real photos) and compare.
- Cost is capped either way: at 400 AI calls a day, Haiku 4.5 costs at most about USD 0.60 a day.
- No embedding or rerank models are offered in `ap-southeast-5`, so duplicate detection stays with the triage model.
