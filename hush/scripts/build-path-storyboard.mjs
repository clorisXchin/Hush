// Fills the data block of storyboard/path-in-3d.html: Jalan Tun Sambanthan with Plan C, taken from the same code the
// planner uses (the street, the buildings near it, the new trees, covered walkway and shelter, and which walkway
// samples are in sun or shade at 9:00, 12:00 and 15:00). Run: node hush/scripts/build-path-storyboard.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { siteFromMap, localSite } from '../v2-site.mjs';
import { planLayout } from '../v2-plan-layout.mjs';
import { sceneFromPlan, projector, corridorGeometry, pointAlong } from '../v2-intervention.mjs';
import { shadeAnalysis } from '../v2-shade.mjs';

const HOURS = [9, 12, 15];
const SHOW_M = 150;                         // the storyboard shows the first 150 m of the street
const map = JSON.parse(readFileSync(new URL('../brickfields-map.json', import.meta.url), 'utf8'));
const road = map.roads.find(item => item.id === 'way/656394645');
const site = siteFromMap(map);
const { plan } = planLayout(road, 'c', site, { budget: 100000 });
const local = localSite(site, plan.corridor);
const scene = sceneFromPlan(plan);
const { toXY, toLngLat } = projector(plan.corridor[0]);
const round = ([lng, lat]) => [Number(lng.toFixed(7)), Number(lat.toFixed(7))];
const ring = points => points.map(toLngLat).map(round);
const near = (xy, limit) => Math.hypot(xy[0], xy[1]) < limit;
const startXY = [0, 0];

// Walkway samples (every 2 m) with their sun/shade at each hour, for the stretch shown.
const flags = {};
let coordinates = null;
for (const hour of HOURS) {
  const result = shadeAnalysis({ plan, buildings: local.buildings, mappedTrees: local.mappedTrees, hour, scenario: 'proposed' });
  const keep = result.samples.filter((_, index) => index * (corridorGeometry(plan.corridor).total / (result.samples.length - 1)) <= SHOW_M);
  coordinates ??= keep.map(sample => round(sample.coordinates));
  flags[hour] = keep.map(sample => (sample.shaded ? '1' : '0')).join('');
}
// Square posts (0.2 m) every 3 m along both edges of the covered walkway, and at the corners of the shelter.
const square = (xy, half = .1) => ring([[xy[0] - half, xy[1] - half], [xy[0] + half, xy[1] - half], [xy[0] + half, xy[1] + half], [xy[0] - half, xy[1] + half]]);
const roof = scene.walkways[0];
const posts = [];
const line = roof.path.map(point => toXY(point));
let run = 0;
for (let i = 1; i < line.length; i++) {
  const [ax, ay] = line[i - 1], [bx, by] = line[i], length = Math.hypot(bx - ax, by - ay) || 1;
  const nx = -(by - ay) / length, ny = (bx - ax) / length;
  run += length;
  if (run >= 3 || i === line.length - 1) {
    run = 0;
    for (const side of [-1, 1]) posts.push(square([bx + nx * side * roof.width_m / 2, by + ny * side * roof.width_m / 2]));
  }
}
const shelter = scene.shelters[0];
const circle = (xy, radius, sides = 14) => ring(Array.from({ length: sides }, (_, i) => [xy[0] + Math.cos(i / sides * 2 * Math.PI) * radius, xy[1] + Math.sin(i / sides * 2 * Math.PI) * radius]));
const data = {
  street: plan.street, plan: 'Plan C', center: round(pointAlong(plan.corridor, 30 / corridorGeometry(plan.corridor).total, 0).coordinates),
  bearing: Math.round(pointAlong(plan.corridor, .1, 0).bearing), show_m: SHOW_M,
  corridor: plan.corridor.map(round),
  samples: { coordinates, flags },
  roof: { ring: roof.band.map(round), from_m: roof.from_m, to_m: roof.to_m, height: roof.height_m, posts },
  shelter: { ring: ring(shelter.ring), name: shelter.stop_name, height: shelter.height_m, posts: shelter.ring.map(corner => square(corner)) },
  trees: scene.trees.filter(tree => near(tree.xy, 1e9) && Math.hypot(tree.xy[0] - startXY[0], tree.xy[1] - startXY[1]) < SHOW_M + 20)
    .map(tree => ({ trunk: circle(tree.xy, .22, 8), canopy: circle(tree.xy, 1.2), height: tree.height_m })),
  buildings: map.buildings.filter(item => item.coordinates.some(point => near(toXY(point), 170)))
    .map(item => ({ ring: item.coordinates.map(round), height: item.height || 10 })),
  roads: map.roads.filter(item => item.coordinates.some(point => near(toXY(point), 190))).map(item => ({ kind: item.kind, walkable: item.walkable, points: item.coordinates.map(round) })),
  stats: Object.fromEntries(HOURS.map(hour => {
    const text = flags[hour], shaded = [...text].filter(char => char === '1').length;
    return [hour, { shaded_m: Math.round(shaded * 2), sun_m: Math.round((text.length - shaded) * 2) }];
  })),
};
const target = new URL('../../storyboard/path-in-3d.html', import.meta.url);
const html = readFileSync(target, 'utf8');
const next = html.replace(/\/\* DATA START \*\/[\s\S]*?\/\* DATA END \*\//, `/* DATA START */\nconst DATA = ${JSON.stringify(data)};\n/* DATA END */`);
if (next === html && !html.includes('/* DATA START */')) throw Error('The data markers are missing from storyboard/path-in-3d.html');
writeFileSync(target, next);
console.log(`storyboard/path-in-3d.html updated: ${coordinates.length} samples, ${data.buildings.length} buildings, ${data.roads.length} roads, ${data.trees.length} trees`);
