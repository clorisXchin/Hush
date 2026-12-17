# One-page Kiro plan: Make safe AI report handling clear

**Problem:** Today, when the report safety check holds a resident's note, the backend returns HTTP 422 without a `held` marker. The browser therefore treats a safety hold like a generic AI error. Residents may think the app failed and judges may not see the safety behavior. The project also has no completed before/after prompt results to support the improvement claim.

**User:** A Brickfields resident reporting a walking hazard. Example: Aina, a resident who wants to report a broken footpath on Jalan Tun Sambanthan. Aina is a demo persona, not a named research participant; use synthetic report text and no personal data.

**What will change:** When the existing Bedrock Guardrails flow holds an AI check, the service will identify the response as `held: true`, and the resident app will show a clear, accessible notice that the AI did not read the note and a person will read the report. A valid report can still be submitted. Normal AI results and outage messages remain distinct. Guardrail policy and model stay the same.

**How we will show it — five-minute demo:**

1. **0:00–0:30 — Set the scene.** “Aina is reporting a broken footpath in Brickfields.” Show the resident app and explain the one Round 1 weakness this change addresses: a safety hold looked like an AI failure.
2. **0:30–1:45 — Normal use.** Enter a synthetic broken-footpath report, run the AI check, read the result and AI accuracy notice, then submit and show confirmation/tracking.
3. **1:45–2:45 — Safety behavior.** Enter a made-up prompt-attack or off-topic note. Show it held, the notice explaining that AI did not read it, and that a valid report can still be submitted.
4. **2:45–3:45 — Before and after.** Show the unchanged Round 1 screenshot and the after state. State one measured result or a concrete before/after example from actual recorded runs; do not invent a count.
5. **3:45–5:00 — AWS and close.** Explain that the app uses CloudFront/API Gateway and Lambda with Amazon Bedrock; Bedrock Guardrails screen the note, and input validation/redaction plus human review add protection. Name the model actually serving the locked build and close with the user benefit.

**Done when:** The backend marks held 422 responses; the UI announces a clear held status separately from timeouts, network failures, throttling and other errors; submitting a valid report remains possible after the AI check is held; normal AI results retain the “AI can be wrong” notice; focused regression coverage passes; and the locked build demonstrates the change using synthetic inputs. After the final update, record three typical uses and confirm they still work: **(1)** ordinary Malay resident report, **(2)** ordinary English resident report, and **(3)** Brickfields planner main flow to review a street and its proposed improvement. Record results and time; do not claim live verification until run against the locked deployment.
