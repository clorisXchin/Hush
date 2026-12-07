// Build the Brickfields map, priority streets and walking routes from an OpenStreetMap extract.
// Input: data/osm-brickfields.json (from scripts/fetch-brickfields-osm.mjs, Overpass "out body geom").
// Output: brickfields-map.json, brickfields-priority-roads.json, brickfields-walk-routes.json.
import { readFile, writeFile } from 'node:fs/promises';

const raw = JSON.parse(await readFile(new URL('../data/osm-brickfields.json', import.meta.url), 'utf8'));
const osmBase = raw.osm3s?.timestamp_osm_base?.slice(0, 10) || 'unknown date';
const bounds = [[3.1215, 101.6775], [3.1405, 101.6955]];
const coreBounds = [[101.6805, 3.1255], [101.6915, 3.1372]];
const round = value => Math.round(value * 1e7) / 1e7;
const ways = raw.elements.filter(element => element.type === 'way' && element.geometry);
const points = raw.elements.filter(element => element.type === 'node');

const lonScale = 111320 * Math.cos(3.13 * Math.PI / 180), latScale = 110574;
const metres = ([aLon, aLat], [bLon, bLat]) => Math.hypot((aLon - bLon) * lonScale, (aLat - bLat) * latScale);
const bearing = ([aLon, aLat], [bLon, bLat]) => (Math.atan2((bLon - aLon) * lonScale, (bLat - aLat) * latScale) * 180 / Math.PI + 360) % 360;

// Roads and walkability
const blockedKinds = new Set(['motorway', 'motorway_link', 'trunk', 'trunk_link', 'construction', 'proposed', 'raceway', 'bus_guideway']);
const pathKinds = new Set(['footway', 'path', 'pedestrian', 'steps', 'corridor', 'living_street']);
function walkable(tags) {
  const kind = tags.highway;
  if (blockedKinds.has(kind) || tags.foot === 'no' || tags.foot === 'private') return false;
  if (['private', 'no'].includes(tags.access) && !['yes', 'designated', 'permissive'].includes(tags.foot)) return false;
  if (kind === 'cycleway') return ['yes', 'designated'].includes(tags.foot);
  if (['primary', 'primary_link', 'secondary_link', 'tertiary_link'].includes(kind))
    return Boolean(tags.sidewalk && tags.sidewalk !== 'no' && tags.sidewalk !== 'none' && tags.sidewalk !== 'separate');
  return true;
}
const isCovered = tags => ['yes', 'shelter', 'arcade', 'colonnade'].includes(tags.covered) || tags.indoor === 'yes'
  || tags.highway === 'corridor' || tags.tunnel === 'building_passage';
const roads = ways.filter(way => way.tags?.highway).map(way => ({
  id: `way/${way.id}`, name: way.tags.name || 'Unnamed mapped way', kind: way.tags.highway,
  walkable: walkable(way.tags), surface: way.tags.surface || 'unknown', lit: way.tags.lit || 'unknown',
  sidewalk: way.tags.sidewalk || 'unknown', covered: isCovered(way.tags),
  coordinates: way.geometry.map(point => [round(point.lon), round(point.lat)]),
}));

// Buildings with heights: OSM height, then levels x 3.2 m, then a typical height for the building type.
const typicalHeight = { roof: 4, house: 7, detached: 7, residential: 12, apartments: 36, dormitory: 18, commercial: 14,
  retail: 10, office: 45, hotel: 60, school: 14, university: 18, temple: 9, church: 14, mosque: 12, train_station: 16,
  railway: 12, public: 15, shed: 3, warehouse: 9, service: 4, parking: 12, construction: 12, bridge: 6 };
const buildings = ways.filter(way => way.tags?.building && way.geometry.length > 2).map(way => {
  const tags = way.tags;
  const tagged = parseFloat(tags.height);
  const levels = parseFloat(tags['building:levels']);
  const height = Number.isFinite(tagged) ? tagged : Number.isFinite(levels) ? levels * 3.2 : typicalHeight[tags.building] ?? 9;
  return { id: `way/${way.id}`, kind: tags.building, name: tags.name || null,
    height: Math.round(Math.min(height, 250) * 10) / 10,
    heightSource: Number.isFinite(tagged) ? 'osm-height' : Number.isFinite(levels) ? 'osm-levels' : 'typical-for-type',
    coordinates: way.geometry.map(point => [round(point.lon), round(point.lat)]) };
});

