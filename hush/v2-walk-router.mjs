// Walking router for the Brickfields street graph. It runs in the browser (resident app) and in Node
// (scripts/build-brickfields.mjs), so both produce the same routes.
// The graph is brickfields-walk-graph.json: walkable OpenStreetMap segments with a shade estimate per segment.
// Two routes are found between any two points on it: the shortest, and the Hush shaded route, which weighs each
// segment by its length, its shade and the crossings on it (signalised and marked crossings beat unmarked ones).
const lonScale = 111320 * Math.cos(3.13 * Math.PI / 180), latScale = 110574;
const metres = ([aLon, aLat], [bLon, bLat]) => Math.hypot((aLon - bLon) * lonScale, (aLat - bLat) * latScale);
const bearing = ([aLon, aLat], [bLon, bLat]) => (Math.atan2((bLon - aLon) * lonScale, (bLat - aLat) * latScale) * 180 / Math.PI + 360) % 360;
const round = value => Math.round(value * 1e7) / 1e7;
const pathKinds = new Set(['footway', 'path', 'pedestrian', 'steps', 'corridor', 'living_street']);
const CROSSING_COST = { signals: 18, marked: 10, unmarked: 250 };
const CROSSING_TYPES = [null, 'signals', 'marked', 'unmarked'];
// The shaded route is never more than this much longer than the shortest. When the full shade weighting would exceed it
// (for example a long detour to a covered corridor), the weighting is eased until the route fits.
export const MAX_DETOUR = 1.5;
const SHADE_WEIGHTS = [1.6, 0.8, 0.4];
// A start or end more than this far from any walkable street is outside the mapped network.
export const MAX_SNAP_M = 200;

export class WalkRouteError extends Error {
  constructor(message, code) { super(message); this.code = code; }
}

// Packs edge objects ({ a, b, length, shade, penalty, way, name, kind, covered, bridge, crossing }) into the file format.
export function encodeWalkGraph({ source, nodes, edges, crossingNodes, trees }) {
  const names = [], ways = [], kinds = [];
  const index = (list, value) => { if (value == null) return -1; let i = list.indexOf(value); if (i < 0) i = list.push(value) - 1; return i; };
  return {
    source, nodes, names, ways, kinds,
    // [from, to, metres, shade 0 to .9, penalty, way, name, kind, flags (1 covered, 2 bridge), crossing (0 none, 1 signals, 2 marked, 3 unmarked)]
    edges: edges.map(edge => [edge.a, edge.b, Math.round(edge.length * 1000) / 1000, Math.round(edge.shade * 100) / 100, edge.penalty,
      index(ways, edge.way), index(names, edge.name), index(kinds, edge.kind), (edge.covered ? 1 : 0) | (edge.bridge ? 2 : 0),
      CROSSING_TYPES.indexOf(edge.crossing ?? null)]),
    crossingNodes: Object.fromEntries([...crossingNodes].map(([id, crossing]) => [id, crossing.type])),
    trees,
  };
}

const turnWord = angle => {
  const delta = ((angle + 540) % 360) - 180;
  if (Math.abs(delta) < 30) return 'Continue';
  if (Math.abs(delta) > 135) return 'Make a U-turn';
  return `${Math.abs(delta) > 100 ? 'Turn sharp' : Math.abs(delta) < 55 ? 'Bear' : 'Turn'} ${delta < 0 ? 'left' : 'right'}`;
};
const wayLabel = edge => edge.name || (edge.bridge ? 'the pedestrian bridge' : edge.covered ? 'the covered walkway' : edge.crossing ? 'the crossing'
  : edge.kind === 'steps' ? 'the steps' : pathKinds.has(edge.kind) ? 'the footpath' : 'the road');

