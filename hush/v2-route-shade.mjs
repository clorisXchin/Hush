// Shade estimate for any walking route, scored against the Brickfields map data (brickfields-map.json).
// The rules match scripts/build-brickfields.mjs: a covered walkway is fully shaded, each mapped tree within
// 12 m adds .3, and a building beside the path adds .3 (a mapped roof within 2 m adds .7), capped at .9.
// This is an estimate from mapped features. It is not a measurement and it ignores the time of day.
// A route that leaves the mapped area gets no shade figure at all, so missing data never reads as "0% shaded".
const MAX_PIECE_M = 12;
const COVERED_NEAR_M = 4;

const scales = lat => ({ kx: 111320 * Math.cos((lat * Math.PI) / 180), ky: 110574 });

function distanceToPath(point, path, kx, ky) {
  let best = Infinity;
  for (let i = 1; i < path.length; i++) {
    const ax = (path[i - 1][0] - point[0]) * kx, ay = (path[i - 1][1] - point[1]) * ky;
    const dx = (path[i][0] - point[0]) * kx - ax, dy = (path[i][1] - point[1]) * ky - ay;
    const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return best;
}

export function createShadeScorer(data) {
  const [[south, west], [north, east]] = data.bounds;
  const { kx, ky } = scales(3.13);
  const pad = 12 / ky;
  const trees = data.trees ?? [];
  const covered = (data.roads ?? []).filter(road => road.covered && road.coordinates?.length > 1);
  const coveredBoxes = covered.map(road => {
    const lons = road.coordinates.map(p => p[0]), lats = road.coordinates.map(p => p[1]);
    return { road, west: Math.min(...lons), east: Math.max(...lons), south: Math.min(...lats), north: Math.max(...lats) };
  });
  const boxes = (data.buildings ?? []).filter(b => b.height >= 9 || b.kind === 'roof').map(building => {
    const lons = building.coordinates.map(p => p[0]), lats = building.coordinates.map(p => p[1]);
    return { building, west: Math.min(...lons), east: Math.max(...lons), south: Math.min(...lats), north: Math.max(...lats) };
  });
  const inside = ([lng, lat]) => lng >= west && lng <= east && lat >= south && lat <= north;
  const near = (box, point, margin) => !(point[0] < box.west - margin || point[0] > box.east + margin || point[1] < box.south - margin || point[1] > box.north + margin);

  function shadeAt(point) {
    const coverPad = COVERED_NEAR_M / ky;
    for (const box of coveredBoxes)
      if (near(box, point, coverPad * 2) && distanceToPath(point, box.road.coordinates, kx, ky) <= COVERED_NEAR_M) return 1;
    let shade = 0;
    for (const tree of trees)
      if (Math.abs(tree[1] - point[1]) < pad && Math.hypot((tree[0] - point[0]) * kx, (tree[1] - point[1]) * ky) <= 12) shade += 0.3;
    for (const box of boxes) {
      if (!near(box, point, pad)) continue;
      const distance = distanceToPath(point, box.building.coordinates, kx, ky);
      if (box.building.kind === 'roof' && distance <= 2) shade += 0.7;
      else if (distance <= Math.min(10, box.building.height * 0.35)) shade += 0.3;
    }
    return Math.min(0.9, shade);
  }

  return {
    // True when every point of the route is inside the mapped area.
    covers: coordinates => coordinates.length > 1 && coordinates.every(inside),
    // Returns { coordinates, segmentShade, shadePercent }, or null when the route is not fully inside the mapped area.
    // coordinates is the route with extra points so no piece is longer than MAX_PIECE_M; segmentShade has one value per piece.
    score(coordinates) {
      if (!this.covers(coordinates)) return null;
      const dense = [coordinates[0]];
      for (let i = 1; i < coordinates.length; i++) {
        const a = coordinates[i - 1], b = coordinates[i];
        const pieces = Math.max(1, Math.ceil(Math.hypot((b[0] - a[0]) * kx, (b[1] - a[1]) * ky) / MAX_PIECE_M));
        for (let k = 1; k <= pieces; k++) dense.push([a[0] + ((b[0] - a[0]) * k) / pieces, a[1] + ((b[1] - a[1]) * k) / pieces]);
      }
      let length = 0, shaded = 0;
      const segmentShade = [];
      for (let i = 1; i < dense.length; i++) {
        const a = dense[i - 1], b = dense[i];
        const metres = Math.hypot((b[0] - a[0]) * kx, (b[1] - a[1]) * ky);
        const shade = shadeAt([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
        segmentShade.push(Math.round(shade * 100) / 100);
        length += metres; shaded += metres * shade;
      }
      return { coordinates: dense.map(p => [Math.round(p[0] * 1e7) / 1e7, Math.round(p[1] * 1e7) / 1e7]), segmentShade,
        shadePercent: length ? Math.round((100 * shaded) / length) : 0 };
    },
  };
}

// Flags the shadiest route (shadiest: true) when it beats the least shaded route by clearGain percentage points.
// Routes without a shade figure are ignored. Otherwise no route is flagged.
export function flagShadiest(routes, clearGain = 10) {
  const withShade = routes.filter(route => route.shadePercent != null);
  if (withShade.length < 2) return routes.map(route => ({ ...route, shadiest: false }));
  const best = withShade.reduce((a, b) => (b.shadePercent > a.shadePercent ? b : a));
  const worst = Math.min(...withShade.map(route => route.shadePercent));
  const flag = best.shadePercent - worst >= clearGain;
  return routes.map(route => ({ ...route, shadiest: flag && route === best }));
}

// Adds shade to routes that the mapped area fully covers. Routes outside the mapped area are returned
// unchanged, with no shade fields.
export function addShade(routes, scorer, options) {
  return flagShadiest(routes.map(route => {
    const result = scorer.score(route.coordinates);
    return result ? { ...route, ...result } : route;
  }), options?.clearGain);
}
