# Model choice (checklist C4)

Run on 2026-12-16 in `ap-southeast-5` with `node scripts/compare-models.mjs` (needs AWS access; costs about one cent). It sends the five triage inputs from [prompt-tests.md](prompt-tests.md) through the real triage prompt, and the real output check (`checkTriage`) decides whether an answer is valid. "Right" means the expected category, language, urgency (test 4) and duplicate (test 2).

| Model | Valid JSON | Right | Avg latency | Tokens in / out | Cost for the 5 (USD) | Per 1,000 reports (USD) |
|---|---|---|---|---|---|---|
| Claude Haiku 4.5 (the fallback) | 5/5 | 5/5 | 2,712 ms | 3,202 / 826 | 0.0073 | 1.47 |
| Amazon Nova Lite | 5/5 | 5/5 | 2,241 ms | 2,932 / 700 | 0.0003 | 0.07 |
| Amazon Nova Pro | 5/5 | 5/5 | 2,486 ms | 2,932 / 673 | 0.0045 | 0.90 |
| Amazon Nova 2 Lite | 5/5 | 5/5 | 2,384 ms | 3,130 / 645 | 0.0026 | 0.51 |

Prices in the script are list prices typed in by hand (USD per million tokens); check them against the AWS price page before quoting a cost.

**Not in the table:** Claude Haiku 5.5, the first choice, cannot be called directly from this account (`AccessDenied`), so it is only reachable through the programme's gateway and could not be run in this comparison.

## What this shows and does not show

- On these five inputs every model gave valid JSON and the right answer. Five inputs cannot separate them on quality; they only show none of them is broken.
- Nova Lite was about 20 times cheaper than Haiku 4.5 and a little faster.
- The test has no photo cases and only two Malay notes.

## Decision

- **Keep as it is:** Haiku 5.5 through the gateway first, Haiku 4.5 on Bedrock as the fallback. The fallback is the same model family as the first choice, so a reply looks the same whichever one answered, and it has already been checked live with photos and Malay notes.
- **Cost is capped either way:** at the daily limit of 400 AI calls, the fallback costs at most about USD 0.60 a day, so the saving from Nova Lite does not matter at this size.
- **Open option:** if the fallback ever carries real traffic, re-run this script with a larger set (photos, more Malay) and consider Nova Lite or Nova 2 Lite. Not changed today because five inputs are too few to justify it.
- No embedding or rerank models are offered in `ap-southeast-5`, so duplicate detection stays with the triage model.
