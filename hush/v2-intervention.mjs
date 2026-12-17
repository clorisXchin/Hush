// Turns a saved proposal plan into things that can be drawn and checked.
// A plan stores positions along the street (`along`, 0 to 1) and sideways (`offset_m`), not map
// coordinates, so the same plan works for the proposal screens, the 3D view and the shade checks.
// Pure functions, no map library.

// Assumed sizes. Real crowns depend on species, soil and care, so these are planning assumptions that
// the screens label as such.
export const CROWN = {
  young: { height_m: 3.5, radius_m: 1.2 },
  mature: { height_m: 9, radius_m: 4 },
};
export const MAPPED_TREE = { height_m: 7, radius_m: 3 };
// How long a planted tree is assumed to take to reach the "grown" size above. One figure for every species: Bunga Tanjung is a slow
// grower (council guides say it takes about 20 years to mature fully) and Bungor Raya is faster, and the grown size here (9 m) is below
// what these species can reach, so 15 years is a middle assumption. It is not a forecast: soil, care and species change it.
export const GROWTH_YEARS = 15;
// "Planting day", "About 8 years after planting": the age that goes with a point on the growth slider (0 to 1).
export function ageText(growth) {
  const g = Math.min(1, Math.max(0, Number(growth) || 0));
  if (g === 0) return 'Planting day';
  const years = Math.max(1, Math.round(g * GROWTH_YEARS));
  return `About ${years} year${years === 1 ? '' : 's'} after planting`;
}
// Assumed sizes of the built items. A bus stop shelter is a roof over a waiting area beside the walkway; a covered walkway is a
// roof directly over the walking line. Planning assumptions, to be replaced by the council's own designs.
export const SHELTER = { length_m: 4, depth_m: 1.8, height_m: 2.6 };
export const WALKWAY = { width_m: 3, height_m: 2.8 };
// A tree part way between planted (0) and fully grown (1): the crown grows in a straight line between the two assumed
// sizes. Used by views that let the viewer slide the tree's age; saved plans only say young or mature.
export const crownAt = growth => {
  const g = Math.min(1, Math.max(0, Number(growth) || 0));
  return { height_m: CROWN.young.height_m + (CROWN.mature.height_m - CROWN.young.height_m) * g,
    radius_m: CROWN.young.radius_m + (CROWN.mature.radius_m - CROWN.young.radius_m) * g };
};

const metresPerLng = lat => 111320 * Math.cos(lat * Math.PI / 180);
const METRES_PER_LAT = 110574;

// Local flat metres around an origin, fine for a street-sized area.
export function projector(origin) {
  const mx = metresPerLng(origin[1]);
  return {
    toXY: ([lng, lat]) => [(lng - origin[0]) * mx, (lat - origin[1]) * METRES_PER_LAT],
    toLngLat: ([x, y]) => [origin[0] + x / mx, origin[1] + y / METRES_PER_LAT],
  };
}

export function corridorGeometry(corridor) {
  const { toXY } = projector(corridor[0]);
  const points = corridor.map(toXY);
  const lengths = [0];
  for (let i = 1; i < points.length; i++) lengths.push(lengths[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  return { points, lengths, total: lengths.at(-1) };
}

// Position and direction at `along` (0 to 1) with a sideways offset in metres (positive is to the left
// of the direction of travel).
export function pointAlong(corridor, along, offsetM = 0) {
  const { toLngLat } = projector(corridor[0]);
  const { points, lengths, total } = corridorGeometry(corridor);
  const target = Math.min(1, Math.max(0, along)) * total;
  let i = 1;
  while (i < points.length - 1 && lengths[i] < target) i++;
  const [a, b] = [points[i - 1], points[i]];
  const span = lengths[i] - lengths[i - 1] || 1;
  const t = (target - lengths[i - 1]) / span;
  const dx = (b[0] - a[0]) / span, dy = (b[1] - a[1]) / span;
  const x = a[0] + (b[0] - a[0]) * t - dy * offsetM;
  const y = a[1] + (b[1] - a[1]) * t + dx * offsetM;
  return { xy: [x, y], coordinates: toLngLat([x, y]), bearing: (Math.atan2(dx, dy) * 180 / Math.PI + 360) % 360 };
}

// Where a map point sits relative to the walkway: `along` (0 to 1), metres from the start, the
// distance from the line and the side (positive is left of the direction of travel, as `offset_m`).
export function projectOnto(corridor, lngLat) {
  const { toXY } = projector(corridor[0]);
  const { points, lengths, total } = corridorGeometry(corridor);
  const p = toXY(lngLat);
  let best = { distance_m: Infinity, metres: 0, offset_m: 0 };
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1], points[i]];
    const dx = b[0] - a[0], dy = b[1] - a[1], span = Math.hypot(dx, dy) || 1;
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (span * span)));
    const x = a[0] + dx * t, y = a[1] + dy * t;
    const distance = Math.hypot(p[0] - x, p[1] - y);
    if (distance < best.distance_m) {
      const side = Math.sign(-dy * (p[0] - a[0]) + dx * (p[1] - a[1])) || 1;
      best = { distance_m: distance, metres: lengths[i - 1] + span * t, offset_m: side * distance };
    }
  }
  return { ...best, along: total ? best.metres / total : 0, total_m: total };
}

