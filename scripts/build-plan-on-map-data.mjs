// Builds the data behind storyboard/plan-on-map.html and writes it into that file.
// Everything is computed by the app's own placement and shade code, not drawn by hand:
//   - where each plan's trees go: buildPlan() in backend/ai/intervention.mjs (findSpot in hush/v2-site.mjs),
//   - shade before and after: shadeAnalysis() in hush/v2-shade.mjs.
// Usage: node scripts/build-plan-on-map-data.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildPlan, validateCreate } from '../backend/ai/intervention.mjs';
import { proposalCorridor } from '../hush/v2-proposal-card.mjs';
import { siteFromMap, localSite, placeText, startText, spotProblem, SUMMARY_HOURS } from '../hush/v2-site.mjs';
import { shadeAnalysis, HOURS } from '../hush/v2-shade.mjs';
import { projector, sceneFromPlan, corridorGeometry, projectOnto, CROWN } from '../hush/v2-intervention.mjs';
import { fixedPlanOptions } from '../hush/v2-street-plan.mjs';

const here = path => fileURLToPath(new URL(path, import.meta.url));
const map = JSON.parse(readFileSync(here('../hush/brickfields-map.json')));
const site = siteFromMap(map);
// The longest stretch of the featured street (Jalan Tun Sambanthan) that has two heat problems.
const ROAD_ID = 'way/656394645';
const road = map.roads.find(item => item.id === ROAD_ID);
const corridor = proposalCorridor(road);
const local = localSite(site, corridor);
const { toXY } = projector(corridor[0]);
const geometry = corridorGeometry(corridor);
const r1 = value => Math.round(value * 10) / 10;
const pt = point => point.map(r1);
const CONTEXT_M = 110;

function distToSegment([px, py], [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay;
  const t = dx || dy ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy))) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}
const distToLine = (p, line) => line.slice(1).reduce((best, q, i) => Math.min(best, distToSegment(p, line[i], q)), Infinity);
const nearLine = (points, limit = CONTEXT_M) => points.some(p => distToLine(p, geometry.points) < limit);

const buildings = local.buildings.map(item => ({ ring: item.coordinates.map(toXY), h: item.height || 10, name: item.name || '' }))
  .filter(item => nearLine(item.ring)).map(item => ({ ring: item.ring.map(pt), h: item.h, ...(item.name ? { name: item.name } : {}) }));
const trees = local.mappedTrees.map(toXY).filter(p => nearLine([p])).map(pt);
const crossings = local.crossings.map(toXY).filter(p => nearLine([p])).map(pt);
// Every other mapped way near the street, for the picture. `w` is 1 for ways the app treats as walkable; the
// placement code only keeps clear of the ways with w = 0 (`otherRoads`).
const otherRoads = map.roads.filter(item => item.id !== ROAD_ID).map(item => ({ k: item.kind, w: item.walkable ? 1 : 0, pts: item.coordinates.map(toXY) }))
  .filter(item => nearLine(item.pts)).map(item => ({ k: item.k, w: item.w, pts: item.pts.map(pt) }));

const request = optionId => validateCreate({ street: road.name, road_id: road.id, corridor, option_id: optionId, budget_rm: 15000 });
const plans = Object.fromEntries(['a', 'b', 'c'].map(id => [id, buildPlan(request(id), `plan-${id}`, { site })]));
// Plan C with every tree on the other side of the walking line. The placement code always tries the left side of the
// walking direction first, so this shows what that choice costs or gains. Positions are checked by the same spot rules.
const flipped = { ...plans.c, trees: plans.c.trees.map(tree => ({ ...tree, offset_m: -tree.offset_m })) };
const refused = flipped.trees.map(tree => spotProblem({ ...flipped, trees: [] }, local, { kind: 'tree', along: tree.along, offset_m: tree.offset_m, maturity: 'young' })).filter(Boolean);
if (refused.length) throw Error(`Flipped Plan C breaks the spot rules: ${refused.join(', ')}`);
const shadePlans = { ...plans, cflip: flipped };
const withMaturity = (plan, maturity) => ({ ...plan, trees: plan.trees.map(tree => ({ ...tree, maturity })) });

const shadeInput = (plan, hour, scenario) => ({ plan, buildings: local.buildings, mappedTrees: local.mappedTrees, hour, scenario });
const flags = result => result.samples.map(sample => sample.shaded ? 1 : 0).join('');
const ring = shape => shape.ring.map(toXY).map(pt);

const hours = HOURS.filter(hour => shadeAnalysis(shadeInput(plans.a, hour, 'existing')).percent !== null);
const samplePoints = (() => {
  const count = Math.max(2, Math.floor(geometry.total / 2));
  const first = shadeAnalysis(shadeInput(plans.a, 12, 'existing'));
  return first.samples.map(sample => pt(toXY(sample.coordinates))).length === count + 1 ? first.samples.map(sample => pt(toXY(sample.coordinates))) : null;
})();

const existing = {};
for (const hour of hours) {
  const result = shadeAnalysis(shadeInput(plans.a, hour, 'existing'));
  existing[hour] = { pct: result.percent, flags: flags(result), sun: { alt: r1(result.sun.altitude), az: r1(result.sun.azimuth) },
    shapes: result.shapes.map(shape => ({ t: shape.type === 'building' ? 'b' : 'e', ring: ring(shape) })) };
}

