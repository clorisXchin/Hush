# Shared proposals, AI changes and the implementation view

The loop, as built on 17 Dec 2026:

**resident reports → council opens a street and presses Draft proposal → the draft is saved as that street's proposal (version 1), with the problems found and the fixes placed by code → council asks for changes in plain words in the same card → preview → accept as a new version → publish → the implementation team opens that exact version in 3D, Before and After.**

## 1. One proposal per street, stored once

A proposal is an `InterventionPlan` saved in the existing DynamoDB `Reports` table. The planner card, the change requests, the version history, the proposals list and the 3D view all read it from the API. Browser storage is not used for shared proposals.

| Item | Key | Notes |
|---|---|---|
| Proposal pointer | `id = prop-<uuid>`, `scope = proposal` | street, road id, `current_version`, `published_version`, times |
| Version | `id = propv#<proposal>#<n>`, `scope = proposal_version` | full plan, `previous_version`, officer instruction, `changed_fields` (item and field rows plus shade and issue rows), explanation, concerns, officer name, time, `source` (`ai_generated`, `plan`, `ai_refined`, `restored`) |

**One proposal per street.** `POST /api/proposals` creates the street's proposal the first time. After that, **Draft again** in the planner or **Save** in the budget flow adds a new version to the same proposal (the draft text already saved is kept when the budget flow sends none). There is never a second proposal for one street. `GET /api/proposals?street=` returns it.

The plan holds:
- the street, its road id and the walkway line (up to 300 points inside the Brickfields bounds);
- **problems** found by code (section 2);
- **new trees** (`along` 0 to 1 along the walkway, `offset_m` from its centre line, species, young or mature, `addresses` = problem ids);
- **shade sails** (position, width and length, `addresses`);
- **footpath repairs** (`from_m`, `to_m`, 2 m wide, `addresses`);
- budget, cost breakdown, timeline, priority area, accessibility notes;
- the AI draft text (why, option assessments, recommendation, steps, KPIs, checks);
- `walkers_day_estimate`: the planner's own hourly walker estimate summed over 8:00 to 17:00. It is a planning estimate, not a count.

**Costs are computed by code, never by the model:**
- RM500 a tree, RM7,000 a sail, RM2,000 site work with trees (RM1,000 for a sail only). These match the planner's packages A, B and C; a test checks it.
- Footpath repair: **RM150 per m², an assumed rate** (no council rate was available). It is one constant, `UNIT.path_repair_rm_per_m2` in `backend/ai/intervention.mjs`, and the cost line says "assumed".

**Versions are append-only.**
- A new version is written in one DynamoDB transaction with the pointer update, on the condition that the pointer still names the version the officer started from. If someone else saved first, the request fails with 409 and nothing is written.
- Restoring an old version writes a new version with `source = restored`. Restoring a version equal to the current one is refused.

## 2. Problems, and how each fix answers one

Code finds two kinds of problem on the street (`detectProblems` in `hush/v2-site.mjs`):
- **Little shade:** the walkway is split into segments of about 20 m (S1, S2, …). Runs of segments whose estimated shade, averaged over 9:00, 12:00 and 15:00, is below 40% become a problem. Heat reports on the street are attached as evidence.
- **Damaged footpath:** each `broken` report within 40 m of the walkway becomes a stretch of ±10 m around the report, merged when stretches overlap. Each one gets a repair item.

New trees and sails are placed by code (`findSpot`), worst-shaded stretches first, on the first spot that:
- is not in or against a building;
- is at least 2 m from the walking line for a tree, with sail posts clear of it;
- is at least 6 m from a mapped crossing and 2.5 m from a road;
- is at least 4 m from a mapped tree;
- is at least 6 m from another new tree (8 m between sails).

Each problem gets a table written by code from the numbers, never by the model: **Problem identified, Location, Impact, Proposed solution, How it fixes the problem, Expected outcome.** For shade, the outcome is the estimated shade on that stretch before and after (average of 9:00, 12:00 and 15:00), labelled as an estimate and not a temperature. For a repair, the outcome is the metres of level footpath where damage was reported, labelled as the expected result and not a measurement.

**"What changes after"** lists, each with what it is based on:
- people who walk here a day (estimate);
- reports answered;
- walkway in shade at the chosen hour, before → after;
- metres newly shaded;
- longest stretch in full sun;
- shade through the day;
- metres of footpath repaired;
- cost per estimated daily walker.

It makes no temperature, health or travel-time claim.

## 3. Asking for a change (in the proposal card)

