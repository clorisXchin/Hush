import { walkingDestinations } from './v2-destinations.mjs';

// Planning inputs for the mapped Brickfields streets between KL Sentral and Little India.
// These values are relative priorities, not measured street temperatures or pedestrian counts.
export const pilotAreaBounds = [[101.6805, 3.1255], [101.6915, 3.1372]];
export const featuredStreetName = 'Jalan Tun Sambanthan';

const hourWeight = {
  7: .35, 8: .4, 9: .46, 10: .54, 11: .65, 12: .76, 13: 1,
  14: .76, 15: .7, 16: .62, 17: .53, 18: .42, 19: .3,
};

// Relative walking patterns for the three featured routes. These are planning
// inputs so the hourly comparison can reflect different route use patterns.
const routeHourWeight = {
  // Little India shopping street: busiest from late morning into the evening.
  'Jalan Tun Sambanthan': { 8: .45, 9: .55, 10: .68, 11: .8, 12: .92, 13: 1, 14: .9, 15: .85, 16: .86, 17: .9, 18: .82 },
  // Commuter links to KL Sentral: morning and evening peaks.
  'Jalan Travers': { 8: .95, 9: .8, 10: .62, 11: .55, 12: .6, 13: .62, 14: .56, 15: .6, 16: .72, 17: .92, 18: .95 },
  'Jalan Stesen Sentral 5': { 8: 1, 9: .82, 10: .6, 11: .52, 12: .58, 13: .6, 14: .55, 15: .6, 16: .74, 17: .95, 18: .9 },
  // School streets: arrival and dismissal peaks.
  'Jalan Thambipillay': { 8: .92, 9: .55, 10: .4, 11: .42, 12: .62, 13: .95, 14: .7, 15: .5, 16: .42, 17: .45, 18: .4 },
  'Jalan Vivekananda': { 8: .9, 9: .52, 10: .4, 11: .42, 12: .6, 13: .92, 14: .68, 15: .5, 16: .42, 17: .45, 18: .38 },
};

// Preset relative walker baselines. Report cards and support add to these values.
const streetWeight = {
  'Jalan Tun Sambanthan': .96,
  'Jalan Travers': .78,
  'Jalan Stesen Sentral 5': .74,
  'Jalan Thambipillay': .7,
  'Jalan Vivekananda': .66,
  'Jalan Scott': .62,
  'Jalan Berhala': .6,
  'Jalan Rozario': .55,
  'Jalan Sultan Abdul Samad': .58,
  'Jalan Padang Belia': .52,
  'Jalan Tun Sambanthan 4': .5,
  'Jalan Thamby Abdullah': .54,
  'Jalan Ang Seng': .48,
  'Jalan Rakyat': .5,
};

function hourlyValue(profile, hour) {
  if (Object.hasOwn(profile, hour)) return profile[hour];
  const hours = Object.keys(profile).map(Number).sort((a, b) => a - b);
  if (hour <= hours[0]) return profile[hours[0]];
  if (hour >= hours.at(-1)) return profile[hours.at(-1)];
  const lower = hours.findLast(value => value <= hour);
  const upper = hours.find(value => value >= hour);
  const fraction = (hour - lower) / (upper - lower);
  return profile[lower] + (profile[upper] - profile[lower]) * fraction;
}

export function inPilotArea(road) {
  if (!['secondary', 'tertiary', 'unclassified', 'residential', 'living_street', 'pedestrian', 'footway', 'path'].includes(road.kind)) return false;
  return streetGeometry(road).coordinates.length > 0;
}

export function streetGeometry(road) {
  const [[west, south], [east, north]] = pilotAreaBounds;
  const lines = [];
  let current = [];
  for (let index = 1; index < road.coordinates.length; index++) {
    const [x, y] = road.coordinates[index - 1];
    const [nextX, nextY] = road.coordinates[index];
    const dx = nextX - x, dy = nextY - y;
    let start = 0, end = 1;
    for (const [p, q] of [[-dx, x - west], [dx, east - x], [-dy, y - south], [dy, north - y]]) {
      if (p === 0 && q < 0) { start = 1; end = 0; break; }
      if (p < 0) start = Math.max(start, q / p);
      if (p > 0) end = Math.min(end, q / p);
    }
    if (start > end) { current = []; continue; }
    const from = [x + start * dx, y + start * dy];
    const to = [x + end * dx, y + end * dy];
    if (current.length && current.at(-1).every((value, axis) => Math.abs(value - from[axis]) < 1e-9)) {
      current.push(to);
    } else {
      current = [from, to];
      lines.push(current);
    }
  }
  return { type: 'MultiLineString', coordinates: lines };
}