// A stretch of the walking line (a footpath repair, a covered walkway) is drawn as a band between two distances.
export function bandAlong(corridor, item, defaultWidth = 2) {
  const { total } = corridorGeometry(corridor);
  const from = Math.max(0, Math.min(item.from_m, item.to_m)), to = Math.min(total, Math.max(item.from_m, item.to_m));
  const steps = Math.max(2, Math.ceil((to - from) / 2));
  const half = (item.width_m || defaultWidth) / 2;
  const at = (metres, side) => pointAlong(corridor, total ? metres / total : 0, side * half).coordinates;
  const left = [], right = [];
  for (let i = 0; i <= steps; i++) {
    const metres = from + (to - from) * i / steps;
    left.push(at(metres, 1));
    right.push(at(metres, -1));
  }
  return [...left, ...right.reverse()];
}
export const repairBand = (corridor, repair) => bandAlong(corridor, repair, 2);
// Points down the walking line between two distances, about `step` metres apart (for drawing a roof over it in 3D).
export function linePoints(corridor, fromM, toM, step = 2) {
  const { total } = corridorGeometry(corridor);
  const from = Math.max(0, Math.min(fromM, toM)), to = Math.min(total, Math.max(fromM, toM));
  const count = Math.max(1, Math.ceil((to - from) / step));
  return Array.from({ length: count + 1 }, (_, i) => pointAlong(corridor, total ? (from + (to - from) * i / count) / total : 0, 0).coordinates);
}
// The roof of a bus stop shelter as a rectangle in local metres: its long side runs along the street (`bearing`, degrees clockwise from north).
export function shelterRing(xy, bearing, size = SHELTER) {
  const b = bearing * Math.PI / 180, along = [Math.sin(b), Math.cos(b)], across = [-Math.cos(b), Math.sin(b)];
  return [[1, 1], [1, -1], [-1, -1], [-1, 1]].map(([a, c]) => [
    xy[0] + along[0] * a * size.length_m / 2 + across[0] * c * size.depth_m / 2,
    xy[1] + along[1] * a * size.length_m / 2 + across[1] * c * size.depth_m / 2]);
}
// The drawable objects of a plan. `status` is 'proposed' so the views can tell them from existing ones.
export function sceneFromPlan(plan) {
  const trees = plan.trees.map(tree => {
    const where = pointAlong(plan.corridor, tree.along, tree.offset_m);
    // `growth` (0 to 1) is a view setting that overrides the saved young or mature size.
    const size = Number.isFinite(tree.growth) ? crownAt(tree.growth) : CROWN[tree.maturity] ?? CROWN.young;
    return { id: tree.id, kind: 'tree', status: 'proposed', species: tree.species, maturity: tree.maturity,
      coordinates: where.coordinates, xy: where.xy, offset_m: tree.offset_m, along: tree.along, ...size };
  });
  const repairs = (plan.repairs || []).map(repair => {
    const { total } = corridorGeometry(plan.corridor);
    const middle = pointAlong(plan.corridor, total ? (repair.from_m + repair.to_m) / 2 / total : .5, 0);
    return { id: repair.id, kind: 'repair', status: 'proposed', from_m: repair.from_m, to_m: repair.to_m, width_m: repair.width_m || 2,
      coordinates: middle.coordinates, xy: middle.xy, band: repairBand(plan.corridor, repair), addresses: repair.addresses || [] };
  });
  const shelters = (plan.shelters || []).map(shelter => {
    const where = pointAlong(plan.corridor, shelter.along, shelter.offset_m);
    return { id: shelter.id, kind: 'shelter', status: 'proposed', stop_name: shelter.stop_name || null, coordinates: where.coordinates, xy: where.xy,
      bearing: where.bearing, offset_m: shelter.offset_m, along: shelter.along, ring: shelterRing(where.xy, where.bearing), ...SHELTER };
  });
  const walkways = (plan.walkways || []).map(walkway => {
    const { total } = corridorGeometry(plan.corridor);
    const middle = pointAlong(plan.corridor, total ? (walkway.from_m + walkway.to_m) / 2 / total : .5, 0);
    return { id: walkway.id, kind: 'walkway', status: 'proposed', from_m: walkway.from_m, to_m: walkway.to_m, width_m: walkway.width_m || WALKWAY.width_m,
      coordinates: middle.coordinates, xy: middle.xy, band: bandAlong(plan.corridor, walkway, WALKWAY.width_m), path: linePoints(plan.corridor, walkway.from_m, walkway.to_m),
      height_m: WALKWAY.height_m, addresses: walkway.addresses || [] };
  });
  return { trees, repairs, shelters, walkways };
}
