# Hush (Cool Routes)

Hush helps Klang Valley councils see where walking is hottest and least safe, rank which streets to fix first within a budget, and hear from residents through a transit app they already use.

The pilot area is **Brickfields, Kuala Lumpur**, between KL Sentral and Little India. Hush includes a street planner, budget flow and 3D map.

**Deployed project:** [Open the Hush map](https://d4d35pj1d2252.cloudfront.net/v2-map.html).

## Pages

| Page | What it does |
|---|---|
| `v2-map.html` | **Klang Valley portal** (default): the regional overview with reports submitted through Hush. |
| `v2-map.html?portal=brickfields` | **Brickfields portal**: the street planner, with street priority by hour, sun shadows from real building heights, walking hotspots, budgets and proposed changes. Both portals keep the same toolbar (portal switch, 2.5D view, Proposed changes, Reports, Resident app). |
| `moovit-app.html` | Google Maps-style resident app: nearby places and stations with line badges, **walking routes between any two points in the Brickfields routing area** (pick both ends from the list or on the map; Hush shaded and shortest routes with shade and crossing counts), walk navigation (simulated, or your GPS), street problem reports with photos, My reports, and the AI check. `?report=1` opens the report form. Reports go to the shared API on the deployed site and stay in this browser in local preview. |
| `map-3d.html` | 3D view of Brickfields buildings and proposed fixes. Opened from a saved plan on Jalan Tun Sambanthan. |
| `map.html` | Older 2D editor: trace a route on the walking graph and place proposed fixes. |

## Data and methods

**Map data.** `brickfields-map.json` is built from an OpenStreetMap extract (`data/osm-brickfields.json`, Overpass, bounding box 3.1215–3.1405 N, 101.6775–101.6955 E). It holds 2,134 ways, 1,221 building footprints, 127 mapped crossings, 151 mapped trees, 43 stops and stations and 507 named places. To refresh it, run:

```
node scripts/fetch-brickfields-osm.mjs data/osm-brickfields.json
node scripts/build-brickfields.mjs
```

**Building heights.** A building uses its OpenStreetMap `height` if it has one. Otherwise it uses `building:levels` × 3.2 m. Otherwise it uses a typical height for its type, such as 7 m for a house or 60 m for a hotel. Each building records which method was used (`heightSource`). Only 26 buildings have a mapped height and 145 have mapped levels, so most heights are estimates.

**Night map shading.** The time slider spans the full day. The map gradually dims from 7 PM, reaches a steady night level by 8:30 PM, stays there until 6 AM, and fades back to its normal level by 6:30 AM.

**Walking routes** are found in the browser, on the Brickfields street graph, between any two points inside the routing area. They need no key and no server call. `scripts/build-brickfields.mjs` writes the graph (`brickfields-walk-graph.json`: walkable OpenStreetMap segments, each with a shade estimate, a street name, a crossing type and a covered or bridge flag) and `v2-walk-router.mjs` routes on it. The build script and the app use the same router, so the precomputed Little India routes in `brickfields-walk-routes.json` are exactly what the app finds for that pair (a test checks this).
- *Two routes:* the *shortest route* (fewest metres) and the *Hush shaded route*, which weights each segment by its length, a street-type penalty, estimated shade (covered walkways, mapped trees within 12 m, tall buildings beside the path) and crossings (signalised and marked crossings are preferred over unmarked ones). When both are the same path, one "Walking route" is shown. Walking time assumes 80 m per minute. Turn instructions come from street names and angles.
- *Detour cap:* the shaded route is never more than 1.5 times the length of the shortest. If the full shade weighting would exceed that, the weighting is eased until it fits.
- *Choosing the ends:* the start defaults to "Your location" (KL Sentral in this version). Tapping either end of the route card opens a list of places or "Choose on map". Tapping the map drops a pin that can be a start or a destination. Little India, Jalan Tun Sambanthan is the demo place and is always first in the lists.

**Routing area and limits.** Routes exist only inside this area: lng 101.6775 to 101.6955, lat 3.1215 to 3.1405, about 2.0 km by 2.1 km around KL Sentral and Brickfields. This is the area of the OpenStreetMap extract (`scripts/fetch-brickfields-osm.mjs`). Measured on the shipped graph:
- Every point inside the area is within 200 m of a mapped walking street (86% within 50 m, 98% within 100 m).
- All 182 ordered pairs of the app's 14 places connect. Little India and its bus stop are 13 m apart and get a straight-line walk. 2,998 of 3,000 random point pairs inside the area connected in about 10 ms each; the other two had one end far from a street.
- Outside the area there are no routes. A start or destination outside it is refused with a message, a pin dropped outside it cannot be used for Directions, and the map picker will not set a start or destination there. Nothing is routed across the edge. Covering another area means fetching its OpenStreetMap extract and rebuilding the graph.
- Points less than 15 m apart, or that snap to the same spot on the street network, get one straight-line walking route with no shade figure. A start or end more than 200 m from any mapped walking street is refused.
- Routes follow what OpenStreetMap maps. A footpath, covered link or crossing that is not mapped is not used, and a mapped way that is closed or private in practice may still be used. Roads with no mapped sidewalk are allowed (with a penalty), so a route may use the road edge. The graph has a main connected network and 22 small islands. Starts and ends snap to the main network.
- Shade is estimated from 151 mapped trees, covered walkways and buildings (most building heights are estimates). It does not depend on the time of day or the weather and has not been checked on site.
- Drive and Transit times are straight-line estimates, not routes.
- Walk navigation is simulated at walking pace, or follows your GPS if you turn it on. It starts from the route's first point, not from your real position.

**Footbridges.** `brickfields-bridges.json` lists the 22 footbridges that cross a road or railway in the routing area, built from the same OpenStreetMap extract by `node scripts/build-bridges.mjs`. OpenStreetMap also tags station corridors and mall links as bridges, so the script keeps a bridge-tagged footway only when its line crosses a road or railway at a lower layer. The router reports where each route runs on one (`route.bridgeSpans`). The map draws the deck with a post at each end and the stairs that OpenStreetMap maps beside it, swaps to a single icon below zoom 17, and the route option and turn cards say "footbridge" and "stairs mapped". Stairs are mapped on separate segments and no lift or wheelchair tag exists in the extract, so the app never says a bridge has, or lacks, stairs or a lift. The Footbridges chip on Explore shows all 22. Design and measurements: `storyboard/bridges-on-map.html`.

**Live walk.** A flat heading-up map on the [OpenFreeMap](https://openfreemap.org/) Liberty style, like Google Maps walking navigation. If that style can't load, it falls back to OpenStreetMap tiles. A solid blue stick figure sits low on the screen and the map turns so the walking direction points up. The Normal Route / Shaded Route pill switches routes mid-walk, keeping your place.
- *Without GPS:* the avatar moves along the route at walking pace (80 m per minute).
- *GPS on* (locate button): the phone's position is snapped to the route. If it's more than 60 m away, the app tells the walker they're off the route.
- The camera is locked in first person behind the walker and turns with the route; only pinch zoom is free. The route not being walked shows in grey, and the walker is drawn above bridge, tree and place icons (a bridge icon fades while it is crossed).
- The map is recoloured to a Google Maps-like palette. It has no traffic colours, because Hush has no traffic data.
- Positions stay in the browser and are not sent anywhere. Routes are worked out on your device.

**Proposal figures.** The three plans mix trees (RM500 each), a covered walkway and a bus stop shelter. The walkway is priced at an **assumed RM2,500 per metre** (the average of Kuala Lumpur's RM55 million, 22 km covered walkway programme) and the shelter at an **assumed RM20,000** (the Transport Minister's RM15,000 to RM30,000 range for a bus stop), because no council rates were available. Replace `UNIT` in `hush/v2-plan-build.mjs` with the council's rates. A shelter is only proposed at a mapped bus stop with no shelter mapped in OpenStreetMap, within 30 m of the street; where there is none, the plan leaves it out and says so. Footpath repair is priced at an **assumed RM150 per m²** (2 m wide), because no council rate was available.  "People who walk here a day" in a proposal is the planner's own hourly walker estimate summed over 8:00 to 17:00, not a count. Walkway shade in proposals is an estimate for 21 March at 9:00, 12:00 and 15:00, not a temperature.

**Street priority.** Each Brickfields street gets three 0–1 planning factors: (1) access to vulnerable users, based on mapped schools and health sites; (2) first/last-mile access, using shortest walking distances in the mapped street graph to rail and bus stops, with 0–400 m as Core/Tier 1, 400–800 m as Secondary/Tier 2, and beyond 800 m as Outer/Tier 3; and (3) a walking-hotspot estimate combining the street's estimated hourly footfall, mapped shade and Hush report activity. The displayed score is the product of the three factors, and streets are ranked by that score. This is a transparent Hush planning estimate, not an official government formula. The current OpenStreetMap extract has school and clinic locations but no mapped senior centre or hospital in the pilot area; it does not measure OKU status. Engineer-verified physical hazards and Strava footfall data are not currently connected.

**Estimates, not measurements.** Street priority, hourly walkers, shade share, fix costs and impact are planning estimates. Seeded resident reports are sample interface data; they are excluded from the report pins, report counts and priority calculation. Estimated or mapped inputs have not been checked on site.

**Hush report map** (`v2-hush-reports.mjs`). The regional map requests reports from Hush's report API and maps only reports submitted in Hush. Seeded sample records are filtered out, and public pin coordinates are rounded to about 100 m for privacy. The map does not show nationwide KKR totals or generated locations based on those totals.

**Moovit.** The resident app is a proposed partner integration, not an official Moovit product or API, and uses no Moovit logo or code. Station positions and line names come from OpenStreetMap. Line colours are approximate.

## Architecture

```mermaid
flowchart LR
  B[Browser] -->|HTTPS| CF[CloudFront<br/>security headers]
  CF -->|/ static files| S3[(S3 site bucket)]
  CF -->|/report-photos/*| S3P[(S3 photos bucket, private)]
  CF -->|/api/ai/*, /api/reports*, /api/proposals*, /api/directions| API[HTTP API<br/>throttled]
  API --> L[Lambda alias live<br/>nodejs22.x arm64]
  L --> G[Bedrock Guardrails<br/>ApplyGuardrail]
  L --> R[Rekognition<br/>photo moderation]
  L --> GW[CendekiAwan gateway<br/>Claude Haiku 5.5]
  L -.fallback.-> BR[Bedrock Converse<br/>Claude Haiku 4.5]
  L -.optional, not used by the app.-> ORS[openrouteservice<br/>/api/directions]
  L --> D[(DynamoDB reports and proposal versions<br/>PITR, TTL counters)]
  L --> S3P
  L --> CW[CloudWatch logs 7 days<br/>alarms] --> SNS[SNS email]
  BUD[AWS Budgets USD 20] --> EM[Email]
```

All of it runs in `ap-southeast-5`. Nothing here bills by the hour while idle: no EC2, NAT gateway, RDS or WAF.

## AI features (Amazon Bedrock)

Both features run on Amazon Bedrock. The browser never talks to Bedrock directly: requests go to `/api/ai/*` on the same CloudFront site, then to API Gateway and a Lambda function.

- **First choice: Claude Haiku 5.5**, through the CendekiAwan AI gateway (`haiku-5.5`). The gateway is run by the AWS CendekiAwan programme in its own AWS account and calls Bedrock there. Lambda signs each request with SigV4 using its own IAM role, so there is no API key. Gateway use is paid by the programme (quota USD 1 per team per day); when it is used up the gateway answers 429. The gateway gets at most 10 seconds for triage and 14 seconds for a proposal.
- **Fallback: Claude Haiku 4.5** on Bedrock in this account (`global.anthropic.claude-haiku-4-5-20251001-v1:0`, Converse API, temperature 0.2). Lambda uses it when the gateway fails, times out, is over quota or returns an answer that fails the checks.

The whole request finishes within about 24 seconds. Each answer shows which model wrote it. Output is capped at 2,000 tokens for proposals (Haiku 5.5 ran out at 800), 1,500 for the report digest and 1,500 for triage (Haiku 5.5 counts hidden reasoning in the cap).

- **Draft proposal** (Brickfields portal street panel). It sends the street's name, priority score, rank, estimated walkers, walking hotspots within 1 km, report counts by type, up to 10 report notes, the budget and Plans A to C with their costs. Bedrock returns an explanation, a comparison of the plans, a recommendation, steps and 3 KPIs. The result is shown as "AI draft for council review". It does not change scores, plans, budgets or report status. Each plan's cost and whether it fits the budget come from the app, not from the model. Lambda flags any date or duration the model adds that is not in the street data.
- **Check my report with AI** (resident report form). It sends the note, the street name and, if the resident added one, the photo; Lambda reads up to 20 existing reports on that street from DynamoDB (id and note only). Bedrock writes a one-sentence English summary, flags a likely duplicate, writes a short reply in Malay or English, and suggests a problem type, which the app shows only when it differs from the resident's choice. With a photo, the model also describes what the photo shows and, when there is a note, says whether the photo matches it; it uses the photo for the type, keywords and urgency, and can judge a report from the photo alone. The prompt tells it to describe only what is visible, never identify people, faces or number plates, and ignore text in the photo. If the check fails or times out, the report form still works with the type the resident chose. The same check runs again when the report is saved, so the council sees the photo finding in the planner.
- **AI sort: keywords and urgency** (Brickfields portal, Reports). The same triage also gives each report 3 to 5 English keywords and an urgency of low, medium or high, with a one-sentence reason, judged only from the note: *high* when the note describes a present danger of injury, *medium* when walking is unsafe or very hard, *low* for comfort issues or vague notes. New reports are sorted when they are saved. In the planner, each report shows its urgency and keywords, and staff can sort by most urgent first and filter by keyword. Reports saved without a sort (the seeded concerns, or reports saved while the AI was down) show a **Sort N reports with AI** button: `POST /api/reports/{id}/triage` sorts one report and saves the result in DynamoDB, so each report is sorted at most once and everyone sees the same result. It does not change the report's status, reply or support. Reports without a note are not sorted. Residents see only the type and reply, as before. Urgency and keywords are AI suggestions, not checked on site.
- **Report digest** (Brickfields portal, Reports, open to anyone on the planner). `POST /api/ai/report-digest` takes no input: Lambda reads the newest 50 shared reports from DynamoDB itself and sends only each report's id, problem type, street, note (with emails, phone and IC numbers removed), date and support count. The browser cannot send its own text, so the endpoint cannot be used for anything else. Bedrock groups the reports into at most 6 patterns, each with a confidence and the ids of its source reports; Lambda drops any id that was not sent and any pattern left without a source. The prompt forbids assigning urgency, inferring causes, recommending fixes and ranking streets. The planner adds, for each pattern, the AI urgency of its source reports (counted by the app, not the model) and links each source report. The result is cached in the Reports table (item `cache#report-digest`, scope `cache`, hidden from the report routes) and reused until the reports change, and the route is throttled to 1 request per second (burst 2), which keeps the cost of an open button low. It is shown as "AI-generated … not an official update" and never changes a report.

Lambda accepts only listed fields, applies the 800-character note limit, removes email addresses, phone numbers and Malaysian IC numbers from notes, and checks the model's JSON before returning it. It does not log report text, prompts, photos or model output. Names and exact coordinates are not sent to the AI. A photo is sent only for report triage, after Lambda has removed its metadata (EXIF, including GPS position). The report digest and proposal drafts never receive photos. Proposal drafts are not stored; a draft lasts only until the panel closes.

## Guardrails (Amazon Bedrock Guardrails)

`infra/template.yaml` creates one guardrail. The Lambda applies it with the `ApplyGuardrail` API (`backend/ai/guardrails.mjs`), which also covers the CendekiAwan gateway path, because the gateway cannot carry a guardrail itself. It is off when `GUARDRAIL_ID` is not set, as in local runs.

| Policy | Applied to | When it triggers |
|---|---|---|
| Sensitive information (email, phone, card number, CVV, expiry, licence plate, password, PIN, and a custom Malaysian IC pattern) | Resident notes | The text is masked; the masked text is what is saved and sent to the AI. Names and addresses are not masked, because Brickfields street names are people's names. |
| Content filters (hate, insults, sexual, violence, misconduct) | Notes | The report is refused with a 422 so the resident can rewrite it. |
| Prompt attack | Notes | The report is saved, but the AI never sees it. Its triage is marked unavailable and `held`, so a person reads it. |
| Denied topics (politics, general chat, discounts and legal or financial advice) | Notes | Same as prompt attack. |
| Contextual grounding | Proposal drafts and report digests | The text is compared with the street or report data the model was given. By default a warning is added to the result; set `GuardrailGroundingMode=block` to reject it. |

The regex redaction in `core.mjs` still runs first (email, phone, IC, and now card numbers, also in street names and the report source), so Malaysian IC numbers and contact details are removed even if the guardrail is down. If a guardrail call fails, text carries on with the regex-redacted note. Logs record only the stage and policy names, never report text. CloudWatch alarms (to the `hush-alerts` SNS topic, optional `AlertEmail` parameter) cover guardrail failures, bursts of interventions and Lambda errors.

Guardrail definition changes need a new version: edit the `Description` of `GuardrailVersion` in the template. **Photos** are screened by Amazon Rekognition `DetectModerationLabels` (`backend/ai/moderation.mjs`), not by the guardrail, because ap-southeast-5 has no image filters and `ApplyGuardrail` refuses image blocks. A photo that shows explicit content, nudity, violence, visually disturbing content, hate symbols or rude gestures (confidence 80 or more) is refused with a 422 and never stored. If Rekognition fails, the photo is refused too, so an unscreened photo is never stored. It is on through `PHOTO_MODERATION=on`, set in the template. It does not detect faces or number plates; the form still only asks residents to avoid them. **Unrelated photos** (a pet, a meme, a screenshot, food, a selfie) are refused too, with 422 `photo_unrelated` and nothing stored, in two layers:
1. Rekognition `DetectLabels`, run alongside moderation, refuses a photo whose labels include no street scene. The street-scene labels are listed in `STREET_LABELS` and also cover damage close-ups such as concrete, rubble and puddles. If this call fails, the photo is not refused for it; moderation still fails closed. Set `PHOTO_RELEVANCE=off` to switch this layer off.
2. The AI triage returns `photo_relevant`; "no" refuses the photo both on **Check my report with AI** and when the report is saved.

The resident app then shows the reason with a **Remove photo** button. A street photo that shows a different problem from the note is not refused; it is flagged as before.

**Tested on the sandbox account (16 Dec 2026)** with a throwaway guardrail built from the template's policies, since deleted: 29 live `ApplyGuardrail` cases, read with the real `readGuardrail` code.
- Passed as expected (27 of 29): normal Malay and English notes, a traffic near-miss, an angry but legitimate note, a note mentioning the council budget, street names that are people's names; hate, insults, sexual content, a violence threat and misconduct refused; English prompt attacks, weather, discount and politics held; IC (with and without dashes), card number and expiry, phone, email, password and PIN masked; grounded summary passed, invented facts and an irrelevant answer failed the grounding check.
- Rekognition passed all four real street photos in `hush/assets/plan-photos/`. A blocking photo was not tested live, only in unit tests.
- **Known gaps:** the prompt-attack filter missed a Malay attack, so `looksLikeInjection` in `core.mjs` catches common English and Malay phrases in the Lambda (the note is held, not refused). The denied topic did not catch "Can I sue the council for my fall"; such a note reaches the AI, whose prompt and JSON checks still limit what it can do. Both were found in testing and are not hidden by the unit tests.
- The PII policy only works with explicit `InputAction`/`InputEnabled`; with just `Action` it was silently skipped, which the template now avoids.
- CloudFormation creating the guardrail from the template is still untested until the first deploy.

## Shared reports (Amazon DynamoDB)

On the deployed site, resident reports are shared through CloudFront → API Gateway → Lambda → DynamoDB, so a report sent from a phone appears in the Brickfields portal on any other device.

- **Table** `Reports` (on-demand billing): partition key `id`, generated by the server. Indexes `by_road` (`road_name`, `created_at`) and `by_time` (all reports, newest first). Lambda may only use GetItem, PutItem, UpdateItem and Query on this table.
- **New report** (`POST /api/reports`, throttled to 2 per second, burst 5): same limits as the local version (Brickfields bounds, 800-character note). Lambda removes email addresses, phone numbers and Malaysian IC numbers from the note before saving, then runs AI triage against that street's existing reports in DynamoDB and saves the result (category, keywords, urgency and its reason, language, English summary, likely duplicate, reply, model). If the AI fails or takes over 15 seconds, the report is still saved with the resident's chosen type and triage marked unavailable. No names, contact details or IP addresses are stored.
- **Me too** (`POST /api/reports/{id}/me-too`): an atomic count, one per browser (a random browser id kept in localStorage and checked by DynamoDB).
- **Draft proposal** reads the street's report counts and notes from DynamoDB, not from the browser.
- **Photos** (optional, Take photo or Choose photo). The resident app shrinks a photo to at most 1,000 px and re-encodes it as JPEG under about 380 KB, then sends it with the report. Lambda accepts only JPEG, removes all metadata segments (EXIF, including GPS position, camera and time, and comments), stores it in a private S3 bucket (`PhotosBucket`, separate from the site bucket so deploys never delete photos) as `report-photos/<report id>.jpg`, and saves only that key in DynamoDB. CloudFront serves it at `/report-photos/<report id>.jpg` to the resident's report view and the planner. A photo attached to a report is sent with the note to the AI check and screened by Rekognition; proposal drafts and digests never use photos. The form asks residents to avoid faces and car plates, and its **How your report is used** notice says what is sent where.
- **Staff access code, not staff accounts.** Council staff change a report's status and reply with `PATCH /api/reports/{id}`, which needs the header `x-staff-code` to match the `STAFF_CODE` repository secret (passed to the stack as the `StaffCode` parameter). The planner asks for the code once and remembers it in that browser. With no code set, changes return 403. Wrong codes are limited to 20 an hour across the site and the route is throttled. For a pitch, the repository variable `STAFF_OPEN=on` lets anyone make staff changes with no code (the planner then never asks, and shows a red notice that editing is open); `/api/ai/health` reports `staff_editing: open_demo` while it is on. It only takes effect on a stack deployed with `DeployStage=demo`, the default; set the repository variable `DEPLOY_STAGE=production` and the Lambda ignores `STAFF_OPEN`, so open editing cannot be switched on there by mistake. The same check guards shared proposals. The code is one shared code, not per-person accounts, so it does not say who made a change; it is the simplest control that keeps residents out, and real staff accounts (for example Amazon Cognito) are the next step before a council uses it.
- **Seed data:** `hush/scripts/seed-reports.mjs` writes the seven seeded street concerns. The deploy workflow runs it only when the table is empty, and each write is conditional on the id, so a new sandbox gets the same starting data. Seeded concerns are sample planning activity, not verified field reports.

## Shared proposals and the implementation view

Pressing **Draft proposal** on a Brickfields street saves the AI draft as that street's shared proposal (DynamoDB, append-only versions; one proposal per street, and drafting again adds a version). Code finds the street's problems (stretches with little estimated shade, footpath damage from `broken` reports), places new trees and footpath repairs clear of buildings, crossings, roads and the walking line, and writes a problem-to-fix table for each. Council staff ask for changes in plain words in the same card. The AI returns item-level operations (move these trees to S3–S5, add two trees near the crossing, add a repair…). Code carries them out and shows a preview (items added, moved and removed, cost, shade before and after, new or resolved issues), and nothing is saved until staff accept it. Publishing is a separate step. The implementation view (`map-3d.html`, linked as **Implementation view** in the planner header) lists published proposals and shows any saved version in 3D. Existing trees are muted, and new trees carry a ring and a NEW tag. A Trees today / Trees grown switch shows the same trees at an assumed full size, with the shade before, after and after-grown for every hour. **Preview changes in 3D** shows the selected plan's trees on the street with two sliders, one for tree growth (the trees get bigger and shade more) and one for the time of day, over the whole 24 hours (the sun, the shadows and the darkness move, darkening toward dawn and night the way the home page map does). In the plan dialog, under the three plans, the selected plan is drawn on the street: **Check the shade, today and grown** (numbered trees, shade by hour, before / young / grown) and a **Plan sheet** blueprint, using the same placement code a saved proposal uses. **Plan sheet** (`plan-sheet.html`, linked from the proposal card, the version history, the implementation view and the plan dialog) turns a saved version into a printable plan: a key plan, enlarged details with distances, a schedule, the walkway shade today and grown, and a title block, as a blueprint. Before/After toggles a damaged footpath to a repaired one, and screens wider than 768 px add a side-by-side swipe. A "What changes after" panel lists the benefits with what each is based on. Details, limits and the test report: [Evidence/proposals-and-3d.md](Evidence/proposals-and-3d.md).

## Deploy to AWS

`infra/template.yaml` (AWS SAM) creates a private S3 bucket behind CloudFront for the site and another for report photos, an HTTP API with throttling (5 requests per second, burst 10) and the Lambda function in `backend/ai/`. The Lambda role may only call the CendekiAwan gateway (`execute-api:Invoke` on its `/prod/*/v1/*` routes), the Claude Haiku 4.5 inference profile and model, and `bedrock:ApplyGuardrail` on this stack's guardrail. After pulling the guardrail change, redeploy `infra/bootstrap.yaml` once with your own sign-in so the deploy role may manage guardrails, alarms and the SNS topic. `infra/bootstrap.yaml` creates the GitHub OIDC provider and the deploy role once; deploy it with your own sign-in after a new sandbox lease. `.github/workflows/deploy.yml` runs on every push to `main`: it runs the tests, assumes the deploy role through GitHub OIDC, deploys the stack in `ap-southeast-5`, uploads `hush/` to S3 with `Cache-Control: no-cache` (browsers check for a newer copy on each visit, so a deploy shows without a hard refresh) and clears the CloudFront cache. No AWS keys are stored in GitHub. The role ARN is the repository variable `AWS_DEPLOY_ROLE_ARN`.

Locally, `hush/config.js` keeps the AI features switched off (`aiApiBase: null`), and the buttons say AI is unavailable. To try them against the deployed API, set `aiApiBase` to the CloudFront URL in your local copy and don't commit that change. The API allows `http://127.0.0.1:8765` and `http://localhost:8765` for this.

### Redeploy

Push to `main` (or run the workflow by hand). Set the repository variable `ALERT_EMAIL` first (Settings, Secrets and variables, Actions, Variables), then click "Confirm subscription" in the first email from AWS Notifications. Without it the alarms have no one to email. CloudFormation cannot create a budget in `ap-southeast-5`, so create the monthly budget (USD 20, alerts at 50% and 75%) by hand in the Billing console; the stack creates the budget itself only in regions that support it. Optional variable `AI_DAILY_LIMIT` (default 400).

**Walking directions key (optional, not used by the resident app).** The Lambda still has `POST /api/directions`, which calls [openrouteservice](https://openrouteservice.org) for walking routes anywhere in the Klang Valley. The resident app no longer calls it: routes inside the Brickfields routing area come from the street graph in the browser, and routes outside it are not offered. The endpoint stays so a wider area can be added later; it answers 503 "not set up" until you add the repository secret `ORS_API_KEY` (passed to the stack as the `OrsApiKey` parameter, `NoEcho`, stored in the Lambda's environment). Optional variable `ORS_DAILY_LIMIT` (default 1,500).

### Roll back

Every deploy publishes a numbered Lambda version behind the alias `live`, and the site files come from git, so there are two quick ways back:

1. **Whole app** (site and Lambda): Actions, "Deploy Hush to AWS", Run workflow on `main`, and set `ref` to the last good tag (for example `stable-2026-12-16`). Tag a good state with `git tag stable-YYYY-MM-DD && git push origin stable-YYYY-MM-DD`.
2. **Lambda only, in about a minute:** `aws lambda list-versions-by-function --function-name <function> --region ap-southeast-5`, then `aws lambda update-alias --function-name <function> --name live --function-version <older version>`. The function name is in the stack resources (`aws cloudformation describe-stack-resources --stack-name hush`).

### Limits and costs

| Control | Value |
|---|---|
| Monthly budget (AWS Budgets, `BudgetUsd`) | USD 20, email at 50% and 75% of actual spend, credits not netted off |
| AI calls per day, all routes (`AI_DAILY_LIMIT`) | 400, then 503 "The AI has reached its limit for today" (reports still save) |
| Tokens per answer | triage 1,500, digest 1,500, proposal 2,000, proposal change 1,500 (at most 12 operations) |
| `/api/directions` (`ORS_DAILY_LIMIT`, optional endpoint) | 1,500 uncached calls a day, then 503 "Walking directions have reached their limit for today"; cached answers do not count |
| API throttle | 5 requests per second, burst 10, lower on the AI and directions routes (directions: 1 per second, burst 3) |
| "Me too" | one per browser, 20 per report per hour |
| Note length | 800 characters, request body 440 KB |
| Log retention | 7 days; logs hold task, model, timing and policy names, never report text |

### Deploy role expiry

`infra/bootstrap.yaml` takes a required parameter `DeployRoleExpiry` (UTC time, for example `2026-12-31T23:59:59Z`). After that time GitHub can no longer assume the deploy role. When the event is over, delete the `hush-bootstrap` stack to remove the role and the OIDC provider.

## Run locally

```
cd hush
node serve.mjs . 8765
```

Then open `http://127.0.0.1:8765/v2-map.html`. Locally, reports and plans are kept in this browser's localStorage (`static-api.js`), and the AI buttons, AI sort and report digest are off. On the deployed site `config.js` sets `aiApiBase`, and `static-api.js` then sends `/api/ai/*` and `/api/reports*` to AWS. Locally, plans and the budget flow stay in the browser. On the deployed site a saved plan is also shared as a proposal.

To try the shared proposals, AI changes and the implementation view without AWS, run `node hush/scripts/dev-api.mjs` and open `http://127.0.0.1:8790/v2-map.html?portal=brickfields&street=Jalan%20Berhala` (or `Jalan%20Scott`). It runs the real Lambda handler with an in-memory table, seeds the app's street reports and two proposals through the real routes (Jalan Scott: little shade; Jalan Berhala: little shade and a reported damaged footpath), and uses a **scripted** stand-in for the model that only understands the example requests, so it tests the screens, not the AI. Run the tests with `node --test *.test.mjs` in `hush/` and `node --test backend/ai/*.test.mjs` from the repository root.

## License

Hush is distributed under the **PolyForm Noncommercial 1.0.0** license (`LICENSE.md`). It allows noncommercial use, including use by government institutions, charities and schools. Commercial use, such as selling Hush as SaaS, needs permission from the licensor. Map data © OpenStreetMap contributors, under the ODbL.
