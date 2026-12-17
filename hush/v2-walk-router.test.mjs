import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createWalkRouter } from './v2-walk-router.mjs';
const graph = JSON.parse(readFileSync(new URL('./brickfields-walk-graph.json', import.meta.url), 'utf8'));
const html = readFileSync(new URL('./moovit-app.html', import.meta.url), 'utf8');
const metres = (a, b) => Math.hypot((a[0] - b[0]) * 111320 * Math.cos(3.13 * Math.PI / 180), (a[1] - b[1]) * 110574);
const places = [...html.matchAll(/\{id:'([^']+)',name:'[^']+',cat:'[^']+',c:\[([\d.]+),([\d.]+)\]/g)].map(m => ({ id: m[1], c: [Number(m[2]), Number(m[3])] }));
const lineLength = pts => pts.slice(1).reduce((sum, p, i) => sum + metres(pts[i], p), 0);

// Each step of the path records the segment that arrives at its node. A step that recorded the node it came from instead
// left the drawn line one segment short and moved per-segment shade and crossing flags one segment along.
test('a route\'s drawn line is as long as the route, has no repeated first point and one shade value per segment', () => {
  const router = createWalkRouter(graph);
  let routes = 0;
  for (const a of places) for (const b of places) {
    if (a === b) continue;
    let found;
    try { found = router.route(a.c, b.c); } catch { continue; }
    for (const route of [found.shaded, found.shortest]) {
      routes++;
      assert.ok(Math.abs(lineLength(route.coordinates) - route.metres) <= 1.5, `${a.id} to ${b.id}: drawn ${lineLength(route.coordinates).toFixed(1)} vs ${route.metres}`);
      assert.notDeepEqual(route.coordinates[0], route.coordinates[1]);
      assert.equal(route.coordinates.length, route.segmentShade.length + 1);
    }
  }
  assert.ok(routes >= 300, `routes ${routes}`);
});
