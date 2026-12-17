import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pointAlong, sceneFromPlan, corridorGeometry } from './v2-intervention.mjs';
import { shadeAnalysis, shadeByHour, findConflicts, HOURS } from './v2-shade.mjs';
import { fixedPlanOptions } from './v2-street-plan.mjs';
// The backend rules are pure, so the same file that saves proposals is used to build the test plans.
import { buildPlan, validateCreate, validatePatch, applyPatch, UNIT, OPTIONS } from '../backend/ai/intervention.mjs';
import { siteFromMap } from './v2-site.mjs';

const map = JSON.parse(readFileSync(new URL('./brickfields-map.json', import.meta.url)));
const CORRIDOR = [[101.685, 3.130], [101.690, 3.130]];
// The made-up street has nothing around it; the real-street test uses the Brickfields map.
const EMPTY = { buildings: [], mappedTrees: [], crossings: [], otherRoads: [] };
// A bus stop with no mapped shelter beside the middle of the made-up street, so every plan can place everything it calls for.
const WITH_STOP = { ...EMPTY, stops: [{ id: 'node/1', name: 'Test stop', coordinates: [101.6875, 3.13004], shelter: 'no' }] };
const plan = (extra = {}, corridor = CORRIDOR, option = 'c', site = EMPTY) =>
  buildPlan(validateCreate({ street: 'Test', road_id: 'x', corridor, option_id: option, budget_rm: 15000, ...extra }), 'prop-00000000-0000-0000-0000-000000000000', { site, reports: [] });
// Old whole-plan changes, read as operations as the server does.
const change = (base, raw) => applyPatch(base, validatePatch(raw, base).patch, EMPTY).plan;

test('the backend prices and plan options equal the planner packages', () => {
  for (const option of fixedPlanOptions) {
    const rules = OPTIONS[option.id];
    assert.equal(rules.label, option.label);
    const trees = option.items.find(item => item.id === 'trees');
    assert.equal(rules.trees, trees?.count ?? 0);
    assert.equal(rules.walkway_m, option.items.find(item => item.id === 'walkway')?.length_m ?? 0);
    assert.equal(rules.shelters, option.items.some(item => item.id === 'shelter') ? 1 : 0);
    assert.deepEqual(option.items.map(item => item.id), ['trees', 'walkway', ...(rules.shelters ? ['shelter'] : [])]);
    const saved = plan({}, CORRIDOR, option.id, WITH_STOP);
    assert.equal(saved.cost_rm, option.cost, option.id);
    assert.deepEqual([saved.trees.length, saved.shelters.length, saved.walkways.reduce((sum, item) => sum + item.to_m - item.from_m, 0)], [rules.trees, rules.shelters, rules.walkway_m]);
  }
  assert.deepEqual([UNIT.tree_rm, UNIT.shelter_rm, UNIT.walkway_rm_per_m], [500, 20000, 2500]);
  // Without a bus stop the shelter is left out, and the plan costs and says so.
  const noStop = plan({}, CORRIDOR, 'b');
  assert.deepEqual([noStop.shelters.length, noStop.cost_rm, noStop.unplaced.map(item => item.kind)], [0, 32000, ['shelter']]);
  // A stop that already has a mapped shelter is not given another.
  assert.equal(plan({}, CORRIDOR, 'b', { ...EMPTY, stops: [{ ...WITH_STOP.stops[0], shelter: 'yes' }] }).shelters.length, 0);
});

test('points along a street keep their order and sit to the side by the offset', () => {
  const centre = pointAlong(CORRIDOR, .5, 0), left = pointAlong(CORRIDOR, .5, 3);
  assert.ok(Math.abs(centre.coordinates[0] - 101.6875) < 1e-6);
  assert.ok(Math.abs((left.coordinates[1] - centre.coordinates[1]) * 110574 - 3) < .05);
  assert.ok(pointAlong(CORRIDOR, .2).coordinates[0] < pointAlong(CORRIDOR, .8).coordinates[0]);
  assert.ok(corridorGeometry(CORRIDOR).total > 500);
});

test('the scene has exactly the trees of the plan, so 12 trees draw 12 trees', () => {
  assert.equal(sceneFromPlan(plan()).trees.length, 8);
  assert.equal(sceneFromPlan(plan()).sails, undefined);
  const twelve = change(plan(), { tree_count: 12 });
  assert.equal(sceneFromPlan(twelve).trees.length, 12);
  assert.equal(sceneFromPlan(change(twelve, { tree_count: 3 })).trees.length, 3);
});

test('proposed shade is never lower than existing and grows with more mature trees', () => {
  const base = plan({}, CORRIDOR, 'a');
  const existing = shadeAnalysis({ plan: base, hour: 12, scenario: 'existing' }).percent;
  const proposed = shadeAnalysis({ plan: base, hour: 12, scenario: 'proposed' }).percent;
  const many = shadeAnalysis({ plan: change(base, { tree_count: 30, tree_maturity: 'mature' }), hour: 12, scenario: 'proposed' }).percent;
  assert.equal(existing, 0);
  assert.ok(proposed >= existing);
  assert.ok(many > proposed, `${many} > ${proposed}`);
});

