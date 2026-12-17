// How a plan is made and priced: unit prices, the three plan options, where trees go, and the cost lines.
// Pure functions shared by the browser (so the planner can show where a plan's trees would stand) and the
// Lambda (which saves it): a copy is kept in backend/ai/geo/, checked by a test. A plan keeps positions along
// the street, not map coordinates: each tree has `along` (0 to 1 along the walkway line) and `offset_m`
// (metres to the side of it; positive is left). Repairs keep `from_m` and `to_m` (metres from the start).
import { corridorGeometry } from './v2-intervention.mjs';
import { detectProblems, findSpot, segmentsOf, shadeTable, localSite } from './v2-site.mjs';
// Allowances from README.md (planning figures, not quotations). The tree figure equals
// hush/v2-street-plan.mjs; a test in hush/ fails if they drift apart. The footpath repair rate is an
// ASSUMED rate (no council rate is available): replace it with the council's rate.
export const UNIT = { tree_rm: 500, path_repair_rm_per_m2: 150 };
export const OPTIONS = {
  a: { label: 'Plan A', trees: 2 },
  b: { label: 'Plan B', trees: 4 },
  c: { label: 'Plan C', trees: 8 },
};
export const SPECIES = ['Bunga Tanjung', 'Bunga Tanjung', 'Kayu Manis hutan', 'Bungor Raya'];
export const DEFAULT_OFFSET_M = 3;
export const TREE_SPACING_M = 6;
export const REPAIR_WIDTH_M = 2;
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
export const corridorLength = corridor => corridorGeometry(corridor).total;
const repairLength = repair => Math.abs(repair.to_m - repair.from_m);

export function costOf(plan) {
  const trees = plan.trees.length, repairs = plan.repairs || [];
  const lines = [];
  if (trees) lines.push({ item: plural(trees, 'street tree'), cost_rm: trees * UNIT.tree_rm });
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
  return { ...plan, trees: plan.trees.map(tree => ({ ...tree, addresses: link(tree) })) };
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

// A new plan for a street. `site` is the map data, `reports` the street's shared reports.
export function buildPlan(request, proposalId, { site, reports = [] } = {}) {
  const option = OPTIONS[request.option_id];
  const local = localSite(site, request.corridor);
  let plan = {
    proposal_id: proposalId, street: request.street, road_id: request.road_id, corridor: request.corridor,
    option_id: request.option_id, report_ids: request.report_ids,
    trees: [], repairs: [], problems: [],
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
  return finish(plan);
}