// Trees, crossings, transit stops and named places
const trees = [
  ...points.filter(node => node.tags?.natural === 'tree').map(node => [node.lon, node.lat]),
  ...ways.filter(way => way.tags?.natural === 'tree_row').flatMap(way => way.geometry.map(point => [point.lon, point.lat])),
];
const crossingType = tags => ['traffic_signals'].includes(tags.crossing) || tags['crossing:signals'] === 'yes' ? 'signals'
  : ['zebra', 'marked', 'uncontrolled'].includes(tags.crossing) && tags.crossing !== 'uncontrolled' || tags.crossing_ref === 'zebra' ? 'marked'
  : tags.crossing === 'uncontrolled' && tags['crossing:markings'] && tags['crossing:markings'] !== 'no' ? 'marked'
  : 'unmarked';
const crossingNodes = new Map(points.filter(node => node.tags?.highway === 'crossing')
  .map(node => [String(node.id), { type: crossingType(node.tags), coordinates: [round(node.lon), round(node.lat)] }]));
const centroid = element => element.lat != null ? [element.lon, element.lat]
  : element.geometry.reduce((sum, point) => [sum[0] + point.lon / element.geometry.length, sum[1] + point.lat / element.geometry.length], [0, 0]);
const destinations = raw.elements.filter(element => element.tags?.name && !element.tags.highway && !element.tags.building
    && (element.tags.amenity || element.tags.shop || element.tags.tourism || element.tags.historic || element.tags.leisure))
  .map(element => ({ name: element.tags.name,
    kind: element.tags.amenity || element.tags.shop || element.tags.tourism || element.tags.historic || element.tags.leisure,
    coordinates: centroid(element).map(round), source: `https://www.openstreetmap.org/${element.type}/${element.id}` }));
const stops = points.filter(node => node.tags?.highway === 'bus_stop' || ['station', 'halt'].includes(node.tags?.railway)
    || node.tags?.public_transport === 'station')
  .map(node => ({ id: `node/${node.id}`, name: node.tags.name || 'Bus stop', kind: node.tags.highway === 'bus_stop' ? 'bus' : 'rail',
    coordinates: [round(node.lon), round(node.lat)] }));

