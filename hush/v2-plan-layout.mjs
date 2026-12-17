// Where a plan's trees would stand on the street the planner has open, before anything is saved.
// It runs the same placement code the server runs when a plan is saved as a proposal (v2-plan-build.mjs),
// on the same street line, so the dialog shows the positions the saved proposal will carry.
import { buildPlan, OPTIONS, optionFor } from './v2-plan-build.mjs';
// The pilot area. A street needs at least two points inside it to be planned.
export const PILOT_BOUNDS = { west: 101.6775, east: 101.6955, south: 3.1215, north: 3.1405 };
// The street line sent with a proposal: inside the pilot area, at most 300 points.
export function proposalCorridor(road) {
  const inside = road.coordinates.filter(([lng, lat]) => lng >= PILOT_BOUNDS.west && lng <= PILOT_BOUNDS.east && lat >= PILOT_BOUNDS.south && lat <= PILOT_BOUNDS.north);
  const step = Math.max(1, Math.ceil(inside.length / 300));
  return inside.filter((_, index) => index % step === 0 || index === inside.length - 1);
}
const LAYOUT_ID = 'prop-00000000-0000-0000-0000-000000000000';
// The plan for one option on one street, or why there is none.
//   { ok: false, reason: 'outside' }  the street is not in the pilot area (fewer than two points inside it)
//   { ok: false, reason: 'no-room' }  nothing the option calls for can be placed on this street
//   { ok: true, plan, wanted, fits, shelters, walkway_m, unplaced }
//       `fits` trees found room out of the `wanted` the option calls for; `shelters` and `walkway_m` say the same for bus stop
//       shelters and metres of covered walkway ({ wanted, fits }); `unplaced` lists what could not be placed and why.
// `site` is the map data as siteFromMap() makes it. `reports` are left out: the three plans are trees, a covered walkway and a bus stop shelter.
export function planLayout(road, optionId, site, { budget = 15000, builds } = {}) {
  if (!OPTIONS[optionId]) throw Error(`Unknown plan ${optionId}`);
  const option = optionFor(optionId, builds);
  const corridor = proposalCorridor(road).map(([lng, lat]) => [Number(lng.toFixed(6)), Number(lat.toFixed(6))]);
  if (corridor.length < 2 || !site) return { ok: false, reason: 'outside' };
  const plan = buildPlan({ street: road.name, road_id: String(road.id), corridor, option_id: optionId, builds, budget_rm: Math.round(budget), report_ids: [] }, LAYOUT_ID, { site, reports: [] });
  const roofed = (plan.walkways || []).reduce((sum, item) => sum + Math.abs(item.to_m - item.from_m), 0);
  if (!plan.trees.length && !plan.shelters.length && !roofed) return { ok: false, reason: 'no-room' };
  return { ok: true, plan, wanted: option.trees, fits: plan.trees.length,
    shelters: { wanted: option.shelters || 0, fits: plan.shelters.length }, walkway_m: { wanted: option.walkway_m || 0, fits: Math.round(roofed) },
    unplaced: plan.unplaced || [] };
}
// What a street cannot take of the plan the card is priced for, in words: `parts` ("5 of the 8 trees", "no bus stop shelter") and
// `reasons` (why a shelter or a walkway was left out). Both are empty when everything fits.
export function shortfall(layout) {
  const parts = [layout.fits < layout.wanted && `${layout.fits} of the ${layout.wanted} trees`,
    layout.walkway_m.fits < layout.walkway_m.wanted && `${layout.walkway_m.fits} m of the ${layout.walkway_m.wanted} m covered walkway`,
    layout.shelters.fits < layout.shelters.wanted && 'no bus stop shelter'].filter(Boolean);
  // A partly placed walkway is already counted in `parts`; its own reason would only repeat it.
  const reasons = layout.unplaced.filter(item => item.kind === 'shelter' || !/^Only /.test(item.reason)).map(item => item.reason);
  return { parts, reasons, text: parts.join(', ').replace(/, ([^,]*)$/, ' and $1') };
}