test('a building shadow shades the walkway, and grown trees shade it more than young ones', () => {
  const mid = pointAlong(CORRIDOR, .5, 0).coordinates;
  // A tall block just east of the walkway: the morning sun is in the east, so its shadow falls across the street to the west.
  const block = { id: 'b', height: 40, coordinates: [[mid[0] + .00005, mid[1] - .00004], [mid[0] + .00015, mid[1] - .00004], [mid[0] + .00015, mid[1] + .00004], [mid[0] + .00005, mid[1] + .00004], [mid[0] + .00005, mid[1] - .00004]] };
  const base = plan({}, CORRIDOR, 'b');
  assert.equal(shadeAnalysis({ plan: base, hour: 9, scenario: 'existing' }).percent, 0);
  const shaded = shadeAnalysis({ plan: base, buildings: [block], hour: 9, scenario: 'existing' });
  assert.ok(shaded.percent > 0, `building shadow gives ${shaded.percent}%`);
  assert.ok(shaded.shapes.some(shape => shape.type === 'building'));
  const grown = { ...base, trees: base.trees.map(tree => ({ ...tree, maturity: 'mature' })) };
  const young = shadeAnalysis({ plan: base, hour: 12, scenario: 'proposed' }).percent;
  const full = shadeAnalysis({ plan: grown, hour: 12, scenario: 'proposed' }).percent;
  assert.ok(full > young, `grown ${full}% is above young ${young}%`);
});
test('a low sun gives no estimate rather than a wrong one', () => {
  const result = shadeAnalysis({ plan: plan(), hour: 19, scenario: 'proposed' });
  assert.equal(result.percent, null);
  assert.ok(result.reason);
});

test('conflicts: a tree inside a building, a tree on the walkway line, a crossing and a road', () => {
  const one = change(plan({}, CORRIDOR, 'a'), { tree_count: 1 });
  // Checks run on the tree where code placed it.
  const at = pointAlong(CORRIDOR, one.trees[0].along, one.trees[0].offset_m).coordinates;
  const building = { id: 'b', height: 10, coordinates: [[at[0] - .00004, at[1] - .00004], [at[0] + .00004, at[1] - .00004], [at[0] + .00004, at[1] + .00004], [at[0] - .00004, at[1] + .00004], [at[0] - .00004, at[1] - .00004]] };
  assert.ok(findConflicts({ plan: one, buildings: [building] }).some(item => item.type === 'building_overlap' && item.severity === 'high'));
  const onWalkway = { ...one, trees: one.trees.map(tree => ({ ...tree, offset_m: .5 })) };
  assert.ok(findConflicts({ plan: onWalkway }).some(item => item.type === 'walkway_obstruction'));
  assert.equal(findConflicts({ plan: one }).some(item => item.type === 'walkway_obstruction'), false);
  const crossing = at;
  assert.ok(findConflicts({ plan: one, crossings: [crossing] }).some(item => item.type === 'crossing_clearance'));
  const road = { coordinates: [[crossing[0] - .001, crossing[1] + .00002], [crossing[0] + .001, crossing[1] + .00002]] };
  assert.ok(findConflicts({ plan: one, otherRoads: [road] }).some(item => item.type === 'road_access'));
});

test('a thin plan reports that much of the walkway stays in sun; trees add a maintenance note', () => {
  const found = findConflicts({ plan: plan({}, CORRIDOR, 'a') });
  assert.ok(found.some(item => item.type === 'still_exposed'));
  assert.ok(found.some(item => item.type === 'maintenance'));
  assert.deepEqual(found.map(item => item.severity), [...found.map(item => item.severity)].sort((a, b) => ['info', 'low', 'medium', 'high'].indexOf(b) - ['info', 'low', 'medium', 'high'].indexOf(a)));
});

test('on the real Brickfields data a plan can be shaded and checked without errors', () => {
  const road = map.roads.filter(item => item.name === 'Jalan Scott' && item.walkable)[0];
  const corridor = road.coordinates.slice(0, 120);
  const real = buildPlan(validateCreate({ street: road.name, road_id: road.id, corridor, option_id: 'c', budget_rm: 15000 }), 'prop-00000000-0000-0000-0000-000000000000', { site: siteFromMap(map), reports: [] });
  const hourly = shadeByHour({ plan: real, buildings: map.buildings, mappedTrees: map.trees });
  assert.equal(hourly.length, HOURS.length);
  for (const row of hourly) assert.ok(row.proposed >= row.existing, JSON.stringify(row));
  const noon = hourly.find(row => row.hour === 12);
  assert.ok(Number.isFinite(noon.existing) && Number.isFinite(noon.proposed));
  const conflicts = findConflicts({ plan: real, buildings: map.buildings, crossings: map.crossings, otherRoads: map.roads.filter(item => !item.walkable).slice(0, 400) });
  assert.ok(Array.isArray(conflicts));
});