// Binary min-heap. Equal costs leave in the order they went in, so routes do not change between runs.
class Heap {
  constructor() { this.items = []; this.count = 0; }
  less(a, b) { return a[0] < b[0] || (a[0] === b[0] && a[2] < b[2]); }
  push(cost, node) {
    const items = this.items;
    items.push([cost, node, this.count++]);
    let i = items.length - 1;
    while (i > 0) { const parent = (i - 1) >> 1; if (!this.less(items[i], items[parent])) break; [items[i], items[parent]] = [items[parent], items[i]]; i = parent; }
  }
  pop() {
    const items = this.items, top = items[0], last = items.pop();
    if (items.length) {
      items[0] = last;
      let i = 0;
      for (;;) {
        const left = 2 * i + 1, right = left + 1;
        let smallest = i;
        if (left < items.length && this.less(items[left], items[smallest])) smallest = left;
        if (right < items.length && this.less(items[right], items[smallest])) smallest = right;
        if (smallest === i) break;
        [items[i], items[smallest]] = [items[smallest], items[i]]; i = smallest;
      }
    }
    return top;
  }
  get size() { return this.items.length; }
}

// Which OpenStreetMap ways are footbridges over a road or railway: a Map from the graph's way name ('way/123') to the footbridge's id.
// bridges is the parsed brickfields-bridges.json. Link corridors (stations, malls) are not footbridges.
export const crossoverIndex = bridges => new Map((bridges?.structures ?? []).filter(s => s.kind === 'crossover').flatMap(s => s.wayIds.map(way => [`way/${way}`, s.id])));
export function createWalkRouter(graph, { crossovers = new Map() } = {}) {
  const { nodes } = graph;
  const trees = graph.trees ?? [];
  const crossingNodes = graph.crossingNodes ?? {};
  const adjacency = new Map();
  for (const row of graph.edges) {
    const [a, b, length, shade, penalty, way, name, kind, flags, crossing] = row;
    const edge = { a, b, length, shade, penalty, way: graph.ways[way], name: name < 0 ? null : graph.names[name], kind: graph.kinds[kind],
      covered: Boolean(flags & 1), bridge: Boolean(flags & 2), crossing: CROSSING_TYPES[crossing] };
    for (const [from, to] of [[a, b], [b, a]]) {
      if (!adjacency.has(from)) adjacency.set(from, []);
      adjacency.get(from).push({ to, edge });
    }
  }
  // The mapped network has a main connected part and a few small islands. A start or end snaps to the main part,
  // so it can always be reached.
  const component = new Map();
  let main = null, mainSize = 0, next = 0;
  for (const id of adjacency.keys()) {
    if (component.has(id)) continue;
    const stack = [id];
    component.set(id, next);
    let size = 0;
    while (stack.length) {
      const node = stack.pop();
      size++;
      for (const { to } of adjacency.get(node)) if (!component.has(to)) { component.set(to, next); stack.push(to); }
    }
    if (size > mainSize) { main = next; mainSize = size; }
    next++;
  }
  const mainNodes = [...adjacency.keys()].filter(id => component.get(id) === main);

  function nearest(point) {
    let best = null, distance = Infinity;
    for (const id of mainNodes) {
      const current = metres(point, nodes[id]);
      if (current < distance) { best = id; distance = current; }
    }
    return distance <= MAX_SNAP_M ? best : null;
  }

  function shortestPath(start, goal, cost) {
    const best = new Map([[start, 0]]), previous = new Map(), heap = new Heap(), done = new Set();
    heap.push(0, start);
    while (heap.size) {
      const [total, node] = heap.pop();
      if (done.has(node)) continue;
      if (node === goal) break;
      done.add(node);
      for (const { to, edge } of adjacency.get(node) || []) {
        const nextCost = total + cost(edge, to);
        if (nextCost < (best.get(to) ?? Infinity)) { best.set(to, nextCost); previous.set(to, { node, edge }); heap.push(nextCost, to); }
      }
    }
    if (!previous.has(goal)) throw new WalkRouteError('No walking route was found between these places.', 'no-route');
    const steps = [];
    for (let node = goal; node !== start; node = previous.get(node).node) steps.unshift({ ...previous.get(node), node });
    return steps;
  }

  function shortestDistances(start, targets) {
    const remaining = new Set(targets);
    const distances = new Map([[start, 0]]), heap = new Heap(), done = new Set();
    remaining.delete(start);
    heap.push(0, start);
    while (heap.size && remaining.size) {
      const [total, node] = heap.pop();
      if (done.has(node)) continue;
      done.add(node);
      remaining.delete(node);
      for (const { to, edge } of adjacency.get(node) || []) {
        const next = total + edge.length;
        if (next < (distances.get(to) ?? Infinity)) {
          distances.set(to, next);
          heap.push(next, to);
        }
      }
    }
    return distances;
  }

  const crossingAt = step => step.edge.crossing || crossingNodes[step.node] || null;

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
        instructions.push({ at: Math.round(length), text: crossing === 'unmarked'
          ? 'Cross with care: there is no marked crossing here' : `Cross at the ${crossing === 'signals' ? 'signalised' : 'marked'} crossing` });
      }
      if (step.edge.bridge && !steps[index - 1]?.edge.bridge) {
        let span = 0;
        for (let nextStep = index; nextStep < steps.length && steps[nextStep].edge.bridge; nextStep++) span += steps[nextStep].edge.length;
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
    // Footbridges over roads and rail: runs of consecutive segments that lie on the same structure.
    // from and to index route.coordinates (segment i joins coordinates[i] and coordinates[i + 1]); at is metres along the route.
    const bridgeSpans = [];
    let open = null, along = 0;
    steps.forEach((step, index) => {
      const structure = crossovers.get(step.edge.way);
      if (structure && open?.structure === structure) { open.to = index + 1; open.metres += step.edge.length; }
      else if (structure) { open = { structure, from: index, to: index + 1, at: Math.round(along), metres: step.edge.length }; bridgeSpans.push(open); }
      else open = null;
      along += step.edge.length;
    });
    for (const span of bridgeSpans) span.metres = Math.round(span.metres);
    instructions.push({ at: Math.round(length), text: 'You have arrived' });
    // Mapped trees within 20 m of the route, shown as tree icons beside it.
    const treePoints = trees.filter(tree => coordinates.some(point => metres(tree, point) <= 20)).map(tree => tree.map(round));
    const merged = instructions.filter((item, index) => index === 0 || item.at - instructions[index - 1].at > 8 || index === instructions.length - 1);
    return { id, label, metres: Math.round(length), minutes: Math.max(1, Math.ceil(length / 80)), wayIds: [...new Set(steps.map(step => step.edge.way))],
      shadePercent: length ? Math.round(100 * shadedLength / length) : 0, crossings, crossingPoints, bridgePoints, bridgeSpans, treePoints, coordinates,
      segmentShade: shades, steps: merged };
  }

  return {
    nearest,
    // Walking distances from one point to a set of pre-snapped destination nodes.
    // A single Dijkstra pass keeps multi-destination planning scores responsive.
    distancesFrom(origin, targetNodes) {
      const start = nearest(origin);
      if (!start) throw new WalkRouteError('The start is more than 200 m from any mapped walking street.', 'off-network');
      return shortestDistances(start, targetNodes);
    },
    // Both routes between two [lng, lat] points. `same` is true when the shaded route is the shortest route.
    route(origin, destination) {
      const start = nearest(origin), goal = nearest(destination);
      if (!start || !goal) throw new WalkRouteError(`The ${start ? 'destination' : 'start'} is more than ${MAX_SNAP_M} m from any mapped walking street.`, 'off-network');
      if (start === goal) throw new WalkRouteError('The start and the destination are on the same stretch of street. Choose points further apart.', 'same-place');
      const shortest = shortestPath(start, goal, edge => edge.length);
      const lengthOf = steps => steps.reduce((sum, step) => sum + step.edge.length, 0);
      const limit = lengthOf(shortest) * MAX_DETOUR;
      let shaded = shortest;
      for (const weight of SHADE_WEIGHTS) {
        const candidate = shortestPath(start, goal, (edge, to) => edge.length * edge.penalty * (1 + weight * (1 - edge.shade))
          + (CROSSING_COST[edge.crossing || crossingNodes[to]] || 0));
        if (lengthOf(candidate) <= limit) { shaded = candidate; break; }
      }
      const same = shaded.length === shortest.length && shaded.every((step, i) => step.node === shortest[i].node);
      return { shaded: describeRoute('cool', 'Hush shaded route', shaded, start), shortest: describeRoute('usual', 'Shortest route', shortest, start),
        same, snapped: { from: nodes[start], to: nodes[goal] } };
    },
  };
}
