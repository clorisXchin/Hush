import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { planRoutes, insideArea, AREA, DIRECT_WALK_M } from './v2-route-plan.mjs';
import { createWalkRouter, WalkRouteError, MAX_DETOUR } from './v2-walk-router.mjs';

const KL_SENTRAL = [101.68652, 3.13411], LITTLE_INDIA = [101.68404, 3.12905], VIHARA = [101.68695, 3.12828];
const KLCC = [101.7119, 3.1579]; // outside the routing area

const graph = JSON.parse(readFileSync(new URL('./brickfields-walk-graph.json', import.meta.url), 'utf8'));
const realRouter = async () => createWalkRouter(graph);
const metres = (a, b) => Math.hypot((a[0] - b[0]) * 111320 * Math.cos(3.13 * Math.PI / 180), (a[1] - b[1]) * 110574);

// The app's places, read from the page so a new place is covered by these tests too.
const html = readFileSync(new URL('./moovit-app.html', import.meta.url), 'utf8');
const places = [...html.matchAll(/\{id:'([^']+)',name:'[^']+',cat:'[^']+',c:\[([\d.]+),([\d.]+)\]/g)].map(m => ({ id: m[1], c: [Number(m[2]), Number(m[3])] }));

test('the app lists the places the tests expect, with Little India first', () => {
  assert.ok(places.length >= 14);
  assert.equal(places[0].id, 'little-india');
  assert.match(html, /id:'little-india'[^}]*demo:true/);
});

test('a route inside the area returns the shaded and the shortest route, from the street graph alone', async () => {
  const plan = await planRoutes({ origin: KL_SENTRAL, destination: LITTLE_INDIA, loadRouter: realRouter });
  assert.deepEqual(plan.routes.map(r => r.id), ['cool', 'usual']);
  assert.equal(plan.source, 'mapped');
  for (const route of plan.routes) {
    assert.ok(route.coordinates.length > 10);
    assert.equal(route.segmentShade.length, route.coordinates.length - 1);
    assert.equal(route.steps.at(-1).text, 'You have arrived');
  }
});

test('Little India from KL Sentral matches the precomputed demo route exactly', async () => {
  const walk = JSON.parse(readFileSync(new URL('./brickfields-walk-routes.json', import.meta.url), 'utf8'));
  const plan = await planRoutes({ origin: walk.origin.coordinates, destination: walk.destination.coordinates, loadRouter: realRouter });
  assert.deepEqual(plan.routes, walk.routes);
});

test('when the shaded route is the shortest route, one route is shown', async () => {
  const same = { route: () => ({ same: true, shortest: { id: 'usual', label: 'Shortest route', metres: 100 }, shaded: { id: 'cool' } }) };
  const plan = await planRoutes({ origin: KL_SENTRAL, destination: VIHARA, loadRouter: async () => same });
  assert.deepEqual(plan.routes.map(r => [r.id, r.label]), [['walk-1', 'Walking route']]);
});

test('a start or destination outside the area is refused with the area named, before anything loads', async () => {
  let loaded = 0;
  const loadRouter = async () => { loaded++; return null; };
  const from = await planRoutes({ origin: KLCC, destination: LITTLE_INDIA, loadRouter });
  assert.match(from.error, /The start is outside the routing area\. Walking routes cover Brickfields/);
  const to = await planRoutes({ origin: KL_SENTRAL, destination: KLCC, loadRouter });
  assert.match(to.error, /The destination is outside the routing area/);
  assert.equal(loaded, 0);
});

test('the edge of the area: just inside routes, just outside is refused', async () => {
  const edge = (lng, lat) => planRoutes({ origin: KL_SENTRAL, destination: [lng, lat], loadRouter: realRouter });
  assert.equal(insideArea([AREA.west, AREA.south]), true);
  assert.equal(insideArea([AREA.west - 0.00001, AREA.south]), false);
  assert.equal(insideArea([AREA.east, AREA.north + 0.00001]), false);
  assert.match((await edge(AREA.east + 0.0005, 3.13)).error, /outside the routing area/);
  const inside = await edge(AREA.east - 0.0005, 3.13);
  assert.ok(inside.routes, inside.error); // 50 m inside the east edge routes
});

