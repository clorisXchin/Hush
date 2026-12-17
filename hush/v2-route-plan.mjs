// Walking routes between any two points inside the Brickfields routing area.
// Routing runs in the browser on the Brickfields street graph (v2-walk-router.mjs). It needs no key and no network
// call after the graph file loads. Two routes are returned: the Hush shaded route and the shortest route, or a single
// route when they are the same.
//
// Limits (also in the README):
//  - The routing area is the rectangle below, about 2 km by 2 km around KL Sentral and Brickfields. A start or end
//    outside it is refused with a message. Nothing is routed across the edge.
//  - Routes follow streets and paths mapped in OpenStreetMap. A start or end more than 200 m from any of them is refused.
//  - Two points closer than DIRECT_WALK_M, or that snap to the same spot on the street network, get one straight-line
//    walking route with no shade figure, because there is no street route to follow between them.
//  - Shade is an estimate from mapped trees, covered walkways and buildings. It does not depend on the time of day.
export const AREA = { name: 'Brickfields', west: 101.6775, east: 101.6955, south: 3.1215, north: 3.1405 };
export const insideArea = ([lng, lat]) => lng >= AREA.west && lng <= AREA.east && lat >= AREA.south && lat <= AREA.north;
export const DIRECT_WALK_M = 15;
export const AREA_NOTE = 'Walking routes cover Brickfields and KL Sentral, about 2 km across.';

const metres = (a, b) => Math.hypot((a[0] - b[0]) * 111320 * Math.cos((a[1] * Math.PI) / 180), (a[1] - b[1]) * 110574);

// A straight walk between two points that are too close for a street route.
function directRoute(origin, destination) {
  const length = Math.max(1, Math.round(metres(origin, destination)));
  return { id: 'walk-1', label: 'Walking route', metres: length, minutes: Math.max(1, Math.ceil(length / 80)), wayIds: [],
    shadePercent: null, crossings: null, crossingPoints: [], bridgePoints: [], bridgeSpans: [], treePoints: [],
    coordinates: [origin, destination], segmentShade: [],
    steps: [{ at: 0, text: 'Walk straight to the destination' }, { at: length, text: 'You have arrived' }] };
}
// loadRouter() -> Promise<{ route(origin, destination) }|null>. Returns { routes, source } or { error, retry }.
// retry is true when trying again could help (the street map failed to load).
export async function planRoutes({ origin, destination, loadRouter }) {
  if (!insideArea(origin)) return { error: `The start is outside the routing area. ${AREA_NOTE}` };
  if (!insideArea(destination)) return { error: `The destination is outside the routing area. ${AREA_NOTE}` };
  const apart = metres(origin, destination);
  if (apart < 1) return { error: 'The start and the destination are the same place.' };
  if (apart < DIRECT_WALK_M) return { routes: [directRoute(origin, destination)], source: 'direct' };
  let router = null;
  try { router = await loadRouter(); } catch { /* reported below */ }
  if (!router) return { error: 'The street map could not be loaded.', retry: true };
  let found;
  try { found = router.route(origin, destination); } catch (error) {
    if (error.code === 'same-place') return { routes: [directRoute(origin, destination)], source: 'direct' };
    return { error: error.message };
  }
  const routes = found.same ? [{ ...found.shortest, id: 'walk-1', label: 'Walking route' }] : [found.shaded, found.shortest];
  return { routes, source: 'mapped' };
}
