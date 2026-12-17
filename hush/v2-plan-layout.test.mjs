import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildPlan, validateCreate } from '../backend/ai/intervention.mjs';
import { siteFromMap, localSite } from './v2-site.mjs';
import { pointAlong, corridorGeometry, projector } from './v2-intervention.mjs';
import { planLayout, proposalCorridor, shortfall, PILOT_BOUNDS } from './v2-plan-layout.mjs';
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
    assert.deepEqual([layout.plan.shelters, layout.plan.walkways], [saved.shelters, saved.walkways], `${road.name} plan ${option}`);
    assert.equal(layout.plan.cost_rm, saved.cost_rm);
  }
});
test('the plans nest: Plan A\'s trees are the first two of Plan C, so choosing a bigger plan only adds trees', () => {
  const [a, b, c] = ['a', 'b', 'c'].map(option => planLayout(TUN, option, site).plan.trees.map(tree => [tree.id, tree.along, tree.offset_m]));
  assert.deepEqual(c.slice(0, 2), a);
  assert.deepEqual(c.slice(0, 4), b);
});
test('the covered walkway and the shelter nest too: each plan only adds to the one before', () => {
  const [a, b, c] = ['a', 'b', 'c'].map(option => planLayout(TUN, option, site).plan);
  assert.deepEqual([a.shelters.length, b.shelters.length, c.shelters.length], [0, 1, 1]);
  assert.deepEqual(b.shelters, c.shelters);
  const spans = plan => plan.walkways.map(item => [item.from_m, item.to_m]);
  assert.ok(spans(b)[0][0] <= spans(a)[0][1] && spans(c)[0][0] <= spans(b)[0][1], 'a longer roof covers the shorter one\'s ground, give or take the shelter pull');
});
test('each plan fits the street it is priced for, and the cost follows the items that fit', () => {
  for (const option of fixedPlanOptions) {
    const layout = planLayout(TUN, option.id, site);
    assert.equal(layout.wanted, option.items[0].count);
    assert.equal(layout.fits, layout.wanted, `${option.label} fits on ${TUN.name}`);
    assert.deepEqual([layout.walkway_m.fits, layout.shelters.fits], [layout.walkway_m.wanted, layout.shelters.wanted]);
    assert.deepEqual(shortfall(layout), { parts: [], reasons: [], text: '' });
    assert.equal(layout.plan.cost_rm, option.cost, 'the layout costs what the card says');
    assert.ok(layout.plan.trees.every(tree => tree.maturity === 'young'));
  }
});
test('a short street fits fewer trees and is priced for the items that fit', () => {
  const short = map.roads.filter(road => road.walkable && road.name !== 'Unnamed mapped way').map(road => ({ road, layout: planLayout(road, 'c', site) }))
    .find(({ layout }) => layout.ok && layout.fits < layout.wanted);
  assert.ok(short, 'the map has streets too short for eight trees');
  const { plan } = short.layout;
  const roof = plan.walkways.reduce((sum, item) => sum + item.to_m - item.from_m, 0);
  assert.equal(plan.cost_rm, short.layout.fits * 500 + roof * 2500 + plan.shelters.length * 20000);
  const words = shortfall(short.layout);
  assert.ok(words.parts[0].startsWith(`${short.layout.fits} of the 8 trees`) && words.text.length > 0);
});
test('a street with no bus stop to shelter says why the shelter is left out, and the plan is priced without it', () => {
  const sultan = street('way/24578044');
  const layout = planLayout(sultan, 'c', site);
  assert.ok(layout.ok);
  assert.deepEqual([layout.shelters.wanted, layout.shelters.fits], [1, 0]);
  assert.match(layout.unplaced.find(item => item.kind === 'shelter').reason, /no mapped bus stop within 30 m|already has a shelter/);
  assert.equal(layout.plan.cost_rm, 8 * 500 + layout.walkway_m.fits * 2500);
  assert.match(shortfall(layout).text, /no bus stop shelter/);
});
test('a street with room for nothing says so (an indoor corridor has no clear roof spot either), and a street outside the pilot area is not drawn', () => {
  const corridor = named('Indoor Walking Corridor');
  assert.deepEqual(planLayout(corridor, 'a', site), { ok: false, reason: 'no-room' });
  const none = { wanted: 2, fits: 0, shelters: { wanted: 0, fits: 0 }, walkway_m: { wanted: 6, fits: 6 }, unplaced: [] };
  assert.equal(shortfall(none).text, '0 of the 2 trees', 'a plan that can only roof the walkway is described as such');
  assert.deepEqual(planLayout(street('way/466003294'), 'a', site), { ok: false, reason: 'no-room' }, 'a 0.9 m way has room for nothing');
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
test('a covered walkway never stands over a mapped building', () => {
  const inRing = (p, ring) => { let inside = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const [xi, yi] = ring[i], [xj, yj] = ring[j]; if ((yi > p[1]) !== (yj > p[1]) && p[0] < (xj - xi) * (p[1] - yi) / (yj - yi) + xi) inside = !inside; } return inside; };
  // Both ways of Jalan Tun Sambanthan below had a building across the first metres of their sunniest stretch before roofs were kept off footprints.
  for (const id of ['way/779934631', 'way/1122571061']) {
    const { plan } = planLayout(street(id), 'c', site);
    const [roof] = plan.walkways;
    const { toXY } = projector(plan.corridor[0]);
    const rings = localSite(site, plan.corridor).buildings.map(building => building.coordinates.map(toXY));
    for (let metres = roof.from_m; metres <= roof.to_m; metres++) {
      const along = metres / corridorGeometry(plan.corridor).total;
      assert.ok(!rings.some(ring => inRing(pointAlong(plan.corridor, along, 0).xy, ring)), `${id} at ${metres} m`);
    }
  }
});
