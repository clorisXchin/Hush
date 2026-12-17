// How a plan is made and priced: unit prices, the three plan options, where trees go, and the cost lines.
// Pure functions shared by the browser (so the planner can show where a plan's trees would stand) and the
// Lambda (which saves it): a copy is kept in backend/ai/geo/, checked by a test. A plan keeps positions along
// the street, not map coordinates: each tree has `along` (0 to 1 along the walkway line) and `offset_m`
// (metres to the side of it; positive is left). Repairs keep `from_m` and `to_m` (metres from the start).
import { corridorGeometry, WALKWAY } from './v2-intervention.mjs';
import { detectProblems, findSpot, findShelterSpot, findWalkway, segmentsOf, shadeTable, localSite } from './v2-site.mjs';
// Allowances from README.md (planning figures, not quotations). The figures equal hush/v2-street-plan.mjs; a test in hush/ fails if
// they drift apart. The footpath repair, bus stop shelter and covered walkway rates are ASSUMED rates (no council rate is
// available; README.md says where each comes from): replace them with the council's rates.
export const UNIT = { tree_rm: 500, shelter_rm: 20000, walkway_rm_per_m: 2500, path_repair_rm_per_m2: 150 };
// What each plan calls for: new trees, bus stop shelters and metres of covered walkway. Each plan holds the one before it.
export const OPTIONS = {
  a: { label: 'Plan A', trees: 2, shelters: 0, walkway_m: 6 },
  b: { label: 'Plan B', trees: 4, shelters: 1, walkway_m: 12 },
  c: { label: 'Plan C', trees: 8, shelters: 1, walkway_m: 24 },
};
// What a plan can build. The user picks any of these, alone or together; a plan then keeps only those parts of its option.
export const BUILDS = ['trees', 'walkway', 'shelter'];
export const BUILD_LABELS = { trees: 'Trees', walkway: 'Covered walkway', shelter: 'Bus stop shelter' };
// The chosen builds in a fixed order, or all three when none (or nothing valid) is given.
export function cleanBuilds(list) {
  const picked = BUILDS.filter(kind => Array.isArray(list) && list.includes(kind));
  return picked.length ? picked : [...BUILDS];
}
// An option with the builds the user did not pick set to zero.
export function optionFor(optionId, builds) {
  const option = OPTIONS[optionId];
  if (!option) return option;
  const picked = cleanBuilds(builds);
  return { ...option, trees: picked.includes('trees') ? option.trees : 0, shelters: picked.includes('shelter') ? option.shelters : 0,
    walkway_m: picked.includes('walkway') ? option.walkway_m : 0 };
}
export const SPECIES = ['Bunga Tanjung', 'Bunga Tanjung', 'Kayu Manis hutan', 'Bungor Raya'];
export const DEFAULT_OFFSET_M = 3;
export const TREE_SPACING_M = 6;
export const REPAIR_WIDTH_M = 2;
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
export const corridorLength = corridor => corridorGeometry(corridor).total;
const repairLength = repair => Math.abs(repair.to_m - repair.from_m);

export function costOf(plan) {
  const trees = plan.trees.length, repairs = plan.repairs || [], shelters = plan.shelters || [], walkways = plan.walkways || [];
  const lines = [];
  if (trees) lines.push({ item: plural(trees, 'street tree'), cost_rm: trees * UNIT.tree_rm });
  for (const shelter of shelters) lines.push({ item: `Bus stop shelter ${shelter.id} (assumed RM${UNIT.shelter_rm.toLocaleString('en-MY')})`, cost_rm: UNIT.shelter_rm });
  for (const walkway of walkways) lines.push({ item: `Covered walkway ${walkway.id}: ${Math.round(repairLength(walkway))} m (assumed RM${UNIT.walkway_rm_per_m.toLocaleString('en-MY')}/m)`,
    cost_rm: Math.round(repairLength(walkway) * UNIT.walkway_rm_per_m) });
  for (const repair of repairs) {
    const area = repairLength(repair) * (repair.width_m || REPAIR_WIDTH_M);
    lines.push({ item: `Footpath repair ${repair.id}: ${Math.round(repairLength(repair))} m (assumed RM${UNIT.path_repair_rm_per_m2}/m²)`,
      cost_rm: Math.round(area * UNIT.path_repair_rm_per_m2) });
  }
  return { lines, total_rm: lines.reduce((sum, line) => sum + line.cost_rm, 0) };
}

// Which problem each item helps: trees help the heat problem whose stretch they stand in;
// repairs keep the problem they were made for. Worked out by code after every change.
export function linkProblems(plan) {
  const total = corridorLength(plan.corridor) || 1;
  const heat = (plan.problems || []).filter(problem => problem.type === 'heat');
  const link = item => heat.filter(problem => item.along * total >= problem.from_m - 5 && item.along * total <= problem.to_m + 5).map(problem => problem.id);
  // A covered walkway helps every heat problem whose stretch it overlaps.
  const roofs = walkway => heat.filter(problem => walkway.from_m < problem.to_m && walkway.to_m > problem.from_m).map(problem => problem.id);
  return { ...plan, trees: plan.trees.map(tree => ({ ...tree, addresses: link(tree) })),
    ...(plan.walkways ? { walkways: plan.walkways.map(walkway => ({ ...walkway, addresses: roofs(walkway) })) } : {}) };
}

