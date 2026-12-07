import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { walkingDestinations } from './v2-destinations.mjs';
import { mapConcerns } from './v2-report-references.mjs';

const load = name => JSON.parse(readFileSync(new URL(`./${name}`, import.meta.url)));
const map = load('brickfields-map.json');
const priority = load('brickfields-priority-roads.json');
const walks = load('brickfields-walk-routes.json');
const [[south, west], [north, east]] = map.bounds;
const inside = ([lng, lat]) => lng >= west && lng <= east && lat >= south && lat <= north;
const metres = (a, b) => Math.hypot((a[0] - b[0]) * 111320 * Math.cos(a[1] * Math.PI / 180), (a[1] - b[1]) * 110574);

assert.match(map.source, /OpenStreetMap/);
assert.ok(map.roads.length > 1000 && map.buildings.length > 1000, 'Extract covers Brickfields streets and buildings');
assert.ok(map.buildings.every(building => building.height > 0 && building.coordinates.length > 2));
const streetNames = new Set(map.roads.map(road => road.name));
for (const name of ['Jalan Tun Sambanthan', 'Jalan Travers', 'Jalan Thambipillay', 'Jalan Scott', 'Jalan Berhala', 'Jalan Vivekananda'])
  assert.ok(streetNames.has(name), `${name} is in the OpenStreetMap extract`);
assert.ok(mapConcerns.every(report => priority.roads.some(road => road.name === report.roadName)));
assert.ok(walkingDestinations.every(place => inside(place.coordinates)), 'Destinations are inside the extract');

// Walking routes: KL Sentral to Little India on mapped ways.
assert.ok(metres(walks.origin.snapped, [101.68652, 3.13411]) < 40, 'Route starts at KL Sentral');
assert.ok(metres(walks.destination.snapped, [101.68404, 3.12905]) < 40, 'Route ends at Little India');
const [cool, usual] = ['cool', 'usual'].map(id => walks.routes.find(route => route.id === id));
for (const route of [cool, usual]) {
  assert.ok(route.coordinates.every(inside), `${route.label} stays inside Brickfields`);
  assert.ok(route.metres > 500 && route.metres < 1500, `${route.label} is a plausible walk (${route.metres} m)`);
  for (let index = 1; index < route.coordinates.length; index++)
    assert.ok(metres(route.coordinates[index - 1], route.coordinates[index]) < 120, `${route.label} has no jumps between points`);
  assert.equal(route.steps.at(-1).text, 'You have arrived');
  assert.ok(route.wayIds.every(id => map.roads.some(road => road.id === id && road.walkable)), `${route.label} uses walkable mapped ways`);
}
assert.ok(cool.shadePercent > usual.shadePercent, 'The Hush route is shadier than the shortest route');
assert.ok(usual.metres <= cool.metres, 'The shortest route is not longer than the shaded one');
console.log(`Brickfields data: ${map.roads.length} roads, ${map.buildings.length} buildings; routes ${usual.metres} m / ${cool.metres} m`);
