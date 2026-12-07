# Hush (Cool Routes)

Hush helps Klang Valley councils see where walking is hottest and least safe, rank which streets to fix first within a budget, and hear from residents through a transit app they already use.

The pilot area is **Brickfields, Kuala Lumpur**, between KL Sentral and Little India. Hush is adapted from [Teduh](https://github.com/sazweena/teduh-demo) (Team Simelarps, Sime Darby Property University Hackathon 2026) and keeps its planner, budget and 3D features.

## Pages

| Page | What it does |
|---|---|
| `v2-map.html` | **Klang Valley portal** (default): the regional overview with MyJalan complaint pins. |
| `v2-map.html?portal=brickfields` | **Brickfields portal**: the street planner, with street priority by hour, sun shadows from real building heights, walking hotspots, budgets and proposed changes. Both portals keep the same toolbar (portal switch, 2.5D view, Proposed changes, Reports, Resident app). |
| `moovit-app.html` | Moovit-style resident app: nearby stations, street reports, and **Cooler walk to Little India** with a live walking figure (simulated, or your GPS). `?report=1` opens the report flow. |
| `map-3d.html` | 3D view of Brickfields buildings and proposed fixes. Opened from a saved plan on Jalan Tun Sambanthan. |
| `map.html` | Older 2D editor: trace a route on the walking graph and place proposed fixes. |

## Data and methods

**Map data.** `brickfields-map.json` is built from an OpenStreetMap extract (`data/osm-brickfields.json`, Overpass, bounding box 3.1215–3.1405 N, 101.6775–101.6955 E). It holds 2,134 ways, 1,221 building footprints, 127 mapped crossings, 151 mapped trees, 43 stops and stations and 507 named places. To refresh it, run:

```
node scripts/fetch-brickfields-osm.mjs data/osm-brickfields.json
node scripts/build-brickfields.mjs
```

**Building heights.** A building uses its OpenStreetMap `height` if it has one. Otherwise it uses `building:levels` × 3.2 m. Otherwise it uses a typical height for its type, such as 7 m for a house or 60 m for a hotel. Each building records which method was used (`heightSource`). Only 26 buildings have a mapped height and 145 have mapped levels, so most heights are estimates.

**Walking routes** (`brickfields-walk-routes.json`) run from KL Sentral (node 5391767170) to Little India (node 4327707896) over walkable OpenStreetMap ways.
- *Shortest route:* the fewest metres.
- *Hush shaded route:* each segment is weighted by estimated shade (covered walkways, mapped trees within 12 m, tall buildings beside the path) and by crossing type. Signalised and marked crossings are preferred over unmarked ones.
- Walking time assumes 80 m per minute. Turn instructions come from the street names and angles in the route.

**Live walk.** A flat heading-up map on the [OpenFreeMap](https://openfreemap.org/) Liberty style, like Google Maps walking navigation. If that style can't load, it falls back to OpenStreetMap tiles. A solid blue stick figure sits low on the screen and the map turns so the walking direction points up. The Normal Route / Shaded Route pill switches routes mid-walk, keeping your place.
- *Without GPS:* the avatar moves along the route at walking pace (80 m per minute).
- *GPS on* (locate button): the phone's position is snapped to the route. If it's more than 60 m away, the app tells the walker they're off the route.
- The camera is locked in first person behind the walker and turns with the route; only pinch zoom is free. The route not being walked shows in grey, and the walker is drawn above bridge, tree and place icons (a bridge icon fades while it is crossed).
- The map is recoloured to a Google Maps-like palette. It has no traffic colours, because Hush has no traffic data.
- Positions stay in the browser and are not sent anywhere.

**Estimates, not measurements.** Street priority, walker numbers, shade share, fix costs and impact are planning inputs. The seeded resident reports on six real Brickfields streets are sample activity. None of these have been checked on site.

**MyJalan layer** (`v2-myjalan.mjs`). The totals come from [KKR MyJalan statistics](https://www.kkr.gov.my/en/myjalan-complaint-statistics) for 1 Aug 2023 to 31 Oct 2026: 73,926 complaints in total, 68% referred to other agencies, and 96.82% of KKR-road complaints resolved. The 360 pin locations are generated to match those proportions, because KKR doesn't publish complaint coordinates.

**Moovit.** The resident app is a proposed partner integration, not an official Moovit product or API, and uses no Moovit logo or code. Station positions and line names come from OpenStreetMap. Line colours are approximate.

## Run locally

```
node serve.mjs . 8765
```

Then open `http://127.0.0.1:8765/v2-map.html`. Reports and plans are kept in this browser's localStorage (`static-api.js`). Run the tests with `node --test *.test.mjs`.

## Deploy

The app is static HTML, CSS and JavaScript with no build step. To deploy it with the [PartyRock → AWS with Kiro tutorial](https://docs.eliteacademy.id/tutorials/partyrock-to-aws-kiro/tutorial.html), upload this folder to S3 behind CloudFront. The app does not call Bedrock yet.

## License

Hush inherits the **PolyForm Noncommercial 1.0.0** license from Teduh (`LICENSE.md`). It allows noncommercial use, including use by government institutions, charities and schools. Commercial use, such as selling Hush as SaaS, needs permission from the Teduh licensor. Map data © OpenStreetMap contributors, under the ODbL.
