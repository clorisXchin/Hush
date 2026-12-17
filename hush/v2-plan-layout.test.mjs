import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildPlan, validateCreate } from '../backend/ai/intervention.mjs';
import { siteFromMap } from './v2-site.mjs';
import { planLayout, proposalCorridor, PILOT_BOUNDS } from './v2-plan-layout.mjs';
import { proposalCorridor as cardCorridor } from './v2-proposal-card.mjs';
import { fixedPlanOptions } from './v2-street-plan.mjs';
const map = JSON.parse(readFileSync(new URL('./brickfields-map.json', import.meta.url)));
const site = siteFromMap(map);
const street = id => map.roads.find(road => road.id === id);
const TUN = street('way/656394645');
const named = name => map.roads.find(road => road.name === name && road.walkable);
test('the dialog draws the same trees the server saves: same street line, same code, same positions', () => {
  for (const road of [TUN, named('Jalan Scott'), named('Jalan Berhala')]) for (const option of ['a', 'b', 'c']) {
    const layout = planLayout(road, option, site, { budget: 15000 });
    assert.ok(layout.ok, `${road.name} ${option}`);
    const saved = buildPlan(validateCreate({ street: road.name, road_id: road.id, corridor: proposalCorridor(road), option_id: option, budget_rm: 15000 }),
      'prop-00000000-0000-0000-0000-000000000000', { site, reports: [] });
    assert.deepEqual(layout.plan.trees, saved.trees, `${road.name} plan ${option}`);
    assert.equal(layout.plan.cost_rm, saved.cost_rm);
  }
});
test('the plans nest: Plan A\'s trees are the first two of Plan C, so choosing a bigger plan only adds trees', () => {
  const [a, b, c] = ['a', 'b', 'c'].map(option => planLayout(TUN, option, site).plan.trees.map(tree => [tree.id, tree.along, tree.offset_m]));
  assert.deepEqual(c.slice(0, 2), a);
  assert.deepEqual(c.slice(0, 4), b);
});
test('each plan fits the street it is priced for, and the cost follows the trees that fit', () => {
  for (const option of fixedPlanOptions) {
    const layout = planLayout(TUN, option.id, site);
    assert.equal(layout.wanted, option.items[0].count);
    assert.equal(layout.fits, layout.wanted, `${option.label} fits on ${TUN.name}`);
    assert.equal(layout.plan.cost_rm, option.cost, 'the layout costs what the card says');
    assert.ok(layout.plan.trees.every(tree => tree.maturity === 'young'));
  }
});
test('a short street fits fewer trees and is priced for the trees that fit', () => {
  const short = map.roads.filter(road => road.walkable && road.name !== 'Unnamed mapped way').map(road => ({ road, layout: planLayout(road, 'c', site) }))
    .find(({ layout }) => layout.ok && layout.fits < layout.wanted);
  assert.ok(short, 'the map has streets too short for eight trees');
  assert.equal(short.layout.plan.cost_rm, short.layout.fits * 500);
});
test('a street with no room says so, and a street outside the pilot area is not drawn', () => {
  const corridor = named('Indoor Walking Corridor');
  assert.deepEqual(planLayout(corridor, 'a', site), { ok: false, reason: 'no-room' });
  const outside = { id: 'way/1', name: 'Jalan Far Away', coordinates: [[101.5, 3.1], [101.5005, 3.1005]] };
  assert.deepEqual(planLayout(outside, 'c', site), { ok: false, reason: 'outside' });
  assert.deepEqual(planLayout(TUN, 'c', null), { ok: false, reason: 'outside' }, 'no map data yet');
  assert.throws(() => planLayout(TUN, 'z', site), /Unknown plan/);
});
test('the street line keeps only points inside the pilot area, at most 300', () => {
  const line = proposalCorridor(TUN);
  assert.ok(line.length >= 2 && line.length <= 300);
  for (const [lng, lat] of line) assert.ok(lng >= PILOT_BOUNDS.west && lng <= PILOT_BOUNDS.east && lat >= PILOT_BOUNDS.south && lat <= PILOT_BOUNDS.north);
  assert.equal(cardCorridor, proposalCorridor, 'the proposal card uses this same function');
  const long = { coordinates: Array.from({ length: 900 }, (_, i) => [101.68 + i * 1e-6, 3.13]) };
  assert.ok(proposalCorridor(long).length <= 301);
});