The **Ask for changes** box sits at the bottom of the "AI draft for council review" card in the planner. The proposals list has an **Ask for changes** button that opens that card. Example requests: "Move the trees to the stretch with least shade", "Replace the shade sail with trees", "Add two trees near the crossing", "Keep within RM5,000 without removing the path repair", "Why was this location chosen?".

`POST /api/proposals/{id}/refine`:
1. **Guardrails check.** The instruction (3 to 500 characters) passes the same Bedrock Guardrails check as report notes. Prompt attacks and abuse are refused with 422.
2. **What the model gets.** The model receives the plan's items, problems and walkway segments with their estimated shade. It gets no coordinates and no costs to recompute. The instruction is passed as data. `REFINE_SYSTEM_PROMPT` (prompt version 2026-12-17b) allows at most 12 **operations**:
   - Trees: `add_trees`, `remove_trees`, `move_trees`, `set_trees`.
   - Sails: `add_sail`, `remove_sail`, `move_sail`, `resize_sail`.
   - Repairs: `add_repair`, `remove_repair`.
   - Plan fields: `set_budget`, `set_timeline_months`, `set_priority_area`, `add_accessibility_note`.
   - Text: `set_recommendation`, `set_steps`, `set_kpis`.

   It may also return an **answer** (for "why" questions) or a **clarifying question**.
3. **Checks on the operations.** Code checks every operation: unknown operations, ids and segments are dropped and listed; numbers are clamped and reported. Code then carries out the operations: it picks positions, skips what does not fit ("no room…") and recomputes cost, shade and possible issues. Items the request does not mention are copied unchanged.
4. **Preview.** The preview (`saved: false`) lists:
   - added, removed and moved items, as "metres along, side, distance from the walking line";
   - counts, budget, cost and text changes;
   - shade at 9:00, 12:00 and 15:00 and the day average, before → after;
   - new and resolved issues.

   Concerns come from code first: over budget, a removed repair, a stretch left without new shade, young trees, and estimated shade going down. New text from the model is checked against the proposal data (grounding check).
5. **Refine, accept or reject.** Another request refines the preview, not the saved version. **Accept and save as version N+1** saves it. **Reject** discards it.

The save route (`POST /api/proposals/{id}/versions`) checks the operations again and recomputes everything from the stored plan, so an edited browser request cannot save what the checks refuse. **Publish** is a separate step in the proposals list. Nothing is published automatically. Old whole-plan patches (tree count, distance, …) are still read, as operations.

**The backend has the geometry.** The pure modules `v2-sun.mjs`, `v2-intervention.mjs`, `v2-shade.mjs` and `v2-site.mjs` are copied into `backend/ai/geo/`, together with a trimmed map (`brickfields-geo.json`, about 330 KB: buildings, mapped trees, crossings, other roads). `hush/scripts/build-backend-geo.mjs` makes the copies. `backend/ai/geo.test.mjs` fails if they differ from `hush/`, so the server and the screens always place and score items the same way.

## 4. The implementation view (read-only)

- **Opening a version.** `map-3d.html?proposal=<id>&version=<n>` opens from the proposal card (**Open version N in 3D**), the proposals list and the version history. It only loads saved versions; an unsaved preview has no URL.
- **List of published proposals.** `map-3d.html` with no proposal lists the published proposals, and the planner header links to it as **Implementation view**.
- **Read-only.** The view has no editing; changes are requested through the council in the planner. **Open in planner** goes back to the street's card (`v2-map.html?portal=brickfields&street=<road id>`).

What it shows:
- **Distinct looks.** Existing (mapped) trees are muted grey-green 3D models in both views. New trees are bright green, with a teal ring on the ground and a **NEW** tag. New shade sails are orange with a ring and a NEW tag. A damaged footpath is a dashed red-brown band labelled "Damaged footpath" in Before. A repaired footpath is a solid blue-grey band labelled "Repaired, 20 m" in After. A legend lists all of them.
- **Before / After.** The toggle uses the same camera. Before has no new item; After adds the saved proposal.
- **Compare side by side** (screens wider than 768 px): a second map, synced to the first, shows Before on the left of a draggable divider (also moves with the arrow keys).
- **Time and shade.** A time-of-day slider (8:00 to 17:00), shade shapes, walkway samples in sun or shade, and an hourly chart of before against after.
- **Panels.** "What changes after", "Problems and fixes" (with **Show on map**), and possible issues found by geometry.

