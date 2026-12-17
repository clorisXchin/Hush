import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildPlan, validateCreate } from '../backend/ai/intervention.mjs';
import { siteFromMap } from './v2-site.mjs';
import { planLayout, proposalCorridor } from './v2-plan-layout.mjs';
import { itemInfo } from './v2-item-info.mjs';
import { walkRuns, pixelsPerMetre, RIBBON } from './v2-preview-3d.mjs';
const map = JSON.parse(readFileSync(new URL('./brickfields-map.json', import.meta.url)));
const site = siteFromMap(map);
const TUN = map.roads.find(road => road.id === 'way/656394645');
const { plan } = planLayout(TUN, 'c', site, { budget: 100000 });
test('a new tree shows its name, its RM500 price, where it stands and what it helps', () => {
  const info = itemInfo(plan, { kind: 'tree', planId: 't2' });
  assert.match(info.title, /^Tree T2 · /);
  assert.equal(info.kind, 'New tree');
  assert.equal(info.price.rm, 500);
  assert.ok(info.facts.some(fact => fact.label === 'Position' && /m along/.test(fact.value)));
  assert.ok(info.facts.some(fact => fact.label === 'Helps' && /Stretch short of shade P1/.test(fact.value)));
  assert.deepEqual(itemInfo(plan, { kind: 'tree', id: 't2' }), info, 'the plan id can come as id or planId');
  const age = item => itemInfo(plan, { kind: 'tree', planId: 't2', ...item }).facts.find(fact => fact.label === 'Age shown').value;
  assert.equal(age({}), 'Planting day');
  assert.equal(age({ growth: .5 }), 'About 8 years after planting (an assumption)');
  assert.equal(age({ growth: 1 }), 'About 15 years after planting (an assumption)');
});
test('the shelter and the covered walkway show the price on the plan\'s cost lines, and say the rates are assumed', () => {
  const shelter = itemInfo(plan, { kind: 'shelter', planId: 'b1' });
  assert.equal(shelter.title, 'Bus stop shelter B1 · Hotel Prescott');
  assert.equal(shelter.price.rm, 20000);
  assert.match(shelter.price.basis, /Assumed RM20,000/);
  assert.match(shelter.note, /bus operator/);
  const walkway = itemInfo(plan, { kind: 'walkway', planId: 'w1' });
  assert.equal(walkway.title, 'Covered walkway W1');
  assert.equal(walkway.price.rm, 24 * 2500);
  assert.match(walkway.price.basis, /RM2,500 a metre, assumed/);
  assert.ok(walkway.facts.some(fact => fact.label === 'Length' && fact.value.startsWith('24 m, from ')));
  assert.equal(shelter.price.rm + walkway.price.rm + 8 * itemInfo(plan, { kind: 'tree', planId: 't1' }).price.rm, plan.cost_rm, 'the prices on the cards add up to the plan cost');
});
test('a footpath repair shows its cost and the damage it fixes; a mapped tree has no price', () => {
  const berhala = map.roads.find(road => road.name === 'Jalan Berhala' && road.walkable);
  const broken = { id: 'b-1', kind: 'broken', note: 'Cracked.', coordinates: berhala.coordinates[Math.floor(berhala.coordinates.length / 2)], support_count: 2 };
  const withRepair = buildPlan(validateCreate({ street: berhala.name, road_id: berhala.id, corridor: proposalCorridor(berhala), option_id: 'a', budget_rm: 50000 }),
    'prop-00000000-0000-0000-0000-000000000000', { site, reports: [broken] });
  const repair = itemInfo(withRepair, { kind: 'repair', planId: 'r1' });
  assert.equal(repair.price.rm, withRepair.cost_breakdown.find(line => /Footpath repair r1/.test(line.item)).cost_rm);
  assert.ok(repair.facts.some(fact => fact.label === 'Fixes' && /Damaged footpath/.test(fact.value)));
  const existing = itemInfo(plan, { kind: 'tree', id: 'mapped-3', existing: true });
  assert.equal(existing.price, null);
  assert.equal(existing.title, 'Existing tree');
});
test('something the plan does not have gives no card', () => {
  assert.equal(itemInfo(plan, { kind: 'tree', planId: 't99' }), null);
  assert.equal(itemInfo(plan, { kind: 'shelter', planId: 'b9' }), null);
  assert.equal(itemInfo({ ...plan, shelters: undefined, walkways: undefined }, { kind: 'walkway', planId: 'w1' }), null, 'a plan saved before walkways existed');
  assert.equal(itemInfo(plan, { kind: 'crossing', id: 'x' }), null);
});
test('the ribbon is one line per run of shade or sun, runs share their end sample, and it is 2.6 m wide on the ground at every zoom', () => {
  const at = (index, shaded) => ({ coordinates: [101.68 + index * 1e-5, 3.13], shaded });
  const samples = [at(0, false), at(1, false), at(2, true), at(3, true), at(4, true), at(5, false)];
  const runs = walkRuns(samples);
  assert.deepEqual(runs.map(run => [run.shaded, run.coordinates.length]), [[false, 3], [true, 4]]);
  assert.deepEqual(runs[0].coordinates.at(-1), runs[1].coordinates[0], 'no gap between runs');
  assert.equal(runs.length, 2, 'a run of one sample is part of the previous run\'s end, not a line of its own');
  assert.deepEqual(walkRuns([]), []);
  assert.equal(walkRuns([at(0, true)]).length, 0);
  // 2.6 m at zoom 19 and latitude 3.13: 6.7 px a metre, about 17 px
  assert.ok(Math.abs(pixelsPerMetre(3.13, 19) * RIBBON.width_m - 17.4) < .3);
  assert.equal(pixelsPerMetre(3.13, 20) / pixelsPerMetre(3.13, 19), 2);
});
test('the 3D page shows the card, wires the click, and draws the ribbon instead of dots', () => {
  const js = readFileSync(new URL('./map-3d.js', import.meta.url), 'utf8'), html = readFileSync(new URL('./map-3d.html', import.meta.url), 'utf8');
  for (const id of ['item-card', 'item-card-title', 'item-card-amount', 'item-card-facts', 'item-card-close']) assert.ok(html.includes(`id="${id}"`), id);
  assert.match(js, /setupInspect\(\(\) => plan\)/);
  assert.match(js, /setupInspect\(\(\) => current\(\)\.plan, \{ beforeZoom: \(\) => stopFollowing\(\) \}\)/);
  assert.ok(js.includes('zoomToItem(item)') && js.includes('savedView') && js.includes('setSelected'), 'a click zooms in and highlights; closing zooms back out');
  assert.ok(js.includes("addRibbon(map, 'sim-walk', ground)") && js.includes("addRibbon(before, 'b-walk')"));
  assert.ok(!/'sim-walk', type: 'circle'|id: 'b-walk', type: 'circle'/.test(js), 'the dots are gone');
});
