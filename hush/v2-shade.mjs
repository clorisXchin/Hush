// Estimated shading and geometry checks for a proposal. Everything here is a simulation from building
// footprints (heights partly estimated), assumed crown sizes and the sun's position; none of it is a
// measurement of temperature or of real shade. Pure functions, no map library.
import { sunPosition, buildingShadow } from './v2-sun.mjs';
import { CROWN, MAPPED_TREE, corridorGeometry, pointAlong, projector, sceneFromPlan } from './v2-intervention.mjs';

// A typical day near the equinox, when the sun is high over Kuala Lumpur at noon.
export const SIMULATION_DATE = '2026-03-21';
export const HOURS = [8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
const SAMPLE_SPACING_M = 2;
const NEAR_M = 250;

const inRing = (point, ring) => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > point[1]) !== (yj > point[1]) && point[0] < (xj - xi) * (point[1] - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};

function distanceToSegment([px, py], [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay;
  const t = dx || dy ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy))) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}
const distanceToRing = (point, ring) => {
  let best = Infinity;
  for (let i = 1; i < ring.length; i++) best = Math.min(best, distanceToSegment(point, ring[i - 1], ring[i]));
  return best;
};

// Ellipse on the ground made by a round crown: the sun's low angle stretches it along the sun's direction.
function crownShadow(xy, crown, sun, sides = 20) {
  const stretch = 1 / Math.sin(Math.max(sun.altitude, 5) * Math.PI / 180);
  const length = crown.height_m * .75 / Math.tan(sun.altitude * Math.PI / 180);
  const away = (sun.azimuth + 180) * Math.PI / 180;
  const centre = [xy[0] + Math.sin(away) * length, xy[1] + Math.cos(away) * length];
  const a = crown.radius_m * stretch, b = crown.radius_m;
  const angle = away;
  return Array.from({ length: sides }, (_, i) => {
    const turn = i / sides * 2 * Math.PI;
    const u = Math.cos(turn) * b, v = Math.sin(turn) * a;
    return [centre[0] + u * Math.cos(angle) + v * Math.sin(angle), centre[1] - u * Math.sin(angle) + v * Math.cos(angle)];
  });
}

// Samples down the middle of the walkway; the shaded share of these is the figure shown.
function walkwaySamples(corridor) {
  const { total } = corridorGeometry(corridor);
  const count = Math.max(2, Math.floor(total / SAMPLE_SPACING_M));
  return Array.from({ length: count + 1 }, (_, i) => pointAlong(corridor, i / count, 0));
}

// Is a point within `limit` metres of the street line (not only of its corner points)?
const nearLine = (xy, points, limit) => points.some((point, i) => i && distanceToSegment(xy, points[i - 1], point) < limit);

// Buildings that can matter: close to the street.
function nearBuildings(buildings, corridor) {
  const { toXY } = projector(corridor[0]);
  const { points } = corridorGeometry(corridor);
  return buildings.map(building => ({ building, ring: building.coordinates.map(toXY) }))
    .filter(({ ring }) => ring.some(vertex => nearLine(vertex, points, NEAR_M)));
}