export function finish(plan) {
  // Versions saved while shade sails existed carry a `sails` list; it is dropped here and never read.
  const { sails: _dropped, ...current } = plan;
  const linked = linkProblems(current);
  const cost = costOf(linked);
  return { ...linked, cost_breakdown: cost.lines, cost_rm: cost.total_rm };
}

export const nextId = (items, prefix) => `${prefix}${Math.max(0, ...items.map(item => Number(String(item.id).slice(prefix.length)) || 0)) + 1}`;

// Places `count` trees, worst-shaded segments of the heat problems first, then anywhere.
export function placeMany(plan, site, count, segments, options = {}) {
  const heat = new Set((plan.problems || []).filter(problem => problem.type === 'heat').flatMap(problem => problem.segment_ids));
  const byShade = (a, b) => (a.shade_now_avg ?? 100) - (b.shade_now_avg ?? 100);
  // Stretches short of shade first (spread across them, least shade first), the rest only when they are full.
  const first = segments.filter(segment => heat.has(segment.id)).sort(byShade);
  const rest = segments.filter(segment => !heat.has(segment.id)).sort(byShade);
  let next = plan;
  const skipped = [];
  for (let n = 0; n < count; n++) {
    let placed = false;
    const order = first.length ? [...first.slice(n % first.length), ...first.slice(0, n % first.length), ...rest] : rest;
    for (let pass = 0; pass < order.length && !placed; pass++) {
      const segment = order[pass];
      const spot = findSpot(next, site, { from_along: segment.from_along, to_along: segment.to_along, maturity: options.maturity });
      if (spot.reason) continue;
      next = addItem(next, spot, options);
      placed = true;
    }
    if (!placed) { skipped.push('No room for another tree on this street.'); break; }
  }
  return { plan: next, skipped };
}

export function addItem(plan, spot, { maturity = 'young' } = {}) {
  const id = nextId(plan.trees, 't');
  const species = SPECIES[(Number(id.slice(1)) - 1) % SPECIES.length];
  return { ...plan, trees: [...plan.trees, { id, along: spot.along, offset_m: spot.offset_m, species, maturity }] };
}

export function repairFor(plan, problem) {
  return { id: nextId(plan.repairs || [], 'r'), from_m: problem.from_m, to_m: problem.to_m, width_m: REPAIR_WIDTH_M, addresses: [problem.id] };
}

export function addShelter(plan, spot) {
  const id = nextId(plan.shelters || [], 'b');
  return { ...plan, shelters: [...(plan.shelters || []), { id, along: spot.along, offset_m: spot.offset_m, stop_id: spot.stop_id, stop_name: spot.stop_name }] };
}
export function addWalkway(plan, range) {
  const id = nextId(plan.walkways || [], 'w');
  return { ...plan, walkways: [...(plan.walkways || []), { id, from_m: range.from_m, to_m: range.to_m, width_m: WALKWAY.width_m, addresses: [] }] };
}
// A new plan for a street. `site` is the map data, `reports` the street's shared reports.
export function buildPlan(request, proposalId, { site, reports = [] } = {}) {
  const option = optionFor(request.option_id, request.builds);
  const local = localSite(site, request.corridor);
  let plan = {
    proposal_id: proposalId, street: request.street, road_id: request.road_id, corridor: request.corridor,
    option_id: request.option_id, report_ids: request.report_ids,
    trees: [], repairs: [], shelters: [], walkways: [], unplaced: [], problems: [],
    budget_rm: request.budget_rm,
    // Left for the council, as the proposal draft already says.
    timeline_months: null, priority_area: null, accessibility_notes: [],
    draft: request.draft ?? null, walkers_day_estimate: request.walkers_day_estimate ?? null,
  };
  const table = shadeTable(plan, local);
  plan.problems = detectProblems(plan, local, reports, table);
  for (const problem of plan.problems.filter(item => item.type === 'broken_path')) plan.repairs = [...plan.repairs, repairFor(plan, problem)];
  const segments = segmentsOf(plan, local, table);
  plan = placeMany(plan, local, option.trees, segments, { maturity: 'young' }).plan;
  // Then the bus stop shelter (at a mapped stop with no mapped shelter) and the covered walkway (on the sunniest stretch, near the
  // shelter where several are about as sunny). What does not fit on this street is listed in `unplaced`, with the reason.
  for (let n = 0; n < (option.shelters || 0); n++) {
    const spot = findShelterSpot(plan, local, segments);
    if (spot.reason) { plan = { ...plan, unplaced: [...plan.unplaced, { kind: 'shelter', reason: spot.reason }] }; break; }
    plan = addShelter(plan, spot);
  }
  if (option.walkway_m) {
    const anchor = plan.shelters[0] ? plan.shelters[0].along * corridorLength(plan.corridor) : null;
    const range = findWalkway(plan, table, option.walkway_m, anchor, local);
    if (range.reason) plan = { ...plan, unplaced: [...plan.unplaced, { kind: 'walkway', reason: range.reason }] };
    else {
      plan = addWalkway(plan, range);
      if (range.length_m < option.walkway_m) plan = { ...plan, unplaced: [...plan.unplaced, { kind: 'walkway', reason: `Only ${range.length_m} m of the ${option.walkway_m} m fit: the street is ${Math.round(corridorLength(plan.corridor))} m long.` }] };
    }
  }
  return finish(plan);
}

