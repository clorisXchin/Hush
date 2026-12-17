# Day 2 readiness checklist: where each item stands

"Live" means checked against the deployed site. Items marked **after deploy** are built and tested in the repository but need the next deploy (and your `ALERT_EMAIL`) before they can be shown.

## Safe
| ID | Status | Evidence |
|---|---|---|
| S1 HTTPS only | Live | HTTP returns 301 to HTTPS. HSTS and the other headers are in `infra/template.yaml` (`SecurityHeaders`): **after deploy** |
| S2 Guardrail on input | Live | Guardrail `hush-guardrail` is applied by `backend/ai/guardrails.mjs` through `ApplyGuardrail` (the AI call itself goes through the programme gateway, so Guardrails is called as its own step rather than attached to a model). Tricky inputs: [prompt-tests.md](prompt-tests.md) attacks a-d; route tests in `backend/ai/handler.test.mjs` |
| S3 Input checks | Live | Empty note: 400 "note is too short". 900 characters: 400 "note is too long". The form stops at 800 and shows a counter. Tests in `handler.test.mjs` |
| S4 No secrets in code | Live | History search found only `process.env` reads. `hush/v2-local-config.json`, `.env*` are now in `.gitignore` |
| S5 Minimal permissions | Live | Lambda role is the inline policy in `template.yaml`. The only `Resource: '*'` is Rekognition `DetectModerationLabels`, which has no resource-level permissions |
| S6 AI is labelled | **After deploy** | Planner already labels AI text. The resident AI check now says it is AI-written and can be wrong |
| S7 Deploy access expires | **After deploy** | `DeployRoleExpiry` in `infra/bootstrap.yaml` (needs your end date) |

## Stable
| ID | Status | Evidence |
|---|---|---|
| T1 Clear message when the AI fails | Live | 502/503 messages in `index.mjs`; route tests for both models failing, quota, and the daily limit |
| T2 Throttling | Live | API stage 5 requests per second, burst 10, lower per AI route |
| T3 Rollback | **After deploy** | Lambda alias `live`, `workflow_dispatch` `ref`, README "Roll back". Tag `stable-<date>` after the evidence run |
| T4 Three typical uses | **After deploy** | `Evidence/evidence/` (a model benchmark is already there) |

## Cost-controlled
| ID | Status | Evidence |
|---|---|---|
| C1 Budget alert | **Done** | Budget `hush-monthly` created by hand in the Billing console (CloudFormation cannot create budgets in ap-southeast-5): USD 20 per month, email alerts at 50% and 75% of actual spend |
| C2 Token caps | Live | triage 1,500, digest 1,500, proposal 2,000; plus a daily cap of 400 AI calls (**after deploy**) |
| C3 No hourly billing while idle | Live | No EC2, NAT, RDS or WAF. A WAF web ACL bills by the hour, so it was left out on purpose |
| C4 Model chosen by a test | Done | [model-choice.md](model-choice.md) |
| C5 Logs 7 days, no personal data | **After deploy** (retention) | Logs hold task, model, timing and policy names. A route test checks no report text is logged |

## Documented
| ID | Status | Evidence |
|---|---|---|
| O1 Alarm emails someone | **After deploy** | Topic had no subscribers until `ALERT_EMAIL` is set and confirmed. Alarms: Lambda errors, API 5xx, guardrail unavailable, guardrail spike |
| O2 README | Done | Architecture picture, redeploy, rollback, limits |
| O3 Prompts and spec | Done | Prompts in `backend/ai/prompts.mjs`; spec in `.kiro/specs/guardrails-and-photo-moderation/` (written after the work, and says so) |
