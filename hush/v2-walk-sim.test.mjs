// The walk through the street: position, heading, sun or shade and totals, on real Brickfields data.
// Run: cd hush && node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { siteFromMap } from './v2-site.mjs';
import { shadeAnalysis } from './v2-shade.mjs';
import { grownPlan } from './v2-shade-compare.mjs';
import { proposalCorridor } from './v2-proposal-card.mjs';
import { buildPlan, validateCreate } from '../backend/ai/intervention.mjs';
import { buildWalk, stateAt, summarise, advance, formatDuration, sunShadeText, compareText, PACE_MPS, POSE_CYCLE, POSE_STEP_M } from './v2-walk-sim.mjs';

const map = JSON.parse(readFileSync(new URL('./brickfields-map.json', import.meta.url)));
const roads = JSON.parse(readFileSync(new URL('./brickfields-priority-roads.json', import.meta.url))).roads;
const berhala = roads.find(road => road.id === 'way/466003300');
const plan = buildPlan(validateCreate({ street: berhala.name, road_id: berhala.id, corridor: proposalCorridor(berhala), option_id: 'c', budget_rm: 20000, walkers_day_estimate: 700 }),
  'prop-00000000-0000-0000-0000-000000000000', { site: siteFromMap(map), reports: [] });
// The same plan without its covered walkway and shelter: trees only, the way these tests were first written. A roof counts as shade whenever
// the sun is up, so it changes the noon figure and the order of young and grown trees at 9:00 (a roof overlaps the shadow of grown trees more).
const treesOnly = { ...plan, walkways: [], shelters: [] };
const analyse = (scenario, hour, forPlan = plan) => shadeAnalysis({ plan: forPlan, buildings: map.buildings, mappedTrees: map.trees, hour, scenario });
const walkFor = (scenario, hour, forPlan = plan) => buildWalk(forPlan.corridor, analyse(scenario, hour, forPlan));

test('the walk covers the whole street and the totals add up to its length', () => {
  const walk = walkFor('proposed', 9);
  assert.ok(walk.ok);
  const end = summarise(walk, walk.total);
  assert.ok(Math.abs(end.sun_m + end.shade_m - walk.total) < 1e-6);
  assert.equal(end.walked_m, walk.total);
  assert.ok(Math.abs(end.seconds - walk.total / PACE_MPS) < 1e-9);
  const half = summarise(walk, walk.total / 2);
  assert.ok(half.sun_m + half.shade_m - walk.total / 2 < 1e-6 && half.sun_m + half.shade_m <= end.sun_m + end.shade_m);
  assert.equal(summarise(walk, 0).walked_m, 0);
  assert.equal(summarise(walk, 0).sun_share, 0);
});

test('the share of the walk in shade matches the shade percentage shown in the panel', () => {
  for (const scenario of ['existing', 'proposed']) {
    for (const hour of [9, 17]) {
      const analysis = analyse(scenario, hour);
      const walk = buildWalk(plan.corridor, analysis);
      assert.ok(walk.ok, `${scenario} ${hour}:00`);
      const end = summarise(walk, walk.total);
      // The first and last sample stand for half a step each, so allow one step of difference.
      assert.ok(Math.abs(end.shade_m / walk.total * 100 - analysis.percent) <= 100 / walk.count,
        `${scenario} ${hour}:00 walk ${(end.shade_m / walk.total * 100).toFixed(1)}% panel ${analysis.percent}%`);
    }
  }
});

test('After has less sun than Before at 9:00, and grown trees give still more shade', () => {
  const before = summarise(walkFor('existing', 9), Infinity), after = summarise(walkFor('proposed', 9), Infinity);
  assert.ok(after.sun_m < before.sun_m, `before ${before.sun_m} after ${after.sun_m}`);
  assert.ok(before.shade_m > 0, 'buildings and mapped trees already shade part of the street');
  const trees = summarise(walkFor('proposed', 9, treesOnly), Infinity), grown = summarise(walkFor('proposed', 9, grownPlan(treesOnly)), Infinity);
  assert.ok(grown.sun_m <= trees.sun_m, 'with trees alone, grown trees give more shade than young ones at 9:00');
  assert.ok(after.sun_m < trees.sun_m, 'the covered walkway adds shade the trees alone do not');
});

test('the walker starts and ends on the walkway line and faces along the street', () => {
  const walk = walkFor('proposed', 9);
  const start = stateAt(walk, 0), end = stateAt(walk, walk.total + 50);
  assert.deepEqual(start.lngLat.map(n => Math.round(n * 1e5)), plan.corridor[0].map(n => Math.round(n * 1e5)));
  assert.deepEqual(end.lngLat.map(n => Math.round(n * 1e5)), plan.corridor.at(-1).map(n => Math.round(n * 1e5)));
  assert.equal(end.distance, walk.total);
  assert.ok(end.done && !start.done);
  assert.deepEqual(stateAt(walk, -20), stateAt(walk, 0));
  for (const d of [0, walk.total / 3, walk.total]) {
    const { headingDeg } = stateAt(walk, d);
    assert.ok(headingDeg >= 0 && headingDeg < 360);
  }
  // Berhala runs south-east, so the walker faces about east to south-east (90 to 180 degrees).
  assert.ok(stateAt(walk, walk.total / 2).headingDeg > 90 && stateAt(walk, walk.total / 2).headingDeg < 180);
});

