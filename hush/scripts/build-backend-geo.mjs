// Copies the shared geometry modules and a trimmed Brickfields map into backend/ai/geo/, so the Lambda
// can place items, check them and estimate shade with exactly the same code as the browser.
// Run after changing any of the modules below: node hush/scripts/build-backend-geo.mjs
// A test (backend/ai/geo.test.mjs) fails if the copies are out of date.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

export const SHARED = ['v2-sun.mjs', 'v2-intervention.mjs', 'v2-shade.mjs', 'v2-site.mjs', 'v2-plan-build.mjs'];
const hush = new URL('../', import.meta.url);
const target = new URL('../../backend/ai/geo/', import.meta.url);

export function trimmedMap() {
  const data = JSON.parse(readFileSync(new URL('brickfields-map.json', hush), 'utf8'));
  const point = ([lng, lat]) => [Number(lng.toFixed(6)), Number(lat.toFixed(6))];
  return {
    source: 'Trimmed from hush/brickfields-map.json (OpenStreetMap, heights partly estimated) by hush/scripts/build-backend-geo.mjs',
    buildings: data.buildings.map(item => ({ coordinates: item.coordinates.map(point), height: item.height, name: item.name || '' })),
    trees: data.trees.map(point),
    crossings: data.crossings.map(item => point(item.coordinates ?? item)),
    otherRoads: data.roads.filter(road => !road.walkable).map(road => ({ coordinates: road.coordinates.map(point) })),
    stops: data.stops.filter(stop => stop.kind === 'bus').map(stop => ({ id: stop.id, name: stop.name, coordinates: point(stop.coordinates), shelter: stop.shelter ?? null })),
  };
}

if (process.argv[1]?.endsWith('build-backend-geo.mjs')) {
  mkdirSync(target, { recursive: true });
  for (const name of SHARED) copyFileSync(new URL(name, hush), new URL(name, target));
  writeFileSync(new URL('brickfields-geo.json', target), JSON.stringify(trimmedMap()));
  console.log('backend/ai/geo updated');
}
