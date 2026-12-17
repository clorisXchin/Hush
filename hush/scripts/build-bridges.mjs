// Classifies the pedestrian bridges in the Brickfields OpenStreetMap extract and groups them into structures.
// crossover: a footway on a bridge that passes over a road or railway (found by geometry, not by a tag).
// link: any other pedestrian bridge or corridor (station and mall links, indoor corridors).
// Input: data/osm-brickfields.json (or the path given as the first argument).
// Output: brickfields-bridges.json (or the path given as the second argument). The app draws the crossovers; the links are kept for counting.
// Run: node scripts/build-bridges.mjs
import { readFileSync, writeFileSync } from 'node:fs';
const raw = JSON.parse(readFileSync(process.argv[2] || new URL('../data/osm-brickfields.json', import.meta.url), 'utf8'));
const kx = 111320 * Math.cos(3.13 * Math.PI / 180), ky = 110574;
const ways = raw.elements.filter(e => e.type === 'way' && e.geometry && e.tags);
const round = v => Math.round(v * 1e7) / 1e7;
const xy = p => [p.lon * kx, p.lat * ky];
const PED = new Set(['footway', 'path', 'pedestrian', 'steps', 'corridor']);
const layerOf = w => Number(w.tags.layer || 0);
const lengthOf = pts => pts.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]), 0);
const cross = (a, b, c, d) => {
  const o = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  return o(c, d, a) * o(c, d, b) < 0 && o(a, b, c) * o(a, b, d) < 0;
};
// What lies under a way: roads and railways at a lower layer that its line crosses.
const underKind = o => o.tags.railway ? 'rail'
  : o.tags.highway && !PED.has(o.tags.highway) && !['cycleway', 'service'].includes(o.tags.highway) ? 'road'
  : o.tags.highway === 'service' ? 'service' : null;
function under(bridge) {
  const pts = bridge.geometry.map(xy), found = new Map();
  for (const o of ways) {
    if (o === bridge || o.tags.tunnel) continue;
    const kind = underKind(o);
    if (!kind) continue;
    if (o.tags.bridge && layerOf(o) >= layerOf(bridge)) continue;
    if (o.tags.layer && layerOf(o) >= layerOf(bridge) && layerOf(bridge) > 0) continue;
    const q = o.geometry.map(xy);
    let hit = false;
    for (let i = 1; i < pts.length && !hit; i++) for (let j = 1; j < q.length; j++) if (cross(pts[i - 1], pts[i], q[j - 1], q[j])) { hit = true; break; }
    if (hit) { const set = found.get(kind) ?? new Set(); if (o.tags.name) set.add(o.tags.name); found.set(kind, set); }
  }
  return found;
}
const bridgeWays = ways.filter(w => w.tags.bridge && PED.has(w.tags.highway));
const items = bridgeWays.map(w => {
  const hits = under(w);
  const overRoadOrRail = hits.has('road') || hits.has('rail');
  const crossover = overRoadOrRail && w.tags.highway !== 'corridor' && w.tags.indoor !== 'yes';
  return { w, crossover, over: [...(hits.get('road') ?? []), ...(hits.get('rail') ? ['railway'] : [])] };
});
// Group ways into structures: ways that share an OpenStreetMap node are one structure.
const parent = new Map(items.map(i => [i.w.id, i.w.id]));
const find = x => { while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); } return x; };
const owner = new Map();
for (const { w, crossover } of items) for (const n of w.nodes) {
  const key = n;
  const prev = owner.get(key);
  if (prev && prev.crossover === crossover) parent.set(find(w.id), find(prev.id));
  else if (!prev) owner.set(key, { id: w.id, crossover });
}
const stairs = ways.filter(w => w.tags.highway === 'steps');
const endNear = (stair, pts) => stair.geometry.some(s => pts.some(p => Math.hypot((s.lon - p.lon) * kx, (s.lat - p.lat) * ky) <= 4));
const groups = new Map();
for (const i of items) { const k = find(i.w.id); (groups.get(k) ?? groups.set(k, []).get(k)).push(i); }
const structures = [];
for (const members of groups.values()) {
  const crossover = members.some(m => m.crossover);
  const nodeIds = new Set(members.flatMap(m => m.w.nodes));
  const pts = members.flatMap(m => m.w.geometry);
  const near = stairs.filter(s => s.nodes.some(n => nodeIds.has(n)) || endNear(s, pts));
  const mid = s => s.geometry[Math.floor(s.geometry.length / 2)];
  structures.push({
    id: Math.min(...members.map(m => m.w.id)),
    kind: crossover ? 'crossover' : 'link',
    wayIds: members.map(m => m.w.id),
    // One polyline per OpenStreetMap way, [lng, lat], rounded the same way as the walking graph so route segments match.
    lines: members.map(m => m.w.geometry.map(p => [round(p.lon), round(p.lat)])),
    metres: Math.round(members.reduce((s, m) => s + lengthOf(m.w.geometry.map(xy)), 0)),
    over: [...new Set(members.flatMap(m => m.over))],
    name: members.map(m => m.w.tags.name).find(Boolean) ?? null,
    layer: Math.max(...members.map(m => layerOf(m.w))),
    covered: members.some(m => m.w.tags.covered === 'yes'),
    // Stairs mapped at an end of the structure: where they are, and how many steps if OpenStreetMap says.
    stairs: near.map(s => ({ at: [round(mid(s).lon), round(mid(s).lat)], line: s.geometry.map(p => [round(p.lon), round(p.lat)]),
      count: Number(s.tags.step_count) || null, handrail: s.tags.handrail ?? null, escalator: Boolean(s.tags.conveying), ramp: s.tags.ramp ?? null })),
  });
}
structures.sort((a, b) => b.metres - a.metres);
const out = {
  extract: raw.osm3s?.timestamp_osm_base ?? null,
  counts: {
    pedestrianBridgeWays: bridgeWays.length,
    crossoverWays: items.filter(i => i.crossover).length,
    crossoverStructures: structures.filter(s => s.kind === 'crossover').length,
    linkStructures: structures.filter(s => s.kind === 'link').length,
    crossoversWithStairsMapped: structures.filter(s => s.kind === 'crossover' && s.stairs.length).length,
    crossoversWithEscalatorMapped: structures.filter(s => s.kind === 'crossover' && s.stairs.some(x => x.escalator)).length,
    crossoversMappedCovered: structures.filter(s => s.kind === 'crossover' && s.covered).length,
    liftsMappedInExtract: raw.elements.filter(e => e.type === 'node' && (e.tags?.highway === 'elevator' || e.tags?.elevator === 'yes')).length,
    wheelchairTagsOnBridges: bridgeWays.filter(w => w.tags.wheelchair).length,
  },
  structures,
};
writeFileSync(process.argv[3] || new URL('../brickfields-bridges.json', import.meta.url), JSON.stringify(out));
console.log(`${out.counts.crossoverStructures} crossover footbridges (${out.counts.crossoverWays} ways), ${out.counts.crossoversWithStairsMapped} with stairs mapped, ${out.counts.linkStructures} station and mall links`);