test('the heading turns smoothly at a corner instead of jumping', () => {
  const corridor = [[101.6860, 3.1300], [101.6860, 3.1305], [101.6865, 3.1305]];
  const walk = buildWalk(corridor, { percent: 0, samples: Array.from({ length: 40 }, () => ({ shaded: false })) });
  assert.ok(walk.ok);
  const headings = [];
  for (let d = 0; d <= walk.total; d += .5) headings.push(stateAt(walk, d).headingDeg);
  assert.ok(Math.abs(headings[0] - 0) < 1 && Math.abs(headings.at(-1) - 90) < 1);
  const steps = headings.slice(1).map((value, index) => Math.abs(value - headings[index]));
  assert.ok(Math.max(...steps) < 40, `largest turn in half a metre: ${Math.max(...steps).toFixed(1)} degrees`);
});

test('the pose changes with the distance walked, through the stride, passing and opposite stride poses', () => {
  const walk = walkFor('proposed', 9);
  const poses = [];
  for (let d = 0; d < POSE_STEP_M * 8; d += POSE_STEP_M / 2) poses.push(stateAt(walk, d).pose);
  assert.ok(poses.every(pose => [0, 1, 2].includes(pose)));
  assert.deepEqual([...new Set(poses)].sort(), [0, 1, 2]);
  assert.deepEqual([0, 1, 2, 3].map(step => stateAt(walk, (step + .5) * POSE_STEP_M).pose), POSE_CYCLE);
  // The same distance always gives the same pose, so pausing holds the pose.
  assert.equal(stateAt(walk, 12.3).pose, stateAt(walk, 12.3).pose);
});

test('sun and shade at the walker follow the samples along the street', () => {
  const walk = walkFor('existing', 9);
  const first = walk.samples.findIndex(sample => sample.shaded);
  assert.ok(first > 0, 'this street has a shaded stretch at 9:00');
  assert.equal(stateAt(walk, 0).shaded, Boolean(walk.samples[0].shaded));
  assert.equal(stateAt(walk, first / walk.count * walk.total).shaded, true);
  assert.equal(stateAt(walk, walk.total).shaded, Boolean(walk.samples.at(-1).shaded));
});

test('there is nothing to walk when the sun is too low, there is no walkway or the street is tiny', () => {
  const dark = buildWalk(plan.corridor, analyse('proposed', 19));
  assert.equal(dark.ok, false);
  assert.match(dark.reason, /sun/i);
  assert.equal(buildWalk([], analyse('proposed', 9)).ok, false);
  assert.equal(buildWalk(plan.corridor, null).ok, false);
  assert.equal(buildWalk([[101.686, 3.13], [101.686, 3.13]], { percent: 0, samples: [{ shaded: false }, { shaded: false }] }).ok, false);
});

test('advancing: speed scales real time, the walk stops at the end and never goes backwards', () => {
  const walk = walkFor('proposed', 9);
  const one = advance(walk, 0, 1, 1), four = advance(walk, 0, 1, 4);
  assert.ok(Math.abs(one.distance - PACE_MPS) < 1e-9 && Math.abs(four.distance - 4 * PACE_MPS) < 1e-9);
  assert.equal(advance(walk, walk.total - .1, 5, 8).done, true);
  assert.equal(advance(walk, walk.total - .1, 5, 8).distance, walk.total);
  assert.equal(advance(walk, 10, -3, 4).distance, 10);
  assert.equal(advance(walk, 0, 1, 4).done, false);
});

test('the walk can change hour part way: a new walk keeps the same distance and finds the new sun or shade', () => {
  const nine = walkFor('proposed', 9), noon = walkFor('proposed', 12);
  const at = nine.total * .4;
  assert.equal(stateAt(noon, at).distance, at);
  assert.ok(Math.abs(summarise(noon, at).walked_m - summarise(nine, at).walked_m) < 1e-9);
});

test('texts for the readout', () => {
  assert.equal(formatDuration(0), '0 s');
  assert.equal(formatDuration(44.4), '44 s');
  assert.equal(formatDuration(149), '2 min 29 s');
  assert.equal(formatDuration(120), '2 min 00 s');
  assert.equal(sunShadeText({ sun_m: 150.6, shade_m: 42.4 }), '151 m in sun · 42 m in shade');
  assert.equal(compareText({ sun_m: 151 }, { sun_m: 127.4 }), 'With the proposal the walker is in the sun for 24 m less.');
  assert.equal(compareText({ sun_m: 100 }, { sun_m: 100.2 }), 'At this hour the walker is in the sun for the same distance before and after.');
  assert.equal(compareText({ sun_m: 100 }, { sun_m: 112 }), 'With the proposal the walker is in the sun for 12 m more.');
});

test('on a real street the sentence for 9:00 says how many metres less sun the proposal gives', () => {
  const before = summarise(walkFor('existing', 9), Infinity), after = summarise(walkFor('proposed', 9), Infinity);
  assert.match(compareText(before, after), /^With the proposal the walker is in the sun for \d+ m less\.$/);
  const noon = compareText(summarise(walkFor('existing', 12), Infinity), summarise(walkFor('proposed', 12, treesOnly), Infinity));
  assert.match(noon, /same distance/, 'young trees give no noon shade on the walkway');
  assert.match(compareText(summarise(walkFor('existing', 12), Infinity), summarise(walkFor('proposed', 12), Infinity)), /^With the proposal the walker is in the sun for \d+ m less\.$/, 'the covered walkway does');
});

test('the three walker poses are in the site folder, so they are deployed with it', () => {
  for (const name of ['man_walk1', 'man_walk2', 'man_walk3']) {
    assert.ok(existsSync(new URL(`./assets/3d-models/${name}.glb`, import.meta.url)), `${name}.glb is under hush/assets/3d-models`);
  }
  assert.ok(existsSync(new URL('./vendor/three/loaders/GLTFLoader.js', import.meta.url)));
  assert.ok(existsSync(new URL('./vendor/three/utils/BufferGeometryUtils.js', import.meta.url)));
});
