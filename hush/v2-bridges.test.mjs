import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createWalkRouter, crossoverIndex } from './v2-walk-router.mjs';
const read = name => JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'));
const graph = read('./brickfields-walk-graph.json');
const bridges = read('./brickfields-bridges.json');
const osm = read('./data/osm-brickfields.json');
const html = readFileSync(new URL('./moovit-app.html', import.meta.url), 'utf8');
const metres = (a, b) => Math.hypot((a[0] - b[0]) * 111320 * Math.cos(3.13 * Math.PI / 180), (a[1] - b[1]) * 110574);
const places = [...html.matchAll(/\{id:'([^']+)',name:'[^']+',cat:'[^']+',c:\[([\d.]+),([\d.]+)\]/g)].map(m => ({ id: m[1], c: [Number(m[2]), Number(m[3])] }));
const crossovers = bridges.structures.filter(s => s.kind === 'crossover');
const lineLength = pts => pts.slice(1).reduce((sum, p, i) => sum + metres(pts[i], p), 0);

test('the footbridge file holds 22 crossovers made of 24 ways, and none is a station corridor', () => {
  assert.equal(crossovers.length, 22);
  assert.equal(bridges.counts.crossoverWays, 24);
  assert.equal(crossovers.reduce((n, s) => n + s.wayIds.length, 0), 24);
  const ways = new Map(osm.elements.filter(e => e.type === 'way').map(w => [w.id, w]));
  for (const structure of crossovers) for (const id of structure.wayIds) {
    const tags = ways.get(id).tags;
    assert.ok(tags.bridge, `way ${id} is tagged as a bridge`);
    assert.notEqual(tags.highway, 'corridor', `way ${id} is not a corridor`);
    assert.notEqual(tags.indoor, 'yes', `way ${id} is not indoors`);
  }
});
test('crossoverIndex maps every crossover way to its footbridge and ignores links', () => {
  const index = crossoverIndex(bridges);
  assert.equal(index.size, 24);
  for (const structure of crossovers) for (const way of structure.wayIds) assert.equal(index.get(`way/${way}`), structure.id);
  for (const link of bridges.structures.filter(s => s.kind === 'link')) for (const way of link.wayIds) assert.equal(index.has(`way/${way}`), false);
  assert.equal(crossoverIndex(null).size, 0);
});
test('without footbridge data a route has no bridge spans', () => {
  const route = createWalkRouter(graph).route(places[0].c, places[1].c);
  assert.deepEqual(route.shortest.bridgeSpans, []);
});
test('every bridge span on every place-to-place route lies on its mapped footbridge, with the length of the drawn line', () => {
  const router = createWalkRouter(graph, { crossovers: crossoverIndex(bridges) });
  const byId = new Map(crossovers.map(s => [s.id, s]));
  const used = new Set();
  let routes = 0, withSpans = 0;
  for (const a of places) for (const b of places) {
    if (a === b) continue;
    let found;
    try { found = router.route(a.c, b.c); } catch { continue; }
    for (const route of [found.shaded, found.shortest]) {
      routes++;
      if (route.bridgeSpans.length) withSpans++;
      for (const span of route.bridgeSpans) {
        const structure = byId.get(span.structure);
        assert.ok(structure, `${a.id} to ${b.id}: span names a known footbridge`);
        used.add(span.structure);
        const vertices = structure.lines.flat();
        const points = route.coordinates.slice(span.from, span.to + 1);
        for (const point of points) assert.ok(vertices.some(v => metres(v, point) <= 1.5), `${a.id} to ${b.id}: a span point is on the footbridge`);
        assert.ok(Math.abs(lineLength(points) - span.metres) <= 1.5, `${a.id} to ${b.id}: span length ${span.metres} vs drawn ${lineLength(points).toFixed(1)}`);
        assert.ok(span.at >= 0 && span.at + span.metres <= route.metres + 1);
      }
    }
  }
  assert.equal(routes, 364);
  assert.ok(withSpans > 0 && used.size >= 4, `routes with spans ${withSpans}, footbridges used ${used.size}`);
});
test('stairs mapped at a span end are found for the footbridge over Jalan Tun Sambanthan 4, and only where mapped', () => {
  const long = crossovers.find(s => s.metres >= 85 && s.metres <= 120);
  assert.ok(long.stairs.length > 0);
  const bare = crossovers.filter(s => s.stairs.length === 0);
  assert.equal(bare.length, 22 - bridges.counts.crossoversWithStairsMapped);
});
