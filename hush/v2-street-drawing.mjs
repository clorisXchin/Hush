// Shared by the shade view in the plan dialog and by the plan sheet: reading the street and the map around it
// as flat metres, and the small pieces every drawing needs (a view that fits a box, text helpers, a scale bar).
// Pure functions that return strings or numbers, so they run in Node tests as well as in the browser.
import { corridorGeometry, projector } from './v2-intervention.mjs';
export const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const f0 = n => Math.round(n).toLocaleString('en-MY');
export const f1 = n => (Math.round(n * 10) / 10).toFixed(1);
export const money = n => `RM${f0(n)}`;
export const pct = n => n === null || n === undefined ? '–' : `${(Math.round(n * 10) / 10).toString().replace(/\.0$/, '')}%`;
export const hourText = h => `${String(h).padStart(2, '0')}:00`;
export const pt = ([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`;
export const CONTEXT_M = 110;   // mapped buildings, roads and trees this close to the street are drawn
export function distanceToSegment([px, py], [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay;
  const t = dx || dy ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy))) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}
export const distanceToLine = (p, line) => line.slice(1).reduce((best, q, i) => Math.min(best, distanceToSegment(p, line[i], q)),
  line.length === 1 ? Math.hypot(p[0] - line[0][0], p[1] - line[0][1]) : Infinity);
export const bboxOf = points => points.reduce((b, p) => [Math.min(b[0], p[0]), Math.min(b[1], p[1]), Math.max(b[2], p[0]), Math.max(b[3], p[1])], [Infinity, Infinity, -Infinity, -Infinity]);
// The map near a street, in metres from the street's first point: buildings, mapped trees, crossings and other ways.
// `data` has the shape of brickfields-map.json. The street's own way is left out because the walking line is drawn on top of it.
export function streetContext(plan, data = {}) {
  const { toXY } = projector(plan.corridor[0]);
  const geometry = corridorGeometry(plan.corridor);
  const walk = geometry.points;
  const near = points => points.some(p => distanceToLine(p, walk) < CONTEXT_M);
  return {
    toXY, walk, total_m: geometry.total,
    buildings: (data.buildings || []).map(item => ({ ring: item.coordinates.map(toXY), name: item.name || '' })).filter(item => near(item.ring)),
    mappedTrees: (data.trees || []).map(toXY).filter(p => near([p])),
    crossings: (data.crossings || []).map(item => toXY(item.coordinates ?? item)).filter(p => near([p])),
    roads: (data.roads || []).filter(road => String(road.id) !== String(plan.road_id)).map(road => ({ kind: road.kind, pts: road.coordinates.map(toXY) })).filter(road => near(road.pts)),
  };
}
export const isFootway = road => ['footway', 'path', 'pedestrian', 'steps', 'cycleway', 'corridor', 'track'].includes(road.kind);
// A view maps metres to page pixels so that `bbox` (plus a margin in metres) fills a w by h box.
export function makeView(w, h, bbox, margin) {
  const bw = bbox[2] - bbox[0] + 2 * margin, bh = bbox[3] - bbox[1] + 2 * margin;
  const s = Math.min(w / bw, h / bh), cx = (bbox[0] + bbox[2]) / 2, cy = (bbox[1] + bbox[3]) / 2;
  return { w, h, s, p: ([x, y]) => [(x - cx) * s + w / 2, (cy - y) * s + h / 2], m: metres => metres * s };
}
export const poly = (v, points) => points.map(q => pt(v.p(q))).join(' ');
export function scaleBar(v) {
  const nice = [5, 10, 20, 25, 50, 100, 200, 500];
  const length = [...nice].reverse().find(n => v.m(n) <= v.w * .22) || 5, w = v.m(length), x = 14, y = v.h - 16;
  return `<g class="m-scale"><path d="M${x} ${y - 5}V${y}H${(x + w).toFixed(1)}V${y - 5}"/><text x="${x}" y="${y - 9}">0</text><text x="${(x + w).toFixed(1)}" y="${y - 9}" text-anchor="middle">${length} m</text></g>`;
}
export const northArrow = v => `<g class="m-north" transform="translate(${v.w - 26} 28)"><path d="M0 -14L6 6L0 2L-6 6Z"/><text x="0" y="20" text-anchor="middle">N</text></g>`;
let counter = 0;
export const uniqueId = () => ++counter;
// The part of the walking line between two distances from its start, as points (for drawing a stretch).
export function walkSlice(walk, fromM, toM) {
  const at = metres => {
    let run = 0;
    for (let i = 1; i < walk.length; i++) {
      const span = Math.hypot(walk[i][0] - walk[i - 1][0], walk[i][1] - walk[i - 1][1]);
      if (run + span >= metres || i === walk.length - 1) {
        const t = span ? Math.min(1, Math.max(0, (metres - run) / span)) : 0;
        return { index: i, point: [walk[i - 1][0] + (walk[i][0] - walk[i - 1][0]) * t, walk[i - 1][1] + (walk[i][1] - walk[i - 1][1]) * t] };
      }
      run += span;
    }
    return { index: 0, point: walk[0] };
  };
  const a = at(Math.min(fromM, toM)), b = at(Math.max(fromM, toM));
  return [a.point, ...walk.slice(a.index, b.index), b.point];
}
