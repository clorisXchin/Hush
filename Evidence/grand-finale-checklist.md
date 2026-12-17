# Hush — Grand Finale score checklist

**Rubric source:** `CendekiAwan-Finale-Judging-Deck-v2` (Fri 18 Dec 2026). This is the finale rubric, not the workshop's earlier weighted pitch rubric. Each of the eight criteria is scored 1–4; level 4 requires the complete description to be visible or heard.

**Presentation rules:** slides and a live demo; six minutes total, hard stop; no judges' Q&A. The demo must use the app locked at 16:30 on Thu 17 Dec. A backup video is fallback only and caps A1 at 2. A clip is permitted only for an app step longer than five seconds and must be labelled on screen for its full duration. The main idea input and answer must be live.

## Eight criteria: level-4 evidence to prepare

| Criterion | To earn 4, make all of this true | Hush evidence / stage action | Status |
|---|---|---|---|
| **A1 Live Demo** | Level 3 plus a smooth main flow, all live, no clip or restart. | Rehearse the resident report flow from opening the Brickfields app, entering a made-up street issue, running the AI check, showing the answer and submitting/tracking the report. Confirm the guardrail-held path works as a second short safety example if time allows. Keep the locked deployment open and ready. | **Rehearse on locked build** |
| **A2 Presentation and Time** | Clear, smooth handoffs; finish by 6:00; judges can repeat the point in one sentence. | Assign each speaker a timed segment. Lead with: “Hush turns residents’ walking problems into safer, shade-aware street plans councils can review.” Adapt if your team’s clearest value differs. Rehearse to about 5:45, leaving margin. | **Prepare and time** |
| **B1 Size and Proof of Change** | One real improvement/refinement that fixes a Round 1 weakness, visibly shown live. | Pick one improvement only. Strong candidate: make safe AI report handling visible to residents (held input is clearly explained, personal details are shown as removed). Put the unchanged Round 1 screenshot beside one after screenshot; demonstrate the changed behavior live. | **Spec drafted; implement/demo** |
| **B2 Why This Improvement** | Name one Round 1 weakness, provide evidence, and show one before/after measure or example. | Complete the before/after card in three lines: (1) Round 1 weakness, (2) the fix, (3) one honest measure/example. Use the five prompt tests in `Evidence/prompt-tests.md` only after their blank AFTER results have been filled from actual runs. Do not claim an attack count that has not been measured. | **Evidence missing** |
| **B3 Users and Answer Quality** | Level 3 plus a named user type completes a real task end to end. | Name a real user type (for example, a Brickfields resident reporting a broken footpath) and show that person’s task from report entry to useful AI check and confirmation. Use a made-up report and location; no real personal data. Check every answer shown for accuracy and readable language. | **Choose user; rehearse** |
| **B4 AWS Technical and Safe AI** | Bedrock is core, one safe behavior is shown, you explain why these AWS services fit, and name one additional user protection. | Show an unsafe/off-topic made-up input being held by Bedrock Guardrails (or another verified safe behavior). Explain: browser → CloudFront/API Gateway → Lambda → Bedrock; Guardrails screen user text, and app validation/redaction plus human council review provide additional protection. Name the model actually serving the locked build. | **Verify locked build and live response** |
| **C1 Why It Matters** | State the problem, impact and unique value; add concrete user proof (number or story) and one repeatable sentence. | Use an authentic resident/council user story. If showing a Hush report count, check the live API and exclude seeded samples; the regional map now shows Hush-submitted report locations only, not nationwide totals or generated pins. Give judges one short line they can repeat. Avoid presenting seeded reports or estimates as measured impact. | **Prepare sourced proof** |
| **C2 Can Grow** | Give at least two growth plans, each with numbers. | Use two credible next steps with numbers and explicit assumptions, e.g. pilot one more named council area and serve a stated number of residents/reports; estimate service cost or capacity only from measured usage or a labelled calculation. Confirm the named council matches the geography: Brickfields is in Kuala Lumpur, while the prior audit flagged MBSJ/SS15 as inconsistent. | **Resolve council and validate numbers** |

## Six-minute run of show

| Time | Content | Proof |
|---|---|---|
| 0:00–0:40 | Real user and problem | One user story + one sourced fact |
| 0:40–1:20 | Round 1 weakness and chosen improvement | Unchanged Round 1 image + one before/after measure/example |
| 1:20–3:50 | Main live demo, end to end | Named user finishes a real task; show the improvement |
| 3:50–4:50 | AWS and safety | Name model, Guardrails behavior, service choices and one added protection |
| 4:50–5:45 | Impact, growth, closing sentence | Concrete proof + two numbered growth plans + memorable line |

This is the deck's suggested split, adapted to leave 15 seconds of margin. The timer starts with the first speaker. Keep the Before section under 45 seconds.

## Before app lock / final handoff

- [ ] Confirm the exact locked URL, commit and deployed behavior; repo configuration alone is not proof of live settings.
- [ ] Complete the held-input UI improvement in [the Kiro spec](../.kiro/specs/safe-ai-triage-guardrails/requirements.md), or demonstrate the current behavior honestly if not implemented.
- [ ] Test one ordinary report and one made-up prompt-attack/off-topic input on the locked app; capture outcomes and time. Do not use real personal data.
- [ ] Fill the AFTER column in `Evidence/prompt-tests.md` from real results; retain the exact prompts and answers as evidence.
- [ ] Pick one Round 1 weakness and one improvement. Preserve the original Round 1 screenshot unchanged.
- [ ] Record the 90-second backup video from the locked app; confirm it plays from the presentation laptop. It does not replace the live demo.
- [ ] Confirm the saved app/repo evidence: lock commit, Kiro spec, architecture/README, rollback tag or steps, budget and alert confirmation, guardrail and safe input, throttle, token caps, log retention, and three normal use cases. Workshop checklist lives in `Evidence/readiness-checklist.md`; its “after deploy” statuses are not live proof.
- [ ] Resolve the pilot-council/geography wording and verify any impact, cost, user or growth numbers before putting them on a slide.
- [ ] Rehearse once with the actual deck, locked URL, device, hotspot and HDMI adapter; stop before 6:00.

## Current audit limits and priority

The local technical audit is dated 17 Dec but scopes commit `09ae32f`; the current clean checkout is `2994865`. Its findings are useful leads, not current proof. The workshop readiness checklist also contains statuses marked “after deploy.” The live CloudFront page could not be fetched in this audit, and AWS account settings were not inspected. Therefore A1, current live safety, deployment state, actual impact, and any AWS console-only controls remain to be verified by the team.

**Do next:** (1) fix and demonstrate the held UI path; (2) run and record normal and held examples, then fill the prompt AFTER results; (3) build the three-line before/after card and preserve Round 1 evidence; (4) rehearse the six-minute flow; (5) verify the locked build and resolve the council/geography mismatch.
