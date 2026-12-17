// Where a plan's trees would stand on the street the planner has open, before anything is saved.
// It runs the same placement code the server runs when a plan is saved as a proposal (v2-plan-build.mjs),
// on the same street line, so the dialog shows the positions the saved proposal will carry.
import { buildPlan, OPTIONS } from './v2-plan-build.mjs';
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
//   { ok: false, reason: 'no-room' }  no spot passes the placement rules
//   { ok: true, plan, wanted, fits }  `fits` trees found room out of the `wanted` the option calls for
// `site` is the map data as siteFromMap() makes it. `reports` are left out: the three plans are tree plans.
export function planLayout(road, optionId, site, { budget = 15000 } = {}) {
  const option = OPTIONS[optionId];
  if (!option) throw Error(`Unknown plan ${optionId}`);
  const corridor = proposalCorridor(road).map(([lng, lat]) => [Number(lng.toFixed(6)), Number(lat.toFixed(6))]);
  if (corridor.length < 2 || !site) return { ok: false, reason: 'outside' };
  const plan = buildPlan({ street: road.name, road_id: String(road.id), corridor, option_id: optionId, budget_rm: Math.round(budget), report_ids: [] }, LAYOUT_ID, { site, reports: [] });
  if (!plan.trees.length) return { ok: false, reason: 'no-room' };
  return { ok: true, plan, wanted: option.trees, fits: plan.trees.length };
}
