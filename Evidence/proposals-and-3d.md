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
- **footpath repairs** (`from_m`, `to_m`, 2 m wide, `addresses`);
- **covered walkways** (`from_m`, `to_m`, 3 m wide, `addresses` = heat problems it overlaps) and **bus stop shelters** (`along`, `offset_m`, the mapped stop's id and name); `unplaced` lists what a street could not take. Versions saved before these existed have neither list and still load;
- budget, cost breakdown, timeline, priority area, accessibility notes;
- the AI draft text (why, option assessments, recommendation, steps, KPIs, checks);
- `walkers_day_estimate`: the planner's own hourly walker estimate summed over 8:00 to 17:00. It is a planning estimate, not a count.

**Costs are computed by code, never by the model:**
- RM500 a tree. Plans A, B and C each mix trees, a covered walkway and, from Plan B, a bus stop shelter (`OPTIONS` in `hush/v2-plan-build.mjs`; a test checks the planner cards against it):

  | Plan | Trees | Covered walkway | Bus stop shelter | Cost |
  |---|---|---|---|---|
  | A | 2 | 6 m | none | RM16,000 |
  | B | 4 | 12 m | 1 | RM52,000 |
  | C | 8 | 24 m | 1 | RM84,000 |

  The budget form runs from RM20,000 to RM150,000 (default RM100,000, which affords Plan C with RM16,000 to spare; every budget in the range affords Plan A).
- **Bus stop shelter, assumed RM20,000.** No council rate was available. A Transport Ministry statement, reported by [Newswav](https://newswav.com/article/prasarana-proposes-rm6-5-million-upgrade-for-bus-stops-and-walkways-across-A2605_J4I5oi), put a bus stop at RM15,000 to RM30,000 to build or upgrade. `UNIT.shelter_rm`.
- **Covered walkway, assumed RM2,500 a metre.** The RM55 million, 22 km Kuala Lumpur covered walkway programme averages RM2,500 a metre, as [reported by MSN](https://www.msn.com/en-my/news/other/watchdogs-urge-practical-checks-before-kl-s-rm55-million-walkway-rollout/ar-AA2hhSzz). `UNIT.walkway_rm_per_m`.
- **Where a shelter goes.** At a mapped bus stop within 30 m of the walkway where OpenStreetMap shows no shelter (`shelter=no` or no tag; 30 of 41 mapped stops already have one). It stands 2.5 to 4.5 m from the walking line on the stop's side, clear of buildings, roads, mapped trees and new trees. If no such stop exists, the plan is saved without it and `plan.unplaced` says why; the cost follows what was placed.
- **Where a covered walkway goes.** On the sunniest stretch (lowest estimated shade over 9:00, 12:00 and 15:00, found with 6 m windows so a longer roof grows around the same middle); where several are about equally sunny, the one nearest the shelter. It is 3 m wide and never stands over a mapped building footprint (a street with no clear stretch gets no roof, and says so). The roof counts as shade whenever the sun is up; a low sun slanting under the eaves is not modelled. A shelter is not part of the walkway shade figure.
- Footpath repair: **RM150 per m², an assumed rate** (no council rate was available). It is one constant, `UNIT.path_repair_rm_per_m2` in `backend/ai/intervention.mjs`, and the cost line says "assumed".

**Versions are append-only.**
- A new version is written in one DynamoDB transaction with the pointer update, on the condition that the pointer still names the version the officer started from. If someone else saved first, the request fails with 409 and nothing is written.
- Restoring an old version writes a new version with `source = restored`. Restoring a version equal to the current one is refused.

## 2. Problems, and how each fix answers one

Code finds two kinds of problem on the street (`detectProblems` in `hush/v2-site.mjs`):
- **Little shade:** the walkway is split into segments of about 20 m (S1, S2, …). Runs of segments whose estimated shade, averaged over 9:00, 12:00 and 15:00, is below 40% become a problem. Heat reports on the street are attached as evidence.
- **Damaged footpath:** each `broken` report within 40 m of the walkway becomes a stretch of ±10 m around the report, merged when stretches overlap. Each one gets a repair item.

New trees are placed by code (`findSpot`), worst-shaded stretches first, on the first spot that:
- is not in or against a building;
- is at least 2 m from the walking line;
- is at least 6 m from a mapped crossing and 2.5 m from a road;
- is at least 4 m from a mapped tree;
- is at least 6 m from another new tree.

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

The **Ask for changes** box sits at the bottom of the "AI draft for council review" card in the planner. The proposals list has an **Ask for changes** button that opens that card. Example requests: "Move the trees to the stretch with least shade", "Plant four more trees on the sunniest stretch", "Add two trees near the crossing", "Keep within RM5,000 without removing the path repair", "Why was this location chosen?".

`POST /api/proposals/{id}/refine`:
1. **Guardrails check.** The instruction (3 to 500 characters) passes the same Bedrock Guardrails check as report notes. Prompt attacks and abuse are refused with 422.
2. **What the model gets.** The model receives the plan's items, problems and walkway segments with their estimated shade. It gets no coordinates and no costs to recompute. The instruction is passed as data. `REFINE_SYSTEM_PROMPT` (prompt version 2026-12-17b) allows at most 12 **operations**:
   - Trees: `add_trees`, `remove_trees`, `move_trees`, `set_trees`.
   - Repairs: `add_repair`, `remove_repair`.
   - Shelters and walkways: `remove_shelter`, `remove_walkway` (they can be removed, not added or moved).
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
- **Distinct looks.** Existing (mapped) trees are muted grey-green 3D models in both views. New trees are bright green, with a teal ring on the ground and a **NEW** tag. A damaged footpath is a dashed red-brown band labelled "Damaged footpath" in Before. A repaired footpath is a solid blue-grey band labelled "Repaired, 20 m" in After. A legend lists all of them.
- **Before / After.** The toggle uses the same camera. Before has no new item; After adds the saved proposal.
- **Compare side by side** (screens wider than 768 px): a second map, synced to the first, shows Before on the left of a draggable divider (also moves with the arrow keys).
- **Time and shade.** A time-of-day slider (8:00 to 17:00), shade shapes (buildings and mapped trees in grey, new trees in green), walkway samples in sun or shade, and an hourly chart.
- **Trees today / Trees grown.** The switch keeps every position and sets the new trees to the assumed full size (9 m tall, crown 8 m wide). The bars show Before, After with young trees and After with grown trees for the chosen hour, and the chart shows all three for every hour. It is a size and time assumption, not a forecast: the view assumes 15 years from planting to full size for every species (`GROWTH_YEARS` in `hush/v2-intervention.mjs`), and the growth slider says the age that goes with its position, for example "About 8 years after planting". Bunga Tanjung is a slow grower and can take longer, Bungor Raya is faster, and the grown size (9 m) is below what these species can reach, so 15 years is a middle figure. At 8:00 grown trees can shade less than young ones, because a taller tree throws its low-sun shadow farther from the walkway; the note on the screen says so. The figures come from `hush/v2-shade-compare.mjs`, which the tests cover.
- **Plan sheet.** The header links to the sheet of the version on show (see below).
- **The walkway is a ribbon on the ground.** One continuous strip, 2.6 m wide at every zoom with a white edge, blue where the walkway is in shade and orange where it is in the sun (`walkRuns()` in `hush/v2-preview-3d.mjs`), in the preview, the implementation view and the Before map. A covered walkway's roof is see-through so the ribbon shows under it. The design options that were compared are in `storyboard/path-in-3d.html`.
- **Click what was built.** Clicking a new tree, covered walkway, bus stop shelter or footpath repair opens a card with its name, its price (from the plan's own cost lines), where it stands, its assumed size and what it helps (`itemInfo()` in `hush/v2-item-info.mjs`). The shelter, walkway and repair prices say they use assumed rates. Clicking a mapped tree shows no price. The camera flies in to the item, which glows while everything else fades and nearby buildings are flattened so a tower cannot hide it. The card closes with its button, Escape, or a click on empty map, and the camera flies back to where it was before the first click. Moving the growth slider while a tree's card is open updates the age and size on the card. A click is matched to the item whose box on the screen contains it, smallest box first, so a tree beside a long roof is still the tree.
- **Highlight what is built** (button in the header, in the implementation view and the preview): the map is drawn in two colours only. Everything already there (buildings, streets, existing trees) is one grey-blue; what the plan builds (new trees, covered walkway, bus stop shelter, repairs) is orange. Buildings are drawn at a third of their height so a tower does not hide what is built, and the shade layers and issue markers are hidden while it is on, and the legend shows the two colours. It switches off the side-by-side compare, whose Before map is not recoloured.
- **Panels.** "What changes after", "Problems and fixes" (with **Show on map**), and possible issues found by geometry.
- **Walk the street.** A man walks the walkway from one end to the other, in sun or shade as the shade estimate for the chosen hour says. Play, Pause, Restart, a speed control (1×, 2×, 4× (the start), 8×), a slider to move along the street, and **Follow the walker** (a street-level camera that turns with the street; dragging, zooming or rotating the map switches it off). A readout says **In sun** or **In shade** and adds up the metres in sun and in shade. Alone he walks the scenario on show (Before or After). In **Compare side by side** two walkers go together at the same distance, Before on the left and After on the right, each map keeping its walker in the middle of its half. At the end a line says how far he walked, the metres in sun and shade before and after, and "in the sun for N m less" (or "the same distance" when the trees give no shade at that hour, as at noon with young trees). A disc under his feet is blue in shade and orange in sun, the colours of the walkway dots.
  - **Where the numbers come from.** `hush/v2-walk-sim.mjs` reads the same samples as the shade percentage (one every 2 m along the walkway, `shadeAnalysis` in `v2-shade.mjs`), so the walk adds up to the street length and its share of shade matches the percentage in the panel to within one sample; a test checks both on Jalan Berhala. The hour slider and Trees today / Trees grown change the walk from where he stands.
  - **What it is not.** The walker is an illustration. The shade is the estimate described below, so building heights are partly estimated and tree crowns are assumed sizes. Time is the street length at an assumed easy 1.3 m/s, shown faster on screen; the screen says so. It makes no claim about temperature, comfort or health.
  - **The models.** `hush/assets/3d-models/man_walk1.glb` to `man_walk3.glb` are three still poses (a stride, the legs passing, the opposite stride) with no skeleton or animation. They are swapped by distance walked, every 0.4 m, in the order 1, 2, 3, 2 (`hush/v2-walker-model.mjs`). They are about 5.8 MB each, so they are fetched only when a walk first starts. If they cannot load, a plain figure walks instead. They live under `hush/` because the deploy publishes only that folder; the GLB loader is in `hush/vendor/three/loaders/` (three.js r180, MIT).
  - **No shade estimate.** When the sun is too low (before about 8:00 or after about 18:45) the walk is switched off with the same message as the shade figures.

**In the plan dialog** (Set budget for changes, then the three plans). The plans are three large buttons with the plan name, the price and the number of trees; there are no photos, pros or cons, and the chosen plan is filled green. Under them, for the plan that is selected, two panels show where its trees would stand before anything is saved (`hush/v2-plan-check.mjs`):
- **Check the shade, today and grown.** The street map with the plan's trees numbered T1, T2 and so on, the shade of buildings and trees at the chosen hour, and the walkway coloured green where it is shaded and amber where it is in sun. A time-of-day slider (8:00 to 17:00), a Trees today / Trees grown switch, three bars (Before, After with young trees, After with grown trees) and a chart for the whole day.
- **Plan sheet.** The sheet below, for that plan, as a blueprint. Its title block says "Not saved as a proposal yet". Printing is done from the saved proposal's sheet (`plan-sheet.html`, see below).
- **Preview changes in 3D** (the button in the dialog's footer, for the featured street) opens `map-3d.html?preview=featured&budget=<RM>&plan=<a|b|c>&road=<way id>`: the plan's trees on that exact street, at the same positions as the panels above (not evenly spaced on a line, as before), with two sliders (`hush/v2-preview-3d.mjs`):
  - **Tree growth**, from "As planted" (about 3.5 m tall, crown 2.4 m wide) to "Fully grown" (about 9 m, crown 8 m). The 3D trees get bigger (scale 0.65 to 1.9, the same two sizes the implementation view uses) and the shade they cast grows with them (`crownAt()` in `v2-intervention.mjs` interpolates the crown between the two assumed sizes). It is a size and time assumption, not a forecast: under the slider the view says the age at that point ("About 9 years after planting") from an assumed 15 years to full size.
  - **Time of day**, the whole 24 hours in quarter hours, with the same clock icon and "12:00 PM" readout as the map's time slider. It moves the sun (the light on the trees follows the sun's direction), the shadows and the darkness. The darkness comes from the same tables the home page map uses (`hush/v2-daylight.mjs`, shared by both): a tint of the sky and a dimmer, less saturated map around dawn and dusk, and a dark night overlay from 7:00 PM to 6:30 AM. The home page picks a tone by the nearest whole hour; the preview blends between the same tones, so the map gets steadily darker toward dawn with no sudden brightening. The trees are darkened with the map, but the zoom buttons and credits are not.
  - **Shadows are drawn from sunrise to sunset**, not only when the sun is high: once the sun is above the horizon, shadows are drawn, projected from at least 5 degrees up so a sun at the horizon does not throw shadows of kilometres (the map does the same at the ends of its day). The shade percentages are given from 8 degrees up (about 8:00 AM and until about 6:45 PM), because below that the shadows are too long for a figure to mean much; the panel says so. With the sun down there are no shadows and the panel says that too.
  - A **Shade** switch, and two bars: the walkway in shade before, and with these trees at this time and growth. When the sun is too low, it says so instead of giving a figure. The camera frames the busiest group of trees; pan along the street for the rest.
- **Same trees as a saved proposal.** The positions come from `hush/v2-plan-build.mjs`, the placement code the server runs when a plan is saved. A copy lives in `backend/ai/geo/` and a test fails if the copy is out of date. `hush/v2-plan-layout.mjs` uses the same street line as the proposal card, and a test checks that the dialog's trees equal the trees a saved proposal gets on three real streets.
- **Short streets.** If a street has room for fewer trees than the plan calls for (73 of 346 named walkable streets cannot fit all eight), the panel says how many fit and what that costs, and the drawings show those trees only. The card above is still priced for the full plan. A street with no room, or outside the pilot area, gets a plain message instead of a drawing.
- **Plans nest.** Plan A's two trees are the first two of Plan C, so choosing a bigger plan only adds trees. The shelter is the same in B and C, and the covered walkway grows around the same middle.

**Plan sheet** (`hush/plan-sheet.html?proposal=<id>&version=<n>`, linked from the proposal card, the proposal detail, each version in the history and the implementation view). One saved version drawn as a page for the work crew, from `hush/v2-plan-sheet.mjs`:
- A key plan of the street with the mapped buildings, roads, crossings and trees, the new trees to scale (solid circle as planted, dashed circle the assumed full-size crown), footpath repairs hatched, and a scale bar and north arrow.
- Up to two enlarged details, one for each of the two busiest groups of trees that stand within 45 m of each other. Each shows every tree's mark, the distance between neighbours along the street and the first tree's distance from the walking line. Trees outside a detail are tagged on the key plan with their chainage (metres from the start of the street).
- A schedule of every tree and repair with position, chainage and allowance. It adds up to the plan cost. Ten rows fit on the first sheet and a longer schedule continues on further sheets, with the total on the last.
- A table of the walkway shade at 9:00, 12:00 and 15:00: before, after with young trees, after with grown trees.
- A title block with the street, plan, version and whether it is published, what the distances are measured from, and the status **Draft for site review, not for construction**. The notes say that verge width, utilities and root space need a site check, and that allowances are planning figures.
- The sheet is always the blueprint: there is no paper look and no switch. **Print or save as PDF** uses the browser's print dialog, A4 landscape, one sheet per page. On a phone the sheet stays readable and the page scrolls sideways.
- It reads the saved version only, so it shows what the proposal says. It draws no position of its own and changes nothing.
**Shade estimate** (`hush/v2-shade.mjs`):
- The walkway centre line is sampled every 2 m.
- A sample is shaded if it falls inside the shadow of a building (mapped heights, some estimated), a mapped tree (assumed 7 m tall, 3 m crown radius), a new tree (young: 3.5 m crown height, 1.2 m radius; mature: 9 m and 4 m).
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
| `node --test backend/ai/*.test.mjs`: operations, placement clear of buildings, crossings, roads and the walking line on real Jalan Scott and Jalan Berhala data, problems from reports, repair cost, one proposal per street, preview never saved, accept, stale 409, restore, publish, staff gate, geometry copies match, browser text has no model names | Local, fake store and fake model | 132 of 132 pass |
| `cd hush && node --test`: prices match the planner, scene, shade, issues, Before has no new item, the same figure whatever the hours, benefits carry their basis, draft request, wording scan | Local | 120 of 120 pass |
| `node hush/scripts/check-resident-app.mjs` | Local | pass |
| Browser, `hush/scripts/dev-api.mjs` (real handler, in-memory table, **scripted** model), steps below | Local, fake-backed | pass |
| Real Bedrock answers to change requests, DynamoDB transactions, the deployed site | Live | **not run**: needs a push and deploy |

Browser steps:
1. Jalan Berhala card: version 1 with two problems (low shade; damaged footpath with a 20 m repair) and the benefits list.
2. "Why was this location chosen?" got an answer, with no preview.
3. "Keep within RM5,000 without removing the path repair" got a preview with the removals. Concerns said the cost was still over budget and shade went down.
4. "and extend the timeline to 6 months" refined the preview, then **Accept** saved version 2, and the card showed version 2. This step found and fixed a bug where the card was redrawn as version 1.
5. Reload: version 2 kept.
6. Jalan Scott: "Plant four more trees on the sunniest stretch" → accept → version 2; "Add two trees near the crossing" → **Reject** → nothing saved.
7. 3D, Berhala version 1: NEW rings, "Repaired, 20 m"; Before shows "Damaged footpath" and no new items. **Compare side by side** at 1280 px: drag works. This step found and fixed the Before side drawing before its layers existed.
8. List mode after publishing Jalan Scott version 2.
9a. Plan dialog on Jalan Tun Sambanthan, RM15,000: both panels appear under the cards. Choosing Plan A, B and C gives 2, 4 and 8 trees on the map and in the sheet (RM1,000, RM2,000 and RM4,000); the grown switch draws full-size crowns; the slider changes the bars and the sentence under it; on a 390 px phone the panels stack to one column with no sideways overflow.
9b. Preview changes in 3D from the dialog (Jalan Tun Sambanthan, Plan C, then Plan B): the trees stand on the dialog's street. Moving the growth slider from "As planted" to "Fully grown" makes the trees about three times taller and the shade bars rise (29% to 44% at 10:00 AM); the time slider moves the shade and the 10:00 AM and 12:00 PM readouts follow; on a 390 px phone the panel sits at the bottom with both sliders usable and no sideways overflow. This step found the camera framing the whole 368 m street so the trees were specks, and it now frames the busiest group.
9c. The same preview through the early morning and night: at 8:00 AM the map is a warm dim, at 7:45 it is darker and the shadows are still drawn (the first version drew none below 8 degrees of sun, so 7:45 looked bright and bare), at 7:00 and 6:45 it is dark blue-grey with no shadows (the sun is down), at 6:15 the night overlay is fading in, and at 1:00 AM the map and trees are dark. Each hour is darker than the one after it. This step found the preview had no darkening at all, and that the night overlay was dimming the zoom buttons.
9. 3D, Jalan Scott version 1: **Trees grown** marks the grown bar active, the three bars and the three-series chart show, and moving the slider to 9:00 updates the figures.
10. Plan sheet, Jalan Scott and Jalan Berhala version 1: key plan, details, schedule (RM4,000 and RM10,000 with the repair), shade table and title block all fit one A4 landscape sheet; print emulation hides the toolbar and shows the sheet at full size; on a 390 px phone the sheet scrolls sideways and the page does not overflow. This step found the title block clipping and a detail view hiding a tree mark and a distance, and both were fixed.

The scripted model recognises the example phrasings only. It shows that the screens and checks work, not how well the real model follows requests.

## 8. Cost

No new AWS service was added:
- **Storage:** a proposal is a few kilobytes, and each version is one DynamoDB transaction (two write units).
- **Model calls:** a change request is one model call, counted against the existing 400-calls-a-day cap.
- **Lambda:** the package grows by about 0.4 MB (geometry copies and trimmed map). On a laptop, creating a proposal took about 0.3 s and a change preview about 0.8 s of code time (model call not included); Lambda timings were not measured. The function's memory was raised from 256 MB to 512 MB, which also doubles its CPU share, so this work stays well inside the 25 s timeout; even at the 400-calls-a-day cap with 5 s each, the extra is about 15,000 GB-seconds a month, roughly USD 0.20 at the arm64 price.
- **Browser:** the 3D view and the card compute shade in the browser.