test('two points less than 15 m apart get one straight walking route, without loading the street map', async () => {
  let loaded = 0;
  const destination = [101.68661, 3.13411]; // about 10 m east
  const plan = await planRoutes({ origin: KL_SENTRAL, destination, loadRouter: async () => { loaded++; return null; } });
  assert.equal(loaded, 0);
  assert.equal(plan.routes.length, 1);
  const [route] = plan.routes;
  assert.deepEqual([route.id, route.label, route.minutes, route.shadePercent], ['walk-1', 'Walking route', 1, null]);
  assert.ok(route.metres >= 8 && route.metres <= 12, `metres ${route.metres}`);
  assert.deepEqual(route.coordinates, [KL_SENTRAL, destination]);
  assert.ok(route.steps.length >= 2 && route.steps.at(-1).text === 'You have arrived');
});
test('the same point twice is refused', async () => {
  const plan = await planRoutes({ origin: KL_SENTRAL, destination: [...KL_SENTRAL], loadRouter: realRouter });
  assert.match(plan.error, /same place/);
});
test('two points on the same stretch of street get a straight walking route', async () => {
  const sameSpot = { route() { throw new WalkRouteError('The start and the destination are on the same stretch of street.', 'same-place'); } };
  const plan = await planRoutes({ origin: KL_SENTRAL, destination: [101.68676, 3.13411], loadRouter: async () => sameSpot }); // about 25 m
  assert.deepEqual(plan.routes.map(r => r.id), ['walk-1']);
  assert.ok(plan.routes[0].metres >= 20 && plan.routes[0].metres <= 30);
});

test('a street map that fails to load can be retried', async () => {
  for (const loadRouter of [async () => null, async () => { throw new Error('network'); }]) {
    const plan = await planRoutes({ origin: KL_SENTRAL, destination: VIHARA, loadRouter });
    assert.equal(plan.error, 'The street map could not be loaded.');
    assert.equal(plan.retry, true);
  }
});

test('a router refusal is passed on in plain words', async () => {
  const refuses = { route() { throw new WalkRouteError('The destination is more than 200 m from any mapped walking street.', 'off-network'); } };
  const plan = await planRoutes({ origin: KL_SENTRAL, destination: VIHARA, loadRouter: async () => refuses });
  assert.match(plan.error, /more than 200 m from any mapped walking street/);
});

test('every ordered pair of the app\'s places connects, in both directions', async () => {
  let pairs = 0;
  for (const a of places) for (const b of places) {
    if (a === b) continue;
    const plan = await planRoutes({ origin: a.c, destination: b.c, loadRouter: realRouter });
    assert.ok(plan.routes, `${a.id} to ${b.id}: ${plan.error}`);
    const [first, last] = [plan.routes[0].coordinates[0], plan.routes[0].coordinates.at(-1)];
    assert.ok(metres(first, a.c) <= 200 && metres(last, b.c) <= 200, `${a.id} to ${b.id} ends`);
    pairs++;
  }
  assert.equal(pairs, places.length * (places.length - 1));
});

test('3,000 random point pairs inside the area connect, apart from points far from any street', async () => {
  let seed = 5;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const point = () => [AREA.west + random() * (AREA.east - AREA.west), AREA.south + random() * (AREA.north - AREA.south)];
  const router = createWalkRouter(graph);
  let routed = 0, refused = 0;
  for (let i = 0; i < 3000; i++) {
    const a = point(), b = point();
    const plan = await planRoutes({ origin: a, destination: b, loadRouter: async () => router });
    if (plan.routes) {
      routed++;
      const [shaded, shortest] = plan.routes;
      if (shortest) assert.ok(shaded.metres <= shortest.metres * MAX_DETOUR + 1, 'shaded detour is capped');
      assert.ok(plan.routes.every(r => r.coordinates.length >= 2 && r.steps.length >= 2));
    } else {
      refused++;
      assert.match(plan.error, /mapped walking street|same stretch of street/);
    }
  }
  assert.ok(routed >= 2990, `routed ${routed}, refused ${refused}`);
  assert.ok(refused <= 10);
});

test('the router snaps to the main street network, so a start is never on an unreachable island', () => {
  const router = createWalkRouter(graph);
  for (const place of places) assert.ok(router.nearest(place.c), place.id);
});