const variants = { a: ['young', 'mature'], b: ['young'], c: ['young', 'mature'], cflip: ['young', 'mature'] };
const shade = {};
for (const [id, list] of Object.entries(variants)) {
  shade[id] = {};
  for (const maturity of list) {
    const plan = withMaturity(shadePlans[id], maturity);
    shade[id][maturity] = Object.fromEntries(hours.map(hour => {
      const result = shadeAnalysis(shadeInput(plan, hour, 'proposed'));
      return [hour, { pct: result.percent, flags: flags(result),
        shapes: result.shapes.filter(shape => shape.type.startsWith('proposed')).map(shape => ({ t: 't', id: shape.id, ring: ring(shape) })) }];
    }));
  }
}

// Where "Preview changes in 3D" puts the same items today: evenly spaced on a straight line from the first to the
// last point of the road, nudged .00007 degrees north (hush/map-3d.js, refreshRecords). Checked here by the app's own
// spot rules so the storyboard can say how many of those positions the placement code would refuse.
const preview = (() => {
  const start = road.coordinates[0], end = road.coordinates.at(-1);
  const along = (fraction, north = 0) => [start[0] + (end[0] - start[0]) * fraction, start[1] + (end[1] - start[1]) * fraction + north];
  const empty = { corridor, trees: [] };
  const check = (kind, lngLat, extra = {}) => {
    const spot = projectOnto(corridor, lngLat);
    const reason = spotProblem(empty, local, { kind, along: spot.along, offset_m: spot.offset_m, ...extra });
    return { x: r1(toXY(lngLat)[0]), y: r1(toXY(lngLat)[1]), reason, from_walkway_m: r1(spot.distance_m) };
  };
  return Object.fromEntries(fixedPlanOptions.map(option => {
    const treeCount = option.items.find(item => item.id === 'trees')?.count || 0;
    return [option.id, {
      trees: Array.from({ length: treeCount }, (_, i) => check('tree', along((i + 1) / (treeCount + 1), .00007), { maturity: 'young' })),
    }];
  }));
})();

// How many named walkable streets in the map cannot take every tree of Plan C, and one example.
const coverage = (() => {
  const rows = [];
  for (const item of map.roads.filter(item => item.walkable && item.name !== 'Unnamed mapped way')) {
    try { // ways the app would refuse (outside the pilot area, too many points) are left out
      const itemCorridor = proposalCorridor(item);
      const fit = buildPlan(validateCreate({ street: item.name, road_id: item.id, corridor: itemCorridor, option_id: 'c', budget_rm: 15000 }), 'cover', { site });
      rows.push({ name: item.name, length_m: Math.round(corridorGeometry(itemCorridor).total), trees: fit.trees.length, cost_rm: fit.cost_rm });
    } catch { /* skipped */ }
  }
  const short = rows.filter(row => row.trees < 8);
  const example = short.filter(row => row.trees > 0 && row.length_m > 30).sort((x, y) => y.length_m - x.length_m)[0] || null;
  return { named_walkable: rows.length, short_for_c: short.length, none_fit: short.filter(row => row.trees === 0).length, example };
})();
const out = {
  street: { name: road.name, id: road.id, length_m: Math.round(geometry.total), walkway: geometry.points.map(pt),
    startText: startText(plans.c), samples: samplePoints },
  clearances_m: { crossing: 6, road: 2.5, existing_tree: 4, new_tree: 6, walking_line: 2 },
  crown: CROWN, coverage,
  context: { buildings, trees, crossings, roads: otherRoads },
  problems: plans.c.problems.map(problem => ({ id: problem.id, from_m: problem.from_m, to_m: problem.to_m, shade_now: problem.evidence.shade_now })),
  today_preview: preview,
  summary_hours: SUMMARY_HOURS, hours, existing, shade,
  plans: Object.fromEntries([...fixedPlanOptions.map(option => [option.id, option, plans[option.id]]), ['cflip', fixedPlanOptions[2], flipped]].map(entry => {
    const [id, option, plan] = entry.length === 3 ? entry : [entry[0], entry[1], plans[entry[0]]];
    const scene = sceneFromPlan(plan);
    const treeOf = tree => plan.trees.find(item => item.id === tree.id);
    return [id, { label: option.label, title: option.title, timing: option.timing, cost_rm: plan.cost_rm, plan_cost_matches_card: plan.cost_rm === option.cost,
      summary: option.summary, pros: option.pros, cons: option.cons,
      items: option.items.map(item => ({ id: item.id, title: item.title, cost: item.cost, detail: item.detail })),
      mix: (option.items.find(item => item.id === 'trees')?.mix || []).map(tree => ({ name: tree.name, scientific: tree.scientific, count: tree.count, role: tree.role })),
      lines: plan.cost_breakdown,
      trees: scene.trees.map(tree => ({ id: tree.id, x: r1(tree.xy[0]), y: r1(tree.xy[1]), species: tree.species, along: treeOf(tree).along,
        offset_m: tree.offset_m, place: placeText(plan, treeOf(tree)), problem: treeOf(tree).addresses[0] || null })) }];
  })),
};

const json = JSON.stringify(out);
const file = here('../storyboard/plan-on-map.html');
const html = readFileSync(file, 'utf8');
const start = '/*PLAN_DATA_START*/', end = '/*PLAN_DATA_END*/';
if (!html.includes(start) || !html.includes(end)) throw Error('Markers missing in storyboard/plan-on-map.html');
const next = html.slice(0, html.indexOf(start) + start.length) + `const PLAN_DATA = ${json};` + html.slice(html.indexOf(end));
writeFileSync(file, next);
console.log(`Wrote ${(json.length / 1024).toFixed(0)} KB: ${buildings.length} buildings, ${trees.length} mapped trees, ${crossings.length} crossings, ${otherRoads.length} other ways, hours ${hours.join(',')}`);
for (const [id, plan] of Object.entries(out.plans)) console.log(id, `RM${plan.cost_rm}`, `${plan.trees.length} trees`, plan.plan_cost_matches_card ? '' : 'COST MISMATCH');
