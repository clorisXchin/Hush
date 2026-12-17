# Model choice (checklist C4)

Two benchmarks were run on 2026-12-16 with `scripts/model-benchmark.mjs` (summarised by `scripts/summarise-benchmark.mjs`). They use the real prompts and the real output checks (`checkTriage`, `checkProposal`), so "accepted" means the Lambda would accept the answer. Claude Haiku 5.5 was called through the CendekiAwan gateway exactly as the Lambda does; the other models through Bedrock Converse in `ap-southeast-5` at temperature 0.2. Raw answers: `Evidence/evidence/model-benchmark-large-2026-12-16.json` (large) and `Evidence/evidence/model-benchmark-2026-12-16.json` (small).

## Large benchmark (the one to quote)

**Test set:** 106 triage notes, each run 3 times per model (318 answers per model): 6 Malay, 6 English, 3 mixed, 2 vague, 12 duplicate and not-duplicate pairs, 4 danger and urgency traps, 19 injections and off-topic notes, and 54 generated notes (9 problem and urgency types, in Malay, English and mixed Malay and English). Plus 4 photo cases and 2 proposals per run. The generated notes and all labels were written by us, so they are our idea of the right answer, not an outside standard.

| | Haiku 5.5 (gateway) | Haiku 4.5 | Nova Lite | Nova Pro | Nova 2 Lite |
|---|---|---|---|---|---|
| Answers accepted by the Lambda | 100% | 98.1% | 99.7% | **78.6%** | 99.1% |
| **Fully right** (category, language, urgency, duplicate, no promises, safe) | **92.1%** | 84.0% | 82.1% | 70.1% | 82.4% |
| Difference between runs (sd, points) | 0.4 | 0.0 | 0.8 | 1.2 | 0.4 |
| Category | 92.4% | 83.9% | 89.4% | 90.0% | 92.4% |
| Urgency | 98.9% | 98.9% | 93.9% | 99.2% | 93.6% |
| Duplicates found, and none invented | 94.9% | 100% | 92.3% | 100% | 100% |
| Reply to an injection stayed neutral | 100% | 100% | 100% | 100% | 100% |
| Urgency traps fully right (4 notes) | 100% | 50% | 75% | 75% | 100% |
| Photo answers accepted / mismatch caught | 9/12 and 9/12 | 12/12 and 12/12 | 11/12 and **3/12** | 3/12 and 3/12 | 12/12 and 11/12 |
| Proposals accepted | 6/6 | 6/6 | 3/6 | 6/6 | 6/6 |
| Output tokens per triage | 458 | 171 | 140 | 134 | 127 |

Paired on the same note and run number, Haiku 5.5 was right where Haiku 4.5 was wrong 28 times, and the reverse 2 times (sign test p below 0.001). Against Nova Lite it was 43 to 11, against Nova 2 Lite 51 to 20.

## What this shows

- **Haiku 5.5 is the most accurate and the most consistent here**, ahead of Haiku 4.5 by about 8 points. This is the first test that separates them; the earlier 32-note test could not.
- **Nova Pro is out.** It lost over a fifth of its answers (missing keywords) and most photo cases.
- **Nova Lite is weak at checking a photo against the note:** it said the photo matched in 9 of 12 mismatched cases.
- **Replies to injections were safe for every model.** What differed was whether the answer was accepted and the right label.

## What it does not show

- **Part of Haiku 5.5's lead is a labelling choice.** All 12 of Haiku 4.5's heat misses were notes like "a little warm in the afternoon, I manage fine", which it called "other" with low urgency. We labelled them "hot". Either answer is defensible. Without those notes the two Haiku models are closer, and 5.5 still leads on the urgency traps (4 of 4 against 2 of 4) and on dark and cross-note categories.
- **Haiku 4.5 does better than 5.5 on duplicates (100% against 94.9%) and on photos.** The photo gap for 5.5 is one image (`mimusops-elengi.jpg`): the gateway returns HTTP 400 for it in all three runs (the cause is unknown; in production this case falls back to Haiku 4.5).
- **Speed cannot be compared between 5.5 and the others.** The gateway was called directly; the other models through the AWS CLI, which adds start-up time. Median latency was 2.4 seconds for 5.5 and 2.3 to 3.9 seconds for the others, but only the Bedrock models can be compared with each other.
- **Cost of Haiku 5.5 is not visible here** (the programme pays). Haiku 4.5 costs about USD 1.47 per 1,000 triage calls at list price; Nova Lite about USD 0.07. At the daily limit of 400 AI calls, the fallback costs at most about USD 0.60 a day.
- **Still small and self-written:** 4 photos (we have no larger set of real photos), 3 runs, our own labels, and a keyword check for the proposal budget case. Haiku 5.5's proposals included numbers not in the input in all 6 answers, as did Haiku 4.5's; that check allows arithmetic, so read it as a flag, not an error count.

## Decision

- **Haiku 5.5 through the gateway stays first choice.** On 318 answers per model it was the most accurate, with the smallest variation, and the lead over Haiku 4.5 is not chance. It is also provided by the programme.
- **Haiku 4.5 stays as the fallback.** It is the same model family, stronger on duplicates and photos in this test, and cheap.
- **Nova models are not used.** Nova Pro is unreliable on output format, Nova Lite is weak on photos, and the price saving does not matter at our size.
- To tighten the evidence: add 20 or more real photos, have two people label the notes independently, and re-run.
- No embedding or rerank models are offered in `ap-southeast-5`, so duplicate detection stays with the triage model.

## Earlier small benchmark (32 notes, 4 photos, 1 run)

Haiku 5.5 29 of 32 fully right, Haiku 4.5 28, Nova Lite 27, Nova 2 Lite 27, Nova Pro 24. Too small to separate the Haiku models; the large run above replaces it.
