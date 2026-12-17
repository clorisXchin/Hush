// Walking directions: request checks, reshaping of the openrouteservice answer, errors, cache and daily cap.
// No network calls: fetch is a fake. Run: node --test backend/ai/
import test from 'node:test';
import assert from 'node:assert/strict';
import { validateDirectionsRequest, normaliseRoutes, tidyInstruction, createDirections } from './directions.mjs';
import { RequestError } from './core.mjs';

console.error = () => {};

const KL_SENTRAL = [101.68652, 3.13411];
const LITTLE_INDIA = [101.68404, 3.12905];

// Shape of an openrouteservice foot-walking GeoJSON answer with one route.
const feature = (coordinates, steps, distance) => ({
  type: 'Feature',
  geometry: { type: 'LineString', coordinates },
  properties: { summary: { distance, duration: distance / 1.4 }, segments: [{ distance, steps }] },
});
const SAMPLE = {
  type: 'FeatureCollection',
  features: [
    feature([[101.68652, 3.13411], [101.6858, 3.1325], [101.68404, 3.12905]], [
      { distance: 200, instruction: 'Head south on Jalan Stesen Sentral 5', name: 'Jalan Stesen Sentral 5', way_points: [0, 1] },
      { distance: 430, instruction: 'Turn right onto Jalan Tun Sambanthan', name: 'Jalan Tun Sambanthan', way_points: [1, 2] },
      { distance: 0, instruction: 'Arrive at Jalan Tun Sambanthan, straight ahead', name: '-', way_points: [2, 2] },
    ], 630),
    feature([[101.68652, 3.13411], [101.6869, 3.1312], [101.68404, 3.12905]], [
      { distance: 700, instruction: 'Head south', name: '-', way_points: [0, 2] },
      { distance: 0, instruction: 'Arrive at your destination', name: '-', way_points: [2, 2] },
    ], 700),
  ],
};
const okFetch = (body = SAMPLE) => async () => ({ ok: true, status: 200, json: async () => body });
const errFetch = (status, code) => async () => ({ ok: false, status, json: async () => ({ error: { code, message: 'x' } }) });

test('request: accepts two points in the service area', () => {
  assert.deepEqual(validateDirectionsRequest({ origin: KL_SENTRAL, destination: LITTLE_INDIA }), { origin: KL_SENTRAL, destination: LITTLE_INDIA });
});

test('request: refuses bad shapes, extra fields, far places and tiny trips', () => {
  const bad = [
    null, [], 'x', {},
    { origin: KL_SENTRAL },
    { origin: KL_SENTRAL, destination: ['a', 'b'] },
    { origin: KL_SENTRAL, destination: [101.7] },
    { origin: KL_SENTRAL, destination: [NaN, 3.1] },
    { origin: KL_SENTRAL, destination: LITTLE_INDIA, profile: 'driving-car' },
    { origin: KL_SENTRAL, destination: [100.3, 5.4] }, // Penang: outside the area
    { origin: KL_SENTRAL, destination: [101.69, 3.2] }, // about 7.7 km: too far to walk
    { origin: KL_SENTRAL, destination: [101.68653, 3.13412] }, // same spot
  ];
  for (const body of bad) assert.throws(() => validateDirectionsRequest(body), RequestError, JSON.stringify(body));
  assert.equal((() => { try { validateDirectionsRequest({ origin: KL_SENTRAL, destination: [100.3, 5.4] }); } catch (e) { return e.status; } })(), 422);
});

test('normalise: reshapes ORS routes into the app format', () => {
  const routes = normaliseRoutes(SAMPLE);
  assert.equal(routes.length, 2);
  assert.deepEqual(routes.map(r => r.label), ['Walking route', 'Alternative route']);
  assert.deepEqual(routes.map(r => r.id), ['walk-1', 'walk-2']);
  assert.equal(routes[0].metres, 630);
  assert.equal(routes[0].minutes, 8); // 630 m at 80 m a minute
  assert.equal(routes[0].coordinates.length, 3);
  // Each step starts where the previous one ends.
  assert.deepEqual(routes[0].steps.map(s => s.at), [0, 200, 630]);
  assert.equal(routes[0].steps[1].text, 'Turn right onto Jalan Tun Sambanthan');
  assert.equal('shadePercent' in routes[0], false);
});

test('normalise: ignores broken features and survives a route with no steps', () => {
  const routes = normaliseRoutes({ features: [{ geometry: { coordinates: [[1, 2]] } }, null, feature([[101.6, 3.1], [101.61, 3.1]], [], 0)] });
  assert.equal(routes.length, 1);
  assert.equal(routes[0].steps[0].text, 'Walk to your destination');
  assert.ok(routes[0].metres > 1000); // measured from the line when ORS gives no distance
  assert.deepEqual(normaliseRoutes(null), []);
});