// Shade estimate per path segment: covered walkways, nearby mapped trees and tall buildings beside the path.
const buildingBoxes = buildings.filter(building => building.height >= 9 || building.kind === 'roof').map(building => {
  const lons = building.coordinates.map(point => point[0]), lats = building.coordinates.map(point => point[1]);
  return { building, west: Math.min(...lons), east: Math.max(...lons), south: Math.min(...lats), north: Math.max(...lats) };
});
function distanceToRing(point, ring) {
  let best = Infinity;
  for (let index = 1; index < ring.length; index++) {
    const [ax, ay] = [(ring[index - 1][0] - point[0]) * lonScale, (ring[index - 1][1] - point[1]) * latScale];
    const [bx, by] = [(ring[index][0] - point[0]) * lonScale, (ring[index][1] - point[1]) * latScale];
    const dx = bx - ax, dy = by - ay;
    const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return best;
}
function shadeAt(point, covered) {
  if (covered) return 1;
  const pad = 12 / latScale;
  let shade = 0;
  for (const tree of trees) if (Math.abs(tree[1] - point[1]) < pad && metres(tree, point) <= 12) shade += .3;
  for (const box of buildingBoxes) {
    if (point[0] < box.west - pad || point[0] > box.east + pad || point[1] < box.south - pad || point[1] > box.north + pad) continue;
    const distance = distanceToRing(point, box.building.coordinates);
    if (box.building.kind === 'roof' && distance <= 2) shade += .7;
    else if (distance <= Math.min(10, box.building.height * .35)) shade += .3;
  }
  return Math.min(.9, shade);
}

// Walking graph
const nodes = {};
const edges = [];
const adjacency = new Map();
for (const way of ways) {
  if (!way.tags?.highway || !walkable(way.tags) || !way.nodes) continue;
  const covered = isCovered(way.tags);
  const kind = way.tags.highway;
  const roadside = !pathKinds.has(kind) && kind !== 'service';
  for (let index = 1; index < way.nodes.length; index++) {
    const a = String(way.nodes[index - 1]), b = String(way.nodes[index]);
    const from = [way.geometry[index - 1].lon, way.geometry[index - 1].lat];
    const to = [way.geometry[index].lon, way.geometry[index].lat];
    nodes[a] = from.map(round); nodes[b] = to.map(round);
    const length = metres(from, to);
    const shade = shadeAt([(from[0] + to[0]) / 2, (from[1] + to[1]) / 2], covered);
    const penalty = covered ? .8 : kind === 'steps' ? 1.2 : roadside ? (way.tags.sidewalk && way.tags.sidewalk !== 'no' ? 1.15 : 1.4) : 1;
    const edge = { a, b, length, shade, penalty, way: `way/${way.id}`, name: way.tags.name || null, kind, covered,
      bridge: way.tags.bridge === 'yes' && pathKinds.has(kind),
      crossing: way.tags.footway === 'crossing' ? crossingType(way.tags) : null };
    edges.push([a, b, Math.round(length * 100) / 100, penalty]);
    for (const [from_, to_] of [[a, b], [b, a]]) {
      if (!adjacency.has(from_)) adjacency.set(from_, []);
      adjacency.get(from_).push({ to: to_, edge });
    }
  }
}

function nearestGraphNode(point) {
  let best = null, distance = Infinity;
  for (const [id, coordinates] of Object.entries(nodes)) {
    if (!adjacency.has(id)) continue;
    const current = metres(point, coordinates);
    if (current < distance) { best = id; distance = current; }
  }
  return best;
}

function shortestPath(start, goal, cost) {
  const best = new Map([[start, 0]]), previous = new Map(), heap = [[0, start]], done = new Set();
  while (heap.length) {
    heap.sort((x, y) => x[0] - y[0]);
    const [total, node] = heap.shift();
    if (done.has(node)) continue;
    if (node === goal) break;
    done.add(node);
    for (const { to, edge } of adjacency.get(node) || []) {
      const next = total + cost(edge, to);
      if (next < (best.get(to) ?? Infinity)) { best.set(to, next); previous.set(to, { node, edge }); heap.push([next, to]); }
    }
  }
  if (!previous.has(goal)) throw new Error(`No walking route from ${start} to ${goal}`);
  const steps = [];
  for (let node = goal; node !== start; node = previous.get(node).node) steps.unshift({ node, ...previous.get(node) });
  return steps;
}

const crossingCost = { signals: 18, marked: 10, unmarked: 250 };
function crossingAt(step) {
  return step.edge.crossing || crossingNodes.get(step.node)?.type || null;
}
const turnWord = angle => {
  const delta = ((angle + 540) % 360) - 180;
  if (Math.abs(delta) < 30) return 'Continue';
  if (Math.abs(delta) > 135) return 'Make a U-turn';
  return `${Math.abs(delta) > 100 ? 'Turn sharp' : Math.abs(delta) < 55 ? 'Bear' : 'Turn'} ${delta < 0 ? 'left' : 'right'}`;
};
const wayLabel = edge => edge.name || (edge.bridge ? 'the pedestrian bridge' : edge.covered ? 'the covered walkway' : edge.crossing ? 'the crossing'
  : edge.kind === 'steps' ? 'the steps' : pathKinds.has(edge.kind) ? 'the footpath' : 'the road');

function describeRoute(id, label, steps, start) {
  const coordinates = [nodes[start]];
  const shades = [];
  const crossings = { signals: 0, marked: 0, unmarked: 0 };
  const crossingPoints = [];
  const bridgePoints = [];
  let length = 0, shadedLength = 0;
  const instructions = [{ at: 0, text: `Head ${['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'][Math.round(bearing(nodes[start], nodes[steps[0].node]) / 45) % 8]} on ${wayLabel(steps[0].edge)}` }];
  let lastLabel = wayLabel(steps[0].edge);
  steps.forEach((step, index) => {
    const from = coordinates.at(-1), to = nodes[step.node];
    const crossing = crossingAt(step);
    if (crossing && index > 0) {
      crossings[crossing] += 1;
      crossingPoints.push({ type: crossing, at: Math.round(length), coordinates: nodes[step.node] });
      const road = steps.slice(index).find(item => item.edge.name && !pathKinds.has(item.edge.kind))?.edge.name;
      instructions.push({ at: Math.round(length), text: crossing === 'unmarked'
        ? 'Cross with care: there is no marked crossing here' : `Cross at the ${crossing === 'signals' ? 'signalised' : 'marked'} crossing` });
      void road;
    }
    if (step.edge.bridge && !steps[index - 1]?.edge.bridge) {
      let span = 0;
      for (let next = index; next < steps.length && steps[next].edge.bridge; next++) span += steps[next].edge.length;
      bridgePoints.push({ at: Math.round(length), metres: Math.round(span), coordinates: from.map(round) });
      instructions.push({ at: Math.round(length), text: `Take the pedestrian bridge (${Math.round(span)} m)` });
      lastLabel = wayLabel(step.edge);
    }
    const currentLabel = wayLabel(step.edge);
    if (index > 0 && currentLabel !== lastLabel && !step.edge.crossing) {
      const before = bearing(coordinates.at(-2) || from, from), after = bearing(from, to);
      instructions.push({ at: Math.round(length), text: `${turnWord(after - before)} onto ${currentLabel}` });
      lastLabel = currentLabel;
    }
    length += step.edge.length;
    shadedLength += step.edge.length * step.edge.shade;
    shades.push(Math.round(step.edge.shade * 100) / 100);
    coordinates.push(to);
  });
  instructions.push({ at: Math.round(length), text: 'You have arrived' });
  // Mapped trees within 20 m of the route, shown as tree icons beside it.
  const treePoints = trees.filter(tree => coordinates.some(point => metres(tree, point) <= 20)).map(tree => tree.map(round));
  const merged = instructions.filter((item, index) => index === 0 || item.at - instructions[index - 1].at > 8 || index === instructions.length - 1);
  return { id, label, metres: Math.round(length), minutes: Math.ceil(length / 80), wayIds: [...new Set(steps.map(step => step.edge.way))],
    shadePercent: Math.round(100 * shadedLength / length), crossings, crossingPoints, bridgePoints, treePoints, coordinates, segmentShade: shades, steps: merged };
}

const origin = { name: 'KL Sentral (Brickfields exit)', coordinates: [101.68652, 3.13411], source: 'https://www.openstreetmap.org/node/5391767170' };
const destination = { name: 'Little India, Jalan Tun Sambanthan', coordinates: [101.6840403, 3.1290537], source: 'https://www.openstreetmap.org/node/4327707896' };
const startNode = nearestGraphNode(origin.coordinates);
const goalNode = nearestGraphNode(destination.coordinates);
const shortest = shortestPath(startNode, goalNode, edge => edge.length);
const shaded = shortestPath(startNode, goalNode, (edge, to) => edge.length * edge.penalty * (1 + 1.6 * (1 - edge.shade))
  + (crossingCost[edge.crossing || crossingNodes.get(to)?.type] || 0));
const routes = {
  source: `OpenStreetMap contributors, Overpass extract ${osmBase}`,
  method: 'Shortest route by distance; Hush shaded route weights each segment by estimated shade (covered walkways, mapped trees within 12 m, tall buildings beside the path) and crossing type. Walking time at 80 m per minute.',
  origin: { ...origin, snapped: nodes[startNode] }, destination: { ...destination, snapped: nodes[goalNode] },
  routes: [describeRoute('cool', 'Hush shaded route', shaded, startNode), describeRoute('usual', 'Shortest route', shortest, startNode)],
};

// Priority streets inside the core Brickfields area
const priorityKinds = new Set(['secondary', 'tertiary', 'unclassified', 'residential', 'living_street', 'pedestrian', 'footway', 'path']);
const inCore = ([lon, lat]) => lon >= coreBounds[0][0] && lon <= coreBounds[1][0] && lat >= coreBounds[0][1] && lat <= coreBounds[1][1];
const lineLength = coordinates => coordinates.slice(1).reduce((sum, point, index) => sum + metres(coordinates[index], point), 0);
const priorityRoads = roads.filter(road => road.walkable && priorityKinds.has(road.kind) && road.coordinates.some(inCore)
  && !road.covered && (!pathKinds.has(road.kind) || road.name !== 'Unnamed mapped way' || lineLength(road.coordinates) >= 35))
  .map(({ id, name, kind, coordinates }) => ({ id, name, kind, coordinates }));

const mapData = {
  source: `OpenStreetMap contributors, Overpass extract ${osmBase}`, bounds,
  center: [round((bounds[0][0] + bounds[1][0]) / 2), round((bounds[0][1] + bounds[1][1]) / 2)],
  roads, buildings, destinations, stops,
  crossings: [...crossingNodes.entries()].map(([id, crossing]) => ({ id: `node/${id}`, ...crossing })),
  trees: trees.map(point => point.map(round)), nodes, edges,
};
await writeFile(new URL('../brickfields-map.json', import.meta.url), JSON.stringify(mapData));
await writeFile(new URL('../brickfields-priority-roads.json', import.meta.url),
  JSON.stringify({ source: mapData.source, bounds: coreBounds, roads: priorityRoads }));
await writeFile(new URL('../brickfields-walk-routes.json', import.meta.url), JSON.stringify(routes, null, 1));

console.log(`roads ${roads.length} (walkable ${roads.filter(road => road.walkable).length}), buildings ${buildings.length}, trees ${trees.length}, crossings ${crossingNodes.size}, stops ${stops.length}, destinations ${destinations.length}`);
console.log(`graph nodes ${Object.keys(nodes).length}, edges ${edges.length}; priority roads ${priorityRoads.length}`);
for (const route of routes.routes) console.log(`${route.label}: ${route.metres} m, ${route.minutes} min, ${route.shadePercent}% shaded, crossings ${JSON.stringify(route.crossings)}\n  ${route.steps.map(step => `${step.at}m ${step.text}`).join('\n  ')}`);