// scenario: 'existing' (buildings and mapped trees only) or 'proposed' (plus the plan's new trees).
// By default there is no estimate when the sun is 8 degrees or less above the horizon: the shadows are too long to mean much.
// A view that only draws shadows (the 3D preview) can ask for them down to the horizon: `minAltitude` is the lowest sun
// altitude that still gets shapes, and `floorAltitude` caps how long a shadow can get by never projecting from a lower sun.
export function shadeAnalysis({ plan, buildings = [], mappedTrees = [], date = SIMULATION_DATE, hour = 12, scenario = 'proposed', minAltitude = 8, floorAltitude = 0 }) {
  const real = sunPosition(date, hour, plan.corridor[0][1], plan.corridor[0][0]);
  if (real.altitude <= minAltitude) return { sun: real, percent: null, shapes: [], reason: 'The sun is too low for a useful estimate.' };
  const sun = real.altitude < floorAltitude ? { ...real, altitude: floorAltitude } : real;
  const { toXY, toLngLat } = projector(plan.corridor[0]);
  const shapes = [];
  for (const { building } of nearBuildings(buildings, plan.corridor)) {
    const ring = buildingShadow(building.coordinates, building.height || 10, sun, plan.corridor[0]);
    if (ring.length) shapes.push({ type: 'building', ring: ring.map(([lat, lng]) => toXY([lng, lat])) });
  }
  const { points } = corridorGeometry(plan.corridor);
  for (const tree of mappedTrees) {
    const xy = toXY(tree);
    if (nearLine(xy, points, NEAR_M)) shapes.push({ type: 'existing-tree', ring: crownShadow(xy, MAPPED_TREE, sun) });
  }
  if (scenario === 'proposed') {
    const scene = sceneFromPlan(plan);
    for (const tree of scene.trees) shapes.push({ type: 'proposed-tree', id: tree.id, ring: crownShadow(tree.xy, tree, sun) });
    // A roof is directly overhead, so the walkway under a covered walkway counts as shaded whenever the sun is up (a low sun
    // can slant in under the eaves; that is not modelled). A shelter's roof stands beside the walkway and shades its waiting area.
    for (const walkway of scene.walkways) shapes.push({ type: 'covered-walkway', id: walkway.id, ring: walkway.band.map(toXY) });
    for (const shelter of scene.shelters) shapes.push({ type: 'shelter-roof', id: shelter.id, ring: shelter.ring });
  }
  const samples = walkwaySamples(plan.corridor).map(sample => ({ xy: sample.xy, shaded: shapes.some(shape => inRing(sample.xy, shape.ring)) }));
  const shaded = samples.filter(sample => sample.shaded).length;
  return {
    sun, percent: Math.round(shaded / samples.length * 1000) / 10, sample_count: samples.length,
    samples: samples.map(sample => ({ coordinates: toLngLat(sample.xy), shaded: sample.shaded })),
    shapes: shapes.map(shape => ({ type: shape.type, id: shape.id, ring: shape.ring.map(toLngLat) })),
  };
}

// Shaded share of the walkway for each hour, before and after.
export function shadeByHour(input) {
  return HOURS.map(hour => ({ hour,
    existing: shadeAnalysis({ ...input, hour, scenario: 'existing' }).percent,
    proposed: shadeAnalysis({ ...input, hour, scenario: 'proposed' }).percent }));
}

const SEVERITY = { high: 3, medium: 2, low: 1, info: 0 };
export const WALKWAY_CLEAR_M = 1.5;

