// Walking directions through openrouteservice (ORS), called from Lambda so the API key never reaches the browser.
// The answer uses the same shape the resident app already draws: coordinates, metres, minutes and steps.
// Shade is not added here. The browser scores each route against the shade data it has for the area.
// No coordinates are logged.
import { RequestError } from './core.mjs';

export const ORS_URL = 'https://api.openrouteservice.org/v2/directions/foot-walking/geojson';
// Klang Valley and Selangor. Keeps the free quota for the area the app is built for.
export const SERVICE_AREA = { west: 100.9, east: 102.2, south: 2.5, north: 3.6 };
export const MIN_WALK_M = 15;
export const MAX_WALK_M = 6000; // Straight line. A longer walk is not a use this app supports.
const WALK_M_PER_MIN = 80; // Same walking speed as the Brickfields routes (README).
const CACHE_TTL_MS = 30 * 60 * 1000;
const CACHE_MAX = 300;
// ORS error codes that mean "no walkable route between these points" rather than a bad request.
const NO_ROUTE_CODES = new Set([2009, 2010]);

const metres = (a, b) => {
  const kx = 111320 * Math.cos((a[1] * Math.PI) / 180);
  return Math.hypot((a[0] - b[0]) * kx, (a[1] - b[1]) * 110574);
};
const inArea = ([lng, lat]) => lng >= SERVICE_AREA.west && lng <= SERVICE_AREA.east && lat >= SERVICE_AREA.south && lat <= SERVICE_AREA.north;

function point(value, name) {
  if (!Array.isArray(value) || value.length !== 2 || !value.every(Number.isFinite)) throw new RequestError(`${name} must be [longitude, latitude]`);
  if (!inArea(value)) throw new RequestError(`${name === 'origin' ? 'The start' : 'The destination'} is outside the area walking directions cover (the Klang Valley).`, 422);
  return value;
}

export function validateDirectionsRequest(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new RequestError('Request must be an object');
  if (Object.keys(body).some(key => !['origin', 'destination'].includes(key))) throw new RequestError('Request has unsupported fields');
  const origin = point(body.origin, 'origin'), destination = point(body.destination, 'destination');
  const straight = metres(origin, destination);
  if (straight < MIN_WALK_M) throw new RequestError('The start and the destination are the same place', 422);
  if (straight > MAX_WALK_M) throw new RequestError('This is too far to walk. Walking directions cover up to 6 km.', 422);
  return { origin, destination };
}

// ORS writes "-" for a street with no name ("Turn left onto -"). Drop it so the instruction reads cleanly.
export function tidyInstruction(text) {
  return String(text ?? '').replace(/\s+(?:on|onto)\s+-(?=\s*(?:,|$))/g, '').replace(/\s+/g, ' ').trim();
}

const round = value => Math.round(value * 1e6) / 1e6;
const LABELS = ['Walking route', 'Alternative route'];

// ORS GeoJSON: one feature per route. Each has a LineString and segments[].steps[] with distance and instruction.
export function normaliseRoutes(geojson) {
  const features = Array.isArray(geojson?.features) ? geojson.features : [];
  const routes = [];
  for (const feature of features) {
    const line = feature?.geometry?.coordinates;
    if (!Array.isArray(line) || line.length < 2 || !line.every(p => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]))) continue;
    const coordinates = line.map(p => [round(p[0]), round(p[1])]);
    const distance = Number(feature.properties?.summary?.distance);
    const total = Number.isFinite(distance) && distance > 0 ? distance : coordinates.slice(1).reduce((sum, p, i) => sum + metres(coordinates[i], p), 0);
    const steps = [];
    let at = 0;
    for (const segment of feature.properties?.segments ?? []) {
      for (const step of segment.steps ?? []) {
        const text = tidyInstruction(step.instruction);
        if (text) steps.push({ at: Math.round(at), text });
        at += Number(step.distance) || 0;
      }
    }
    if (!steps.length) steps.push({ at: 0, text: 'Walk to your destination' });
    const index = routes.length;
    routes.push({ id: `walk-${index + 1}`, label: LABELS[index] ?? `Alternative route ${index}`, metres: Math.round(total),
      minutes: Math.max(1, Math.round(total / WALK_M_PER_MIN)), coordinates, steps });
  }
  return routes;
}

// deps: fetch, apiKey, takeSlot (daily cap; omitted when there is no counter table), dailyLimit, now, url.
export function createDirections(deps = {}) {
  const doFetch = deps.fetch ?? globalThis.fetch;
  const now = deps.now ?? Date.now;
  const cache = new Map();

  async function callOrs(request, withAlternatives) {
    const body = {
      coordinates: [request.origin, request.destination],
      instructions: true, instructions_format: 'text', language: 'en', units: 'm',
      // Refuse to snap a point to a street far away. 200 m covers a place pin that sits inside a building.
      radiuses: [200, 200],
    };
    if (withAlternatives) body.alternative_routes = { target_count: 2, share_factor: 0.6, weight_factor: 1.6 };
    let response;
    try {
      response = await doFetch(deps.url ?? ORS_URL, {
        method: 'POST',
        headers: { Authorization: deps.apiKey, 'Content-Type': 'application/json', Accept: 'application/geo+json, application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(8000),
      });
    } catch (error) {
      console.error(JSON.stringify({ task: 'directions', error: error?.name || 'Error' }));
      throw new RequestError('Walking directions took too long. Try again.', 504);
    }
    if (response.ok) return response.json();
    let code = null;
    try { code = (await response.json())?.error?.code ?? null; } catch { /* not JSON */ }
    console.error(JSON.stringify({ task: 'directions', status: response.status, code }));
    if (NO_ROUTE_CODES.has(code)) throw new RequestError('No walking route was found between these places.', 422);
    if (response.status === 429) throw new RequestError('Walking directions are busy. Try again in a minute.', 503);
    // Alternatives are optional. If ORS refuses them, the plain route is still worth returning.
    if (withAlternatives && (response.status === 400 || response.status >= 500)) return callOrs(request, false);
    throw new RequestError('Walking directions are not available right now.', 502);
  }

  return async function directions(request) {
    if (!deps.apiKey) throw new RequestError('Walking directions are not set up on this site.', 503);
    const key = [...request.origin, ...request.destination].map(n => n.toFixed(5)).join(',');
    const hit = cache.get(key);
    if (hit && now() - hit.at < CACHE_TTL_MS) return { routes: hit.routes, cached: true };
    // The daily cap counts calls to ORS only; cached answers are free. It keeps the free quota from running out.
    if (deps.takeSlot && !(await deps.takeSlot(`ors#${new Date(now()).toISOString().slice(0, 10)}`, deps.dailyLimit ?? 1500, 172800)))
      throw new RequestError('Walking directions have reached their limit for today. Try again tomorrow.', 503);
    const routes = normaliseRoutes(await callOrs(request, true));
    if (!routes.length) throw new RequestError('No walking route was found between these places.', 422);
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
    cache.set(key, { at: now(), routes });
    return { routes, cached: false };
  };
}