test('tidy: removes an unnamed street from an instruction', () => {
  assert.equal(tidyInstruction('Turn left onto -'), 'Turn left');
  assert.equal(tidyInstruction('Head north on -'), 'Head north');
  assert.equal(tidyInstruction('Turn left onto Jalan Bukit Bintang'), 'Turn left onto Jalan Bukit Bintang');
});

test('directions: refuses when no key is set', async () => {
  const directions = createDirections({ fetch: okFetch() });
  await assert.rejects(directions({ origin: KL_SENTRAL, destination: LITTLE_INDIA }), e => e.status === 503);
});

test('directions: sends the key and a foot-walking request, returns routes', async () => {
  let seen;
  const directions = createDirections({ apiKey: 'secret-key', fetch: async (url, init) => { seen = { url, init }; return okFetch()(); } });
  const result = await directions({ origin: KL_SENTRAL, destination: LITTLE_INDIA });
  assert.match(seen.url, /foot-walking/);
  assert.equal(seen.init.headers.Authorization, 'secret-key');
  const sent = JSON.parse(seen.init.body);
  assert.deepEqual(sent.coordinates, [KL_SENTRAL, LITTLE_INDIA]);
  assert.equal(sent.alternative_routes.target_count, 2);
  assert.equal(result.routes.length, 2);
  assert.equal(result.cached, false);
});

test('directions: the answer never contains the key', async () => {
  const directions = createDirections({ apiKey: 'secret-key', fetch: okFetch() });
  assert.ok(!JSON.stringify(await directions({ origin: KL_SENTRAL, destination: LITTLE_INDIA })).includes('secret-key'));
});

test('directions: repeat requests come from the cache and do not use the daily cap', async () => {
  let calls = 0, slots = 0;
  const directions = createDirections({ apiKey: 'k', fetch: async () => { calls++; return okFetch()(); }, takeSlot: async () => { slots++; return true; } });
  const request = { origin: KL_SENTRAL, destination: LITTLE_INDIA };
  await directions(request);
  const again = await directions({ origin: [...KL_SENTRAL], destination: [...LITTLE_INDIA] });
  assert.equal(again.cached, true);
  assert.equal(calls, 1);
  assert.equal(slots, 1);
});

test('directions: the cache expires', async () => {
  let calls = 0, clock = 0;
  const directions = createDirections({ apiKey: 'k', now: () => clock, fetch: async () => { calls++; return okFetch()(); } });
  const request = { origin: KL_SENTRAL, destination: LITTLE_INDIA };
  await directions(request);
  clock += 31 * 60 * 1000;
  await directions(request);
  assert.equal(calls, 2);
});

test('directions: stops at the daily cap without calling ORS', async () => {
  let calls = 0;
  const directions = createDirections({ apiKey: 'k', fetch: async () => { calls++; return okFetch()(); }, takeSlot: async () => false });
  await assert.rejects(directions({ origin: KL_SENTRAL, destination: LITTLE_INDIA }), e => e.status === 503 && /today/.test(e.message));
  assert.equal(calls, 0);
});

test('directions: maps ORS errors to clear answers', async () => {
  const request = { origin: KL_SENTRAL, destination: LITTLE_INDIA };
  const run = fetch => createDirections({ apiKey: 'k', fetch })(request);
  await assert.rejects(run(errFetch(404, 2010)), e => e.status === 422 && /No walking route/.test(e.message));
  await assert.rejects(run(errFetch(429)), e => e.status === 503 && /busy/.test(e.message));
  await assert.rejects(run(errFetch(401)), e => e.status === 502);
  await assert.rejects(run(errFetch(403)), e => e.status === 502);
  await assert.rejects(run(async () => { throw new DOMException('t', 'TimeoutError'); }), e => e.status === 504);
});

test('directions: retries without alternatives when ORS refuses them', async () => {
  const bodies = [];
  const fetch = async (url, init) => {
    bodies.push(JSON.parse(init.body));
    return bodies.length === 1 ? errFetch(400, 2004)() : okFetch({ features: [SAMPLE.features[0]] })();
  };
  const result = await createDirections({ apiKey: 'k', fetch })({ origin: KL_SENTRAL, destination: LITTLE_INDIA });
  assert.equal(bodies.length, 2);
  assert.ok(bodies[0].alternative_routes);
  assert.equal(bodies[1].alternative_routes, undefined);
  assert.equal(result.routes.length, 1);
});

test('directions: an empty answer is reported as no route and is not cached', async () => {
  let calls = 0;
  const directions = createDirections({ apiKey: 'k', fetch: async () => { calls++; return okFetch({ features: [] })(); } });
  const request = { origin: KL_SENTRAL, destination: LITTLE_INDIA };
  await assert.rejects(directions(request), e => e.status === 422);
  await assert.rejects(directions(request), e => e.status === 422);
  assert.equal(calls, 2);
});