// Problems that follow from the geometry. Each carries only what the numbers support.
export function findConflicts({ plan, buildings = [], crossings = [], otherRoads = [], hour = 12, date = SIMULATION_DATE }) {
  const { toXY } = projector(plan.corridor[0]);
  const scene = sceneFromPlan(plan);
  const near = nearBuildings(buildings, plan.corridor);
  const roadLines = otherRoads.map(road => road.coordinates.map(toXY));
  const crossingXY = crossings.map(item => toXY(item.coordinates ?? item));
  const found = [];
  const add = (type, severity, item, title, detail) => found.push({ id: `${type}:${item.id}`, type, severity, item_id: item.id,
    coordinates: item.coordinates, title, detail });
  for (const item of scene.trees) {
    const label = 'Tree';
    const inside = near.find(({ ring }) => inRing(item.xy, ring));
    if (inside) { add('building_overlap', 'high', item, `${label} ${item.id} is inside a building footprint`, 'Its position overlaps a mapped building, so it cannot be built there. Move it along the street.'); continue; }
    const gap = Math.min(Infinity, ...near.map(({ ring }) => distanceToRing(item.xy, ring)));
    if (gap < item.radius_m) add('crown_over_building', 'medium', item, `Tree ${item.id}'s crown may reach a building`,
      `A building is ${gap.toFixed(1)} m away and the assumed crown radius is ${item.radius_m} m.`);
    if (Math.abs(item.offset_m) < WALKWAY_CLEAR_M) add('walkway_obstruction', 'high', item, `Tree ${item.id} may block the walkway`,
      `It is ${Math.abs(item.offset_m).toFixed(1)} m from the walkway centreline; a wheelchair or pushchair needs about ${WALKWAY_CLEAR_M} m clear.`);
    else if (Math.abs(item.offset_m) - item.radius_m > 3) add('little_shade_on_walkway', 'low', item, `Tree ${item.id} is far from the walkway`,
      `At ${Math.abs(item.offset_m).toFixed(1)} m back, its shade may not reach the walking line much.`);
    if (crossingXY.some(point => Math.hypot(item.xy[0] - point[0], item.xy[1] - point[1]) < 6))
      add('crossing_clearance', 'medium', item, `${label} ${item.id} is close to a crossing`, 'Within 6 m of a mapped crossing; check that drivers and walkers can still see each other.');
    const road = roadLines.reduce((best, line) => {
      let nearest = Infinity;
      for (let i = 1; i < line.length; i++) nearest = Math.min(nearest, distanceToSegment(item.xy, line[i - 1], line[i]));
      return Math.min(best, nearest);
    }, Infinity);
    if (road < 2.5) add('road_access', 'medium', item, `${label} ${item.id} is close to a road`, `It is ${road.toFixed(1)} m from a mapped road; check vehicle access and sight lines.`);
  }
  for (const item of scene.shelters) {
    const inside = near.find(({ ring }) => inRing(item.xy, ring) || item.ring.some(corner => inRing(corner, ring)));
    if (inside) add('building_overlap', 'high', item, `Shelter ${item.id} overlaps a building footprint`, 'Its roof overlaps a mapped building, so it cannot be built there. Move it along the street.');
  }
  const mature = scene.trees.filter(tree => tree.maturity === 'mature');
  for (let i = 1; i < mature.length; i++) {
    const gap = Math.hypot(mature[i].xy[0] - mature[i - 1].xy[0], mature[i].xy[1] - mature[i - 1].xy[1]);
    if (gap < mature[i].radius_m * 2) add('growth_space', 'low', mature[i], `Trees ${mature[i - 1].id} and ${mature[i].id} are close together`, `${gap.toFixed(1)} m apart; mature crowns of ${mature[i].radius_m * 2} m would overlap.`);
  }
  const shade = shadeAnalysis({ plan, buildings, hour, date, scenario: 'proposed' });
  if (shade.percent !== null && shade.percent < 40) found.push({ id: 'still_exposed', type: 'still_exposed', severity: 'medium', item_id: null,
    coordinates: pointAlong(plan.corridor, .5).coordinates, title: 'Much of the walkway stays in direct sun',
    detail: `The estimate leaves ${(100 - shade.percent).toFixed(0)}% of the walking line in sun at ${String(hour).padStart(2, '0')}:00.` });
  if (scene.trees.length) found.push({ id: 'maintenance', type: 'maintenance', severity: 'info', item_id: null,
    coordinates: pointAlong(plan.corridor, .5).coordinates, title: 'Plan for care and access',
    detail: `${scene.trees.length} tree${scene.trees.length === 1 ? '' : 's'} will need watering and pruning, and a way for crews to reach them.` });
  if (scene.shelters.length || scene.walkways.length) found.push({ id: 'structures', type: 'structures', severity: 'info', item_id: null,
    coordinates: pointAlong(plan.corridor, .5).coordinates, title: 'Check utilities, drainage and ownership',
    detail: `${['the bus stop shelter', 'the covered walkway'].filter((_, i) => [scene.shelters, scene.walkways][i].length).join(' and ').replace(/^t/, 'T')} need${scene.shelters.length && scene.walkways.length ? '' : 's'} a survey of underground services and drainage, and agreement from the land owner${scene.shelters.length ? ' and the bus stop operator' : ''}.` });
  return found.sort((a, b) => SEVERITY[b.severity] - SEVERITY[a.severity]);
}

export { CROWN };