**Shade estimate** (`hush/v2-shade.mjs`):
- The walkway centre line is sampled every 2 m.
- A sample is shaded if it falls inside the shadow of a building (mapped heights, some estimated), a mapped tree (assumed 7 m tall, 3 m crown radius), a new tree (young: 3.5 m crown height, 1.2 m radius; mature: 9 m and 4 m) or a sail (3.7 m high).
- The sun position is for 21 March 2026 in Kuala Lumpur. Below 8° sun altitude no figure is given.
- The same three summary hours are used on every screen, so the card and the 3D view give the same figure.

## 5. Who can change proposals

Reading proposals is open. Drafting, asking for changes, saving, restoring and publishing go through the staff check:

- **Production:** a shared staff access code (`STAFF_CODE` repository secret) sent as `x-staff-code` and compared in constant time. After 20 wrong codes an hour across the site, requests get 429. With no code set, requests get 403. There is no hidden button or secret URL.
- **Open editing for a pitch:** `STAFF_OPEN=on` works only when the stack is deployed with `DeployStage=demo`. With `DEPLOY_STAGE=production` the Lambda ignores it. `/api/ai/health` reports `staff_editing` and `deploy_stage`, and the proposals list shows a red notice while open editing is on.
- **Not verified:** the officer name on each version is typed, not verified. Per-person accounts (Amazon Cognito) are the next step before a council relies on it.

## 6. What the screens say about the AI

Screens say "AI" where a reader needs to know text is machine-written. They do not name the model or the provider, and do not show the time it ran. Model names and token counts stay in API fields used for monitoring and in CloudWatch logs.

Two tests enforce this:
- `hush/v2-ui-wording.test.mjs` fails if a page or script shown to users contains Bedrock, Claude, Haiku, Anthropic or `model_name`.
- The backend test "no text sent to the browser names the model or the provider" checks the response bodies (errors included, with the models made to fail with provider names in their errors).

The live site still shows the old wording until this change is deployed.

## 7. Testing

| Check | Kind | Result (17 Dec 2026) |
|---|---|---|
| `node --test backend/ai/*.test.mjs`: operations, placement clear of buildings, crossings, roads and the walking line on real Jalan Scott and Jalan Berhala data, problems from reports, repair cost, one proposal per street, preview never saved, accept, stale 409, restore, publish, staff gate, geometry copies match, browser text has no model names | Local, fake store and fake model | 81 of 81 pass |
| `cd hush && node --test`: prices match the planner, scene, shade, issues, Before has no new item, the same figure whatever the hours, benefits carry their basis, draft request, wording scan | Local | 34 of 34 pass |
| `node hush/scripts/check-resident-app.mjs` | Local | pass |
| Browser, `hush/scripts/dev-api.mjs` (real handler, in-memory table, **scripted** model), steps below | Local, fake-backed | pass |
| Real Bedrock answers to change requests, DynamoDB transactions, the deployed site | Live | **not run**: needs a push and deploy |

Browser steps:
1. Jalan Berhala card: version 1 with two problems (low shade; damaged footpath with a 20 m repair) and the benefits list.
2. "Why was this location chosen?" got an answer, with no preview.
3. "Keep within RM5,000 without removing the path repair" got a preview with the removals. Concerns said the cost was still over budget and shade went down.
4. "and extend the timeline to 6 months" refined the preview, then **Accept** saved version 2, and the card showed version 2. This step found and fixed a bug where the card was redrawn as version 1.
5. Reload: version 2 kept.
6. Jalan Scott: "Replace the shade sail with trees" → accept → version 2; "Add two trees near the crossing" → **Reject** → nothing saved.
7. 3D, Berhala version 1: NEW rings, "Repaired, 20 m"; Before shows "Damaged footpath" and no new items. **Compare side by side** at 1280 px: drag works. This step found and fixed the Before side drawing before its layers existed.
8. List mode after publishing Jalan Scott version 2.

The scripted model recognises the example phrasings only. It shows that the screens and checks work, not how well the real model follows requests.

## 8. Cost

No new AWS service was added:
- **Storage:** a proposal is a few kilobytes, and each version is one DynamoDB transaction (two write units).
- **Model calls:** a change request is one model call, counted against the existing 400-calls-a-day cap.
- **Lambda:** the package grows by about 0.4 MB (geometry copies and trimmed map). On a laptop, creating a proposal took about 0.3 s and a change preview about 0.8 s of code time (model call not included); Lambda timings were not measured. The function's memory was raised from 256 MB to 512 MB, which also doubles its CPU share, so this work stays well inside the 25 s timeout; even at the 400-calls-a-day cap with 5 s each, the extra is about 15,000 GB-seconds a month, roughly USD 0.20 at the arm64 price.
- **Browser:** the 3D view and the card compute shade in the browser.
