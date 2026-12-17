// The "check the shade" drawing: the street with the shade of buildings and trees at one hour, the walkway coloured
// by sun and shade, and the plan's new trees numbered. Plus the day chart and the legend. Pure functions that return
// SVG and HTML strings. Shade is the app's own estimate (v2-shade.mjs), not a measurement.
import { shadeAnalysis } from './v2-shade.mjs';
import { sceneFromPlan, CROWN } from './v2-intervention.mjs';
import { grownPlan } from './v2-shade-compare.mjs';
import { esc, f0, hourText, makeView, poly, pt, bboxOf, isFootway, scaleBar, northArrow, uniqueId, walkSlice } from './v2-street-drawing.mjs';
const ROAD_WIDTH_M = { primary: 9, primary_link: 6, secondary: 8, secondary_link: 6, tertiary: 7, unclassified: 6, residential: 6, service: 4 };
// `around` is streetContext(plan, data); `site` is { buildings, mappedTrees } as the planner holds them (longitude and latitude).
export function shadeViewSVG(plan, around, site, { hour = 12, growth = 'today', width = 760, height = 520 } = {}) {
  const shown = growth === 'grown' ? grownPlan(plan) : plan;
  const input = scenario => ({ plan: shown, buildings: site.buildings, mappedTrees: site.mappedTrees, hour, scenario });
  const before = shadeAnalysis(input('existing')), after = shadeAnalysis(input('proposed'));
  const scene = sceneFromPlan(shown);
  const v = makeView(width, height, bboxOf([...around.walk, ...scene.trees.map(tree => tree.xy), ...scene.shelters.flatMap(shelter => shelter.ring)]), 18);
  const xy = ring => ring.map(around.toXY);
  const id = uniqueId(), out = [`<rect class="sv-ground" width="${width}" height="${height}"/>`];
  const major = around.roads.filter(road => !isFootway(road));
  for (const road of major) out.push(`<polyline class="sv-road-edge" points="${poly(v, road.pts)}" style="stroke-width:${Math.max(3, v.m((ROAD_WIDTH_M[road.kind] || 6) + 2)).toFixed(1)}px"/>`);
  for (const road of major) out.push(`<polyline class="sv-road" points="${poly(v, road.pts)}" style="stroke-width:${Math.max(2, v.m(ROAD_WIDTH_M[road.kind] || 6)).toFixed(1)}px"/>`);
  for (const road of around.roads.filter(isFootway)) out.push(`<polyline class="sv-foot" points="${poly(v, road.pts)}"/>`);
  for (const building of around.buildings) out.push(`<polygon class="sv-building" points="${poly(v, building.ring)}"/>`);
  if (before.percent !== null) {
    out.push(`<g class="sv-shade">${before.shapes.map(shape => `<polygon points="${poly(v, xy(shape.ring))}"/>`).join('')}</g>`);
    out.push(`<g class="sv-shade-new">${after.shapes.filter(shape => shape.type === 'proposed-tree').map(shape => `<polygon points="${poly(v, xy(shape.ring))}"/>`).join('')}</g>`);
  }
  for (const problem of (plan.problems || []).filter(item => item.type === 'heat')) {
    out.push(`<polyline class="sv-problem" points="${poly(v, walkSlice(around.walk, problem.from_m, problem.to_m))}" style="stroke-width:${Math.max(14, v.m(18)).toFixed(1)}px"/>`);
  }
  const ribbon = Math.max(5, v.m(4));
  out.push(`<polyline class="sv-walk-edge" points="${poly(v, around.walk)}" style="stroke-width:${(ribbon + 3).toFixed(1)}px"/>`);
  if (after.samples) {
    const points = after.samples.map(sample => ({ p: around.toXY(sample.coordinates), shaded: sample.shaded }));
    let run = null;
    const runs = [];
    for (let i = 0; i < points.length - 1; i++) {
      if (!run || run.shaded !== points[i].shaded) { run = { shaded: points[i].shaded, pts: [points[i].p] }; runs.push(run); }
      run.pts.push(points[i + 1].p);
    }
    for (const part of runs) out.push(`<polyline class="sv-walk ${part.shaded ? 'is-shade' : 'is-sun'}" points="${poly(v, part.pts)}" style="stroke-width:${ribbon.toFixed(1)}px"/>`);
  } else out.push(`<polyline class="sv-walk" points="${poly(v, around.walk)}" style="stroke-width:${ribbon.toFixed(1)}px"/>`);
  // Covered walkways: the roof over the walking line, drawn to scale over the coloured walkway.
  for (const walkway of scene.walkways) {
    const [x, y] = v.p(walkway.xy);
    out.push(`<g class="sv-walkway"><title>${esc(`${walkway.id.toUpperCase()}, covered walkway, ${f0(walkway.to_m - walkway.from_m)} m, ${f0(walkway.from_m)} to ${f0(walkway.to_m)} m along`)}</title>`
      + `<polygon class="sv-roof" points="${poly(v, walkway.band.map(around.toXY))}"/></g>`
      + `<g class="sv-chip is-roof" transform="translate(${x.toFixed(1)} ${y.toFixed(1)})"><rect x="-14" y="-18" width="28" height="16" rx="8"/><text y="-9.5">${esc(walkway.id.toUpperCase())}</text></g>`);
  }
  // Bus stop shelters: the roof to scale, with its mark.
  for (const shelter of scene.shelters) {
    const [x, y] = v.p(shelter.xy);
    out.push(`<g class="sv-shelter"><title>${esc(`${shelter.id.toUpperCase()}, bus stop shelter${shelter.stop_name ? ` at ${shelter.stop_name}` : ''}, ${f0(shelter.along * around.total_m)} m along`)}</title>`
      + `<polygon class="sv-shelter-roof" points="${poly(v, shelter.ring)}"/>`
      + `<g class="sv-chip is-shelter" transform="translate(${x.toFixed(1)} ${y.toFixed(1)})"><rect x="-14" y="-8" width="28" height="16" rx="8"/><text>${esc(shelter.id.toUpperCase())}</text></g></g>`);
  }
  for (const p of around.mappedTrees) { const [x, y] = v.p(p); out.push(`<circle class="sv-mapped" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${Math.max(3, v.m(3)).toFixed(1)}"/>`); }
  for (const p of around.crossings) {
    const [x, y] = v.p(p);
    out.push(`<g class="sv-cross" transform="translate(${x.toFixed(1)} ${y.toFixed(1)})"><rect x="-7" y="-5" width="14" height="10" rx="2"/><path d="M-3 -3v6M0 -3v6M3 -3v6"/></g>`);
  }
  if (around.walk.length > 1) {
    const line = around.walk.at(-1)[0] >= around.walk[0][0] ? around.walk : [...around.walk].reverse();
    out.push(`<defs><path id="sv-street-${id}" d="M${line.map(q => v.p(q).map(n => n.toFixed(1)).join(' ')).join(' L')}"/></defs>`);
    out.push(`<text class="sv-street" dy="${-(ribbon / 2 + 5).toFixed(1)}"><textPath href="#sv-street-${id}" startOffset="38%">${esc(plan.street)}</textPath></text>`);
  }
  for (const tree of scene.trees) {
    const [x, y] = v.p(tree.xy), size = CROWN[tree.maturity] || CROWN.young;
    const place = `${f0(tree.along * around.total_m)} m along`;
    out.push(`<g class="sv-tree" transform="translate(${x.toFixed(1)} ${y.toFixed(1)})"><title>${esc(`${tree.id.toUpperCase()}, ${tree.species}, ${tree.maturity === 'mature' ? 'grown' : 'young'}, ${place}`)}</title>`
      + `<circle class="sv-crown${tree.maturity === 'mature' ? ' is-grown' : ''}" r="${v.m(size.radius_m).toFixed(1)}"/><circle class="sv-dot" r="11"/><text>${esc(tree.id.toUpperCase())}</text></g>`);
  }
  out.push(scaleBar(v), northArrow(v));
  const label = before.percent === null ? `${esc(plan.street)} at ${hourText(hour)}: the sun is too low for a shade estimate.`
    : `${esc(plan.street)} at ${hourText(hour)}: ${after.percent}% of the walkway in shade with ${growth === 'grown' ? 'grown' : 'young'} trees, ${before.percent}% today.`;
  return { svg: `<svg class="sv-map" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${label}">${out.join('')}</svg>`,
    before: before.percent, after: after.percent, reason: before.percent === null ? before.reason : null };
}
// Walkway in shade for each hour: before (dashed), after with young trees, after with grown trees.
export function shadeChartSVG(cases, { hour = 12, width = 320, height = 150 } = {}) {
  const hours = cases.today.map(row => row.hour);
  const values = cases.today.flatMap(row => [row.existing, row.proposed]).concat(cases.canGrow ? cases.grown.map(row => row.proposed) : []).filter(value => value !== null);
  const top = Math.max(25, Math.ceil(Math.max(0, ...values) / 25) * 25);
  const x = i => 34 + i * (width - 46) / Math.max(1, hours.length - 1), y = value => height - 26 - Math.min(value, top) / top * (height - 42);
  const line = (className, get) => {
    const segments = [];
    let current = [];
    hours.forEach((_, i) => { const value = get(i); if (value === null || value === undefined) { if (current.length) segments.push(current); current = []; } else current.push([x(i), y(value)]); });
    if (current.length) segments.push(current);
    return segments.map(points => `<polyline class="${className}" points="${points.map(pt).join(' ')}"/>`).join('');
  };
  const grid = [0, top / 2, top].map(value => `<line class="sc-axis" x1="34" x2="${width - 12}" y1="${y(value).toFixed(1)}" y2="${y(value).toFixed(1)}"/><text x="30" y="${(y(value) + 3).toFixed(1)}" text-anchor="end">${Math.round(value)}%</text>`).join('');
  const ticks = hours.map((h, i) => i % 3 === 0 || i === hours.length - 1 ? `<text x="${x(i).toFixed(1)}" y="${height - 8}" text-anchor="middle">${h}:00</text>` : '').join('');
  const now = hours.indexOf(hour);
  return `<svg class="sc-chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="Share of the walkway in shade for each hour from ${hours[0]}:00 to ${hours.at(-1)}:00, before and after">${grid}${ticks}`
    + (now >= 0 ? `<line class="sc-now" x1="${x(now).toFixed(1)}" x2="${x(now).toFixed(1)}" y1="8" y2="${height - 26}"/>` : '')
    + line('sc-before', i => cases.today[i].existing) + line('sc-young', i => cases.today[i].proposed) + (cases.canGrow ? line('sc-grown', i => cases.grown[i].proposed) : '') + '</svg>';
}
export const shadeLegendItems = [
  ['sv-key-tree', 'New tree'], ['sv-key-problem', 'Stretch short of shade'], ['sv-key-walk-shade', 'Walkway in shade'], ['sv-key-walk-sun', 'Walkway in sun'],
  ['sv-key-shade', 'Existing shade'], ['sv-key-new', 'Shade added by the plan'],
];
// The legend for one plan: the items above, and a covered walkway and a bus stop shelter when the plan has them.
export const shadeLegendFor = plan => [
  ...shadeLegendItems.slice(0, 1),
  ...(plan.walkways?.length ? [['sv-key-roof', 'Covered walkway']] : []),
  ...(plan.shelters?.length ? [['sv-key-shelter', 'Bus stop shelter']] : []),
  ...shadeLegendItems.slice(1),
];
