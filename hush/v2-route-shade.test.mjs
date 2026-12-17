import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createShadeScorer, addShade, flagShadiest } from './v2-route-shade.mjs';

// A small map: a covered walkway along lat 3.130, a tall building beside lat 3.132, nothing along lat 3.134.
const SMALL = {
  bounds: [[3.125, 101.680], [3.136, 101.690]],
  trees: [],
  roads: [{ covered: true, coordinates: [[101.682, 3.130], [101.686, 3.130]] }, { covered: false, coordinates: [[101.682, 3.134], [101.686, 3.134]] }],
  buildings: [{ kind: 'apartments', height: 30, coordinates: [[101.682, 3.13204], [101.686, 3.13204], [101.686, 3.1325], [101.682, 3.1325], [101.682, 3.13204]] }],
};
const line = lat => [[101.682, lat], [101.686, lat]];

test('a covered walkway is fully shaded', () => {
  const result = createShadeScorer(SMALL).score(line(3.130));
  assert.equal(result.shadePercent, 100);
  assert.ok(result.segmentShade.every(value => value === 1));
});

test('a path beside a tall building gets partial shade and open ground gets none', () => {
  const scorer = createShadeScorer(SMALL);
  assert.equal(scorer.score(line(3.13198)).shadePercent, 30);
  assert.equal(scorer.score(line(3.134)).shadePercent, 0);
});

test('trees within 12 m add shade, capped at 90%', () => {
  const scorer = createShadeScorer({ ...SMALL, trees: [[101.684, 3.1341], [101.684, 3.1341], [101.684, 3.1341], [101.684, 3.1341]] });
  const result = scorer.score([[101.684, 3.1341], [101.6841, 3.1341]]);
  assert.equal(result.shadePercent, 90);
});

test('long segments are split so shade is scored along the whole route', () => {
  const result = createShadeScorer(SMALL).score(line(3.134));
  assert.ok(result.coordinates.length > 30);
  assert.equal(result.segmentShade.length, result.coordinates.length - 1);
});

test('a route that leaves the mapped area gets no shade figure', () => {
  const scorer = createShadeScorer(SMALL);
  assert.equal(scorer.score([[101.684, 3.134], [101.684, 3.20]]), null);
  assert.equal(scorer.covers([[101.684, 3.134]]), false);
});

test('addShade flags the shadiest route only when it is clearly shadier', () => {
  const scorer = createShadeScorer(SMALL);
  const route = (id, lat) => ({ id, label: id, coordinates: line(lat) });
  const flagged = addShade([route('open', 3.134), route('covered', 3.130)], scorer);
  assert.deepEqual(flagged.map(r => [r.id, r.shadiest === true]), [['open', false], ['covered', true]]);
  assert.equal(flagged[0].label, 'open');
  const similar = addShade([route('a', 3.134), route('b', 3.13401)], scorer);
  assert.ok(similar.every(r => !r.shadiest));
});

test('addShade leaves routes outside the mapped area untouched', () => {
  const outside = { id: 'far', label: 'far', coordinates: [[101.9, 3.3], [101.91, 3.3]] };
  const [result] = addShade([outside], createShadeScorer(SMALL));
  assert.equal('shadePercent' in result, false);
  assert.equal(result.shadiest, false);
  assert.deepEqual(result.coordinates, outside.coordinates);
});

test('flagShadiest ignores routes with no shade figure', () => {
  const flagged = flagShadiest([{ id: 'a', shadePercent: 70 }, { id: 'b', shadePercent: 20 }, { id: 'c' }]);
  assert.deepEqual(flagged.map(r => [r.id, r.shadiest]), [['a', true], ['b', false], ['c', false]]);
  assert.deepEqual(flagShadiest([{ id: 'a' }, { id: 'b' }]).map(r => r.shadiest), [false, false]);
});

test('scoring the shipped Brickfields routes stays close to the build script figures', () => {
  const map = JSON.parse(readFileSync(new URL('./brickfields-map.json', import.meta.url), 'utf8'));
  const walk = JSON.parse(readFileSync(new URL('./brickfields-walk-routes.json', import.meta.url), 'utf8'));
  const scorer = createShadeScorer(map);
  for (const route of walk.routes) assert.ok(Math.abs(scorer.score(route.coordinates).shadePercent - route.shadePercent) <= 6, route.id);
});