export function streetMidpoint(roads) {
  const segments = roads.flatMap(road => streetGeometry(road).coordinates.flatMap(line =>
    line.slice(1).map((point, index) => [line[index], point])));
  const lengths = segments.map(([from, to]) =>
    Math.hypot((to[0] - from[0]) * Math.cos(from[1] * Math.PI / 180), to[1] - from[1]));
  let remaining = lengths.reduce((sum, length) => sum + length, 0) / 2;
  for (let index = 0; index < segments.length; index++) {
    if (remaining <= lengths[index] || index === segments.length - 1) {
      const [from, to] = segments[index];
      const fraction = lengths[index] ? remaining / lengths[index] : 0;
      return from.map((value, axis) => value + (to[axis] - value) * fraction);
    }
    remaining -= lengths[index];
  }
  return null;
}

export function distanceToRoadMetres(road, [longitude, latitude]) {
  const lines = streetGeometry(road).coordinates;
  const longitudeScale = 111320 * Math.cos(latitude * Math.PI / 180);
  const latitudeScale = 110574;
  let nearest = Infinity;
  for (const line of lines) for (let index = 1; index < line.length; index++) {
    const [startX, startY] = line[index - 1];
    const [endX, endY] = line[index];
    const dx = (endX - startX) * longitudeScale;
    const dy = (endY - startY) * latitudeScale;
    const x = (longitude - startX) * longitudeScale;
    const y = (latitude - startY) * latitudeScale;
    const fraction = Math.max(0, Math.min(1, (x * dx + y * dy) / (dx * dx + dy * dy || 1)));
    nearest = Math.min(nearest, Math.hypot(x - fraction * dx, y - fraction * dy));
  }
  return nearest;
}

const destinationCache = new WeakMap();
function pointDistanceMetres([fromLng, fromLat], [toLng, toLat]) {
  return Math.hypot((fromLng - toLng) * 111320 * Math.cos(fromLat * Math.PI / 180),
    (fromLat - toLat) * 110574);
}

export function destinationSignal(road, reportLocations = []) {
  const points = reportLocations.filter(point => Array.isArray(point) && point.length === 2
    && point.every(Number.isFinite));
  if (!points.length && destinationCache.has(road)) return destinationCache.get(road);
  const distancesByLocation = (points.length ? points : [null]).map(point =>
    walkingDestinations.map(place => point
      ? pointDistanceMetres(point, place.coordinates)
      : distanceToRoadMetres(road, place.coordinates)));
  const nearestDistances = walkingDestinations.map((_, index) =>
    Math.min(...distancesByLocation.map(distances => distances[index])));
  const nearestIndex = nearestDistances.indexOf(Math.min(...nearestDistances));
  const signal = {
    nearbyCount: nearestDistances.filter(distance => distance <= 1000).length,
    proximity: Math.min(1, distancesByLocation.reduce((sum, distances) =>
      // Brickfields is dense, so destinations count within a 700 m walk rather than 1.5 km.
      sum + distances.reduce((total, distance) => total + Math.max(0, 1 - distance / 700), 0)
      / (walkingDestinations.length * .55), 0) / distancesByLocation.length),
    nearestName: walkingDestinations[nearestIndex]?.name ?? null,
    nearestDistance: nearestDistances[nearestIndex] ?? null,
  };
  if (!points.length) destinationCache.set(road, signal);
  return signal;
}

export function priorityFactors(road, hour, { reportCount = 0, supportCount = 0,
  concernKind = null, reportLocations = [] } = {}) {
  const destinations = destinationSignal(road, reportLocations);
  const base = streetWeight[road.name]
    ?? (road.kind === 'residential' ? .54 : road.kind === 'tertiary' ? .6 : .43);
  const baseWalkers = road.name === featuredStreetName ? 120 : Math.round(120 * Math.pow(base, .25));
  const hourPattern = hourlyValue(routeHourWeight[road.name] || hourWeight, hour);
  const walkerCount = Math.round(baseWalkers * hourPattern
    + Math.max(0, reportCount) * 8 + Math.max(0, supportCount) * 4);
  const daylight = hour <= 7 || hour >= 19 ? 0 : Math.sin(Math.PI * (hour - 7) / 12);
  const condition = concernKind === 'hot' ? daylight
    : concernKind === 'dark' ? 1 - daylight
    : concernKind === 'cross' ? .88
    : concernKind === 'broken_path' || concernKind === 'broken' ? .85 : .55;
  const conditionLabel = concernKind === 'hot' ? 'In sun'
    : concernKind === 'dark' ? 'Too dark'
    : concernKind === 'cross' ? 'Crossing risk'
    : concernKind === 'broken_path' || concernKind === 'broken' ? 'Path condition' : 'Street condition';
  return {
    walkers: Math.min(1, walkerCount / 160),
    walkerCount,
    reportCount,
    supportCount,
    destinations: destinations.proximity,
    nearbyDestinations: destinations.nearbyCount,
    nearestDestination: destinations.nearestName,
    nearestDestinationMetres: destinations.nearestDistance,
    condition,
    conditionLabel,
  };
}

export function priorityAt(road, hour, inputs = {}) {
  const factors = priorityFactors(road, hour, inputs);
  return factors.walkers * factors.condition * factors.destinations;
}

export function priorityColor(score) {
  return score >= .75 ? '#b52f27' : score >= .55 ? '#dc6940'
    : score >= .35 ? '#e0a019' : '#2e9d6c';
}
