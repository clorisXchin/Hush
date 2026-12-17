// What a street's walkway looks like today and what a proposal changes there: walkway segments with
// their estimated shade, the problems found on them, where new items can go, and plain explanations
// of each problem and its fix. Pure functions shared by the browser and the Lambda (a copy is kept in
// backend/ai/geo/, checked by a test). Shade figures are estimates from building footprints, mapped
// trees and assumed crown sizes; they are not temperature measurements.
import { corridorGeometry, pointAlong, projector, projectOnto, sceneFromPlan, CROWN, MAPPED_TREE } from './v2-intervention.mjs';
import { shadeAnalysis, WALKWAY_CLEAR_M } from './v2-shade.mjs';

export const SEGMENT_TARGET_M = 20;
export const SUMMARY_HOURS = [9, 12, 15];
// A stretch counts as short of shade when, averaged over 9:00, 12:00 and 15:00, less than this share is shaded.
export const LOW_SHADE_PCT = 40;
// A reported broken path covers this many metres either side of the report pin.
export const REPAIR_HALF_M = 10;
const NEAR_M = 250;
const ROUND = value => Math.round(value);

function distanceToSegment([px, py], [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay;
  const t = dx || dy ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy))) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}
const lineDistance = (xy, line) => {
  let best = Infinity;
  for (let i = 1; i < line.length; i++) best = Math.min(best, distanceToSegment(xy, line[i - 1], line[i]));
  return best;
};
const inRing = (point, ring) => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > point[1]) !== (yj > point[1]) && point[0] < (xj - xi) * (point[1] - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};

// The map data a street needs, from brickfields-map.json (or the Lambda's trimmed copy).
export function siteFromMap(data) {
  return {
    buildings: data.buildings.map(item => ({ coordinates: item.coordinates, height: item.height, name: item.name || '' })),
    mappedTrees: data.trees,
    crossings: data.crossings.map(item => item.coordinates ?? item),
    otherRoads: data.otherRoads ?? data.roads.filter(road => !road.walkable).map(road => ({ coordinates: road.coordinates })),
  };
}

// Only what is within 250 m of this street, so the checks stay fast.
export function localSite(site, corridor) {
  const { toXY } = projector(corridor[0]);
  const { points } = corridorGeometry(corridor);
  const near = point => lineDistance(toXY(point), points) < NEAR_M;
  return {
    buildings: site.buildings.filter(item => item.coordinates.some(near)),
    mappedTrees: site.mappedTrees.filter(near),
    crossings: site.crossings.filter(near),
    otherRoads: site.otherRoads.filter(road => road.coordinates.some(near)),
    local: true,
  };
}
const ensureLocal = (site, corridor) => site?.local ? site : localSite(site || { buildings: [], mappedTrees: [], crossings: [], otherRoads: [] }, corridor);

// Which walkway samples are shaded, before and after, at the summary hours. Computed once per plan.
export function shadeTable(plan, site, hours = SUMMARY_HOURS) {
  const local = ensureLocal(site, plan.corridor);
  const table = { hours, existing: {}, proposed: {} };
  for (const hour of hours) for (const scenario of ['existing', 'proposed']) {
    const result = shadeAnalysis({ plan, buildings: local.buildings, mappedTrees: local.mappedTrees, hour, scenario });
    table[scenario][hour] = result.samples ? result.samples.map(sample => sample.shaded) : null;
  }
  return table;
}

// Share (0-100) of samples shaded between two fractions of the street, averaged over the hours given.
export function stretchShade(table, scenario, fromAlong, toAlong, hours = table.hours) {
  const values = hours.map(hour => {
    const samples = table[scenario][hour];
    if (!samples) return null;
    const last = samples.length - 1;
    const picked = samples.filter((_, index) => index / last >= fromAlong - 1e-9 && index / last <= toAlong + 1e-9);
    return picked.length ? picked.filter(Boolean).length / picked.length * 100 : null;
  }).filter(value => value !== null);
  return values.length ? Math.round(values.reduce((a, b) => a + b, 0) / values.length) : null;
}

// Longest unbroken run of walkway in sun, in metres, at one hour.
export function longestSunRun(table, scenario, hour, totalM) {
  const samples = table[scenario][hour];
  if (!samples) return null;
  let best = 0, run = 0;
  for (const shaded of samples) { run = shaded ? 0 : run + 1; best = Math.max(best, run); }
  return Math.round(best * totalM / (samples.length - 1 || 1));
}

// Walkway in pieces of about 20 m, each with what an officer (or the model) needs to choose a spot.
export function segmentsOf(plan, site, table = shadeTable(plan, site)) {
  const local = ensureLocal(site, plan.corridor);
  const { total } = corridorGeometry(plan.corridor);
  const count = Math.max(1, Math.round(total / SEGMENT_TARGET_M));
  const scene = sceneFromPlan(plan);
  const { toXY } = projector(plan.corridor[0]);
  const crossingXY = local.crossings.map(toXY);
  return Array.from({ length: count }, (_, i) => {
    const from = i / count, to = (i + 1) / count;
    const middle = pointAlong(plan.corridor, (from + to) / 2, 0);
    const inside = item => item.along >= from && (item.along < to || i === count - 1 && item.along <= to);
    return {
      id: `S${i + 1}`, from_along: from, to_along: to, from_m: ROUND(from * total), to_m: ROUND(to * total),
      shade_now: Object.fromEntries(table.hours.map(hour => [hour, stretchShade(table, 'existing', from, to, [hour])])),
      shade_now_avg: stretchShade(table, 'existing', from, to),
      shade_after_avg: stretchShade(table, 'proposed', from, to),
      mapped_trees: local.mappedTrees.filter(point => projectOnto(plan.corridor, point).distance_m < 8
        && Math.abs(projectOnto(plan.corridor, point).along - (from + to) / 2) <= (to - from) / 2).length,
      crossing_near: crossingXY.some(point => Math.hypot(point[0] - middle.xy[0], point[1] - middle.xy[1]) < SEGMENT_TARGET_M),
      problems: (plan.problems || []).filter(problem => problem.from_m < to * total && problem.to_m > from * total).map(problem => problem.id),
      items: [...scene.trees, ...scene.sails].filter(inside).map(item => item.id),
    };
  });
}

// ---- problems ----------------------------------------------------------------------------------

const reportKind = kind => kind === 'broken_path' ? 'broken' : kind;

// Problems on the street: stretches short of shade (from the estimate) and reported broken paths
// (from report pins near the walkway). `reports` are the street's shared reports.
export function detectProblems(plan, site, reports = [], table = shadeTable(plan, site)) {
  const { total } = corridorGeometry(plan.corridor);
  const segments = segmentsOf({ ...plan, trees: [], sails: [] }, site, table);
  const problems = [];
  const located = reports.map(report => ({ report, where: Array.isArray(report.coordinates) ? projectOnto(plan.corridor, report.coordinates) : null }));
  const support = report => Number(report.support_count ?? report.me_too_count ?? 0) || 0;
  const evidence = list => ({
    report_ids: list.map(item => String(item.report.id)).slice(0, 10),
    supporters: list.reduce((sum, item) => sum + support(item.report), 0),
    notes: list.map(item => String(item.report.note || '').trim()).filter(Boolean).map(note => note.slice(0, 200)).slice(0, 2),
  });

  // Stretches short of shade: neighbouring low segments joined into one stretch.
  let run = null;
  const runs = [];
  for (const segment of segments) {
    const low = segment.shade_now_avg !== null && segment.shade_now_avg < LOW_SHADE_PCT;
    if (low && run) { run.to_m = segment.to_m; run.segment_ids.push(segment.id); }
    else if (low) { run = { from_m: segment.from_m, to_m: segment.to_m, segment_ids: [segment.id] }; runs.push(run); }
    else run = null;
  }
  const heatReports = located.filter(item => reportKind(item.report.kind) === 'hot');
  runs.sort((a, b) => (b.to_m - b.from_m) - (a.to_m - a.from_m)).slice(0, 4).sort((a, b) => a.from_m - b.from_m)
    .forEach((stretch, index, list) => {
      const mine = heatReports.filter(({ where }) => where && where.distance_m < 60 && where.metres >= stretch.from_m - 10 && where.metres <= stretch.to_m + 10);
      // Heat reports with no usable pin go with the longest stretch.
      const longest = list.reduce((best, item) => (item.to_m - item.from_m) > (best.to_m - best.from_m) ? item : best, list[0]);
      const loose = stretch === longest ? heatReports.filter(({ where }) => !where || where.distance_m >= 60) : [];
      problems.push({ id: `P${problems.length + 1}`, type: 'heat', from_m: stretch.from_m, to_m: stretch.to_m, segment_ids: stretch.segment_ids,
        evidence: { ...evidence([...mine, ...loose]), shade_now: Object.fromEntries(table.hours.map(hour =>
          [hour, stretchShade(table, 'existing', stretch.from_m / total, stretch.to_m / total, [hour])])) } });
    });

  // Broken paths: pins within 40 m of the walkway, joined where they overlap.
  const broken = located.filter(item => reportKind(item.report.kind) === 'broken' && item.where && item.where.distance_m < 40)
    .sort((a, b) => a.where.metres - b.where.metres);
  const groups = [];
  for (const item of broken) {
    const from = Math.max(0, item.where.metres - REPAIR_HALF_M), to = Math.min(total, item.where.metres + REPAIR_HALF_M);
    const last = groups.at(-1);
    if (last && from <= last.to_m) { last.to_m = Math.max(last.to_m, to); last.items.push(item); }
    else groups.push({ from_m: from, to_m: to, items: [item] });
  }
  for (const group of groups) {
    problems.push({ id: `P${problems.length + 1}`, type: 'broken_path', from_m: ROUND(group.from_m), to_m: ROUND(group.to_m),
      segment_ids: segments.filter(segment => segment.from_m < group.to_m && segment.to_m > group.from_m).map(segment => segment.id),
      evidence: evidence(group.items) });
  }
  return problems;
}

// ---- where things can go -----------------------------------------------------------------------

// Why a spot is unsuitable, or null if it is fine. Uses the same distances as the issue checks.
// Map data turned into local metres once per street, since a placement tries many spots.
const projected = new WeakMap();
function inMetres(local, corridor) {
  const key = `${corridor[0][0]},${corridor[0][1]}`;
  const cached = projected.get(local);
  if (cached?.key === key) return cached;
  const { toXY } = projector(corridor[0]);
  const value = { key, buildings: local.buildings.map(item => item.coordinates.map(toXY)), crossings: local.crossings.map(toXY),
    roads: local.otherRoads.map(road => road.coordinates.map(toXY)), trees: local.mappedTrees.map(toXY) };
  projected.set(local, value);
  return value;
}

export function spotProblem(plan, site, { kind, along, offset_m, ignoreId = null, maturity = 'young', length_m = 3 }) {
  const local = ensureLocal(site, plan.corridor);
  const metres = inMetres(local, plan.corridor);
  const xy = pointAlong(plan.corridor, along, offset_m).xy;
  const radius = kind === 'tree' ? (CROWN[maturity] ?? CROWN.young).radius_m : 0;
  for (const ring of metres.buildings) {
    if (inRing(xy, ring)) return 'inside a building';
    if (kind === 'tree' && lineDistance(xy, ring) < Math.max(1, radius * .5)) return 'too close to a building';
  }
  if (kind === 'tree' && Math.abs(offset_m) < WALKWAY_CLEAR_M + .5) return 'on the walking line';
  if (kind === 'sail' && Math.min(Math.abs(offset_m - length_m / 2), Math.abs(offset_m + length_m / 2)) < WALKWAY_CLEAR_M / 2) return 'posts on the walking line';
  if (metres.crossings.some(p => Math.hypot(p[0] - xy[0], p[1] - xy[1]) < 6)) return 'within 6 m of a crossing';
  if (metres.roads.some(line => lineDistance(xy, line) < 2.5)) return 'too close to a road';
  if (kind === 'tree' && metres.trees.some(p => Math.hypot(p[0] - xy[0], p[1] - xy[1]) < 4)) return 'next to an existing tree';
  const others = (kind === 'tree' ? plan.trees : plan.sails).filter(item => item.id !== ignoreId)
    .map(item => pointAlong(plan.corridor, item.along, item.offset_m).xy);
  const spacing = kind === 'tree' ? 6 : 8;
  if (others.some(point => Math.hypot(point[0] - xy[0], point[1] - xy[1]) < spacing)) return `less than ${spacing} m from another new ${kind === 'tree' ? 'tree' : 'sail'}`;
  return null;
}

const TREE_OFFSETS = [3, -3, 2.5, -2.5, 4, -4, 5, -5, 6, -6];
const SAIL_OFFSETS = [0, 1, -1, 2, -2];

// First suitable spot between two fractions of the street, or { reason } when there is none.
export function findSpot(plan, site, { kind, from_along, to_along, ignoreId = null, maturity, offsets, length_m }) {
  const { total } = corridorGeometry(plan.corridor);
  const step = Math.max(1 / Math.max(total, 1) * 2, .002);
  const middle = (from_along + to_along) / 2;
  const alongs = [];
  // Rounded before checking, because the plan stores positions to 3 decimals.
  for (let a = from_along; a <= to_along + 1e-9; a += step) alongs.push(Math.round(Math.min(1, Math.max(0, a)) * 1000) / 1000);
  alongs.sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle));
  const reasons = new Map();
  for (const offset of offsets ?? (kind === 'tree' ? TREE_OFFSETS : SAIL_OFFSETS)) {
    for (const along of alongs) {
      const reason = spotProblem(plan, site, { kind, along, offset_m: offset, ignoreId, maturity, length_m });
      if (!reason) return { along, offset_m: offset };
      reasons.set(reason, (reasons.get(reason) || 0) + 1);
    }
  }
  const main = [...reasons.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'no room';
  return { reason: main };
}

// ---- words for people ----------------------------------------------------------------------------

const COMPASS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
const compass = degrees => COMPASS[Math.round(((degrees % 360) + 360) % 360 / 45) % 8];

// "42 m along, east side, 3 m from the walking line"
export function placeText(plan, item) {
  const { total } = corridorGeometry(plan.corridor);
  const where = pointAlong(plan.corridor, item.along ?? 0, 0);
  const side = Math.abs(item.offset_m) < .5 ? 'over the walking line' : `${compass(where.bearing + (item.offset_m > 0 ? -90 : 90))} side, ${Math.abs(item.offset_m)} m from the walking line`;
  return `${ROUND((item.along ?? 0) * total)} m along, ${side}`;
}

// What the street is measured from, so "40 m along" means something on site.
export function startText(plan) {
  const { total } = corridorGeometry(plan.corridor);
  const start = pointAlong(plan.corridor, 0, 0), end = pointAlong(plan.corridor, 1, 0);
  const heading = (Math.atan2(end.xy[0] - start.xy[0], end.xy[1] - start.xy[1]) * 180 / Math.PI + 180) % 360;
  return `Distances are measured from the ${compass(heading)} end of ${plan.street} (${ROUND(total)} m long).`;
}

function landmark(plan, site, fromM, toM) {
  const local = ensureLocal(site, plan.corridor);
  const { total } = corridorGeometry(plan.corridor);
  const middle = pointAlong(plan.corridor, total ? (fromM + toM) / 2 / total : .5, 0);
  const { toXY } = projector(plan.corridor[0]);
  let best = null;
  for (const building of local.buildings) {
    if (!building.name) continue;
    const distance = lineDistance(middle.xy, building.coordinates.map(toXY));
    if (distance < 60 && (!best || distance < best.distance)) best = { name: building.name, distance };
  }
  const crossing = local.crossings.some(point => { const p = toXY(point); return Math.hypot(p[0] - middle.xy[0], p[1] - middle.xy[1]) < 30; });
  return [best && `near ${best.name}`, crossing && 'by a crossing'].filter(Boolean).join(', ');
}

const itemsFor = (plan, problem) => {
  const { total } = corridorGeometry(plan.corridor);
  const inStretch = item => item.along * total >= problem.from_m - 5 && item.along * total <= problem.to_m + 5;
  return {
    trees: plan.trees.filter(item => (item.addresses || []).includes(problem.id) || !item.addresses && inStretch(item)),
    sails: plan.sails.filter(item => (item.addresses || []).includes(problem.id) || !item.addresses && inStretch(item)),
    repairs: (plan.repairs || []).filter(item => (item.addresses || []).includes(problem.id)),
  };
};
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

// One table per problem, written from the numbers. Nothing here comes from the model.
export function explainProblems(plan, site, table = shadeTable(plan, site)) {
  const { total } = corridorGeometry(plan.corridor);
  return (plan.problems || []).map(problem => {
    const { trees, sails, repairs } = itemsFor(plan, problem);
    const where = landmark(plan, site, problem.from_m, problem.to_m);
    const location = `From ${ROUND(problem.from_m)} m to ${ROUND(problem.to_m)} m along ${plan.street}${where ? `, ${where}` : ''}.`;
    const reports = problem.evidence?.report_ids?.length || 0;
    const reportLine = reports ? ` ${plural(reports, 'resident report')}${problem.evidence.supporters ? ` and ${plural(problem.evidence.supporters, 'supporter')}` : ''} about it.` : '';
    if (problem.type === 'broken_path') {
      const length = repairs.reduce((sum, item) => sum + Math.abs(item.to_m - item.from_m), 0);
      return { problem_id: problem.id, type: problem.type, from_m: problem.from_m, to_m: problem.to_m,
        rows: {
          problem: 'Damaged footpath reported',
          location,
          impact: `Cracked or uneven paving is a trip hazard and can push people onto the road; it is hardest for wheelchair users, older people and anyone with a pram.${reportLine}${problem.evidence?.notes?.[0] ? ` Report: "${problem.evidence.notes[0]}"` : ''}`,
          solution: repairs.length ? `Repair ${ROUND(length)} m of footpath, about ${repairs[0].width_m || 2} m wide.` : 'No repair is in this version.',
          how: repairs.length ? 'The damaged slabs are replaced with a continuous, level surface, so people can stay on the footpath.' : 'Nothing in this version fixes this stretch.',
          outcome: repairs.length ? `${ROUND(length)} m of level footpath where damage was reported. This is the expected result of the repair, not a measurement.` : 'The reported damage stays.',
        } };
    }
    const from = problem.from_m / (total || 1), to = problem.to_m / (total || 1);
    // Always the three summary hours, whatever else the table holds, so every screen gives the same figure.
    const before = stretchShade(table, 'existing', from, to, SUMMARY_HOURS), after = stretchShade(table, 'proposed', from, to, SUMMARY_HOURS);
    const noon = table.hours.includes(12) ? stretchShade(table, 'existing', from, to, [12]) : null;
    const parts = [trees.length && plural(trees.length, `new ${trees[0].maturity || 'young'} tree`), sails.length && plural(sails.length, 'shade sail')].filter(Boolean);
    return { problem_id: problem.id, type: problem.type, from_m: problem.from_m, to_m: problem.to_m,
      shade_before: before, shade_after: after,
      rows: {
        problem: 'Little shade on the walkway',
        location,
        impact: `About ${before}% of this stretch is shaded on average at 9:00, 12:00 and 15:00${noon !== null ? ` (${noon}% at noon)` : ''}, so people walk in direct sun for most of the day.${reportLine}`,
        solution: parts.length ? `${parts.join(' and ')} along this stretch.` : 'No new shade is placed here in this version.',
        how: parts.length ? `Their crowns${sails.length ? ' and canopy' : ''} cast shade onto the walking line; the 3D view shows where the shadow falls at each hour.` : 'Nothing in this version adds shade here.',
        outcome: `Estimated shade on this stretch: ${before}% now, ${after}% after (average of 9:00, 12:00 and 15:00). This is a shade estimate, not a temperature measurement.`,
      } };
  });
}

// What changes for people, for the "After" panel. Every line says what it is based on.
export function benefitsOf(plan, site, hour = 12, table = shadeTable(plan, site, [...new Set([...SUMMARY_HOURS, hour])])) {
  const { total } = corridorGeometry(plan.corridor);
  const lines = [];
  const walkers = Number(plan.walkers_day_estimate) || 0;
  if (walkers) lines.push({ label: 'People who walk here', value: `About ${walkers.toLocaleString('en-MY')} a day`,
    basis: 'Hush planning estimate for 8:00 to 17:00 from walking destinations and reports, not a count.' });
  const reportIds = new Set((plan.problems || []).flatMap(problem => problem.evidence?.report_ids || []));
  const supporters = (plan.problems || []).reduce((sum, problem) => sum + (problem.evidence?.supporters || 0), 0);
  if (reportIds.size) lines.push({ label: 'Reports answered', value: `${plural(reportIds.size, 'resident report')}${supporters ? `, ${plural(supporters, 'supporter')}` : ''}`,
    basis: 'Reports on this street that the problems above come from.' });
  const atHour = scenario => stretchShade(table, scenario, 0, 1, [hour]);
  const before = atHour('existing'), after = atHour('proposed');
  if (before !== null) {
    lines.push({ label: `Walkway in shade at ${String(hour).padStart(2, '0')}:00`, value: `${before}% → ${after}%`, basis: 'Estimate from buildings, existing trees and the proposal.' });
    const newly = table.existing[hour].filter((shaded, i) => !shaded && table.proposed[hour][i]).length;
    lines.push({ label: 'Newly shaded walkway', value: `${ROUND(newly * total / (table.existing[hour].length - 1 || 1))} m at ${String(hour).padStart(2, '0')}:00`, basis: 'Estimate.' });
    lines.push({ label: 'Longest stretch in full sun', value: `${longestSunRun(table, 'existing', hour, total)} m → ${longestSunRun(table, 'proposed', hour, total)} m`, basis: `At ${String(hour).padStart(2, '0')}:00, estimate.` });
  }
  const dayBefore = stretchShade(table, 'existing', 0, 1, SUMMARY_HOURS), dayAfter = stretchShade(table, 'proposed', 0, 1, SUMMARY_HOURS);
  if (dayBefore !== null) lines.push({ label: 'Shade through the day', value: `${dayBefore}% → ${dayAfter}%`, basis: 'Average of 9:00, 12:00 and 15:00, estimate.' });
  const repaired = (plan.repairs || []).reduce((sum, item) => sum + Math.abs(item.to_m - item.from_m), 0);
  if (repaired) lines.push({ label: 'Footpath repaired', value: `${ROUND(repaired)} m of level path`, basis: 'Easier for wheelchair users, prams and older people; an expected benefit, not a measurement.' });
  if (plan.cost_rm) lines.push({ label: 'Estimated cost', value: `RM${plan.cost_rm.toLocaleString('en-MY')}${walkers ? ` · about RM${(plan.cost_rm / walkers).toFixed(2)} per daily walker` : ''}`,
    basis: walkers ? 'Cost divided by the estimated people a day; one-off cost, not per visit.' : 'Planning allowance, not a quotation.' });
  return lines;
}

// Rows for a before/after comparison of two plans: shade and issues. Used by the change preview.
export function impactRows(before, after, site, findConflicts) {
  const tableBefore = shadeTable(before, site), tableAfter = shadeTable(after, site);
  const rows = [];
  for (const hour of SUMMARY_HOURS) {
    const a = stretchShade(tableBefore, 'proposed', 0, 1, [hour]), b = stretchShade(tableAfter, 'proposed', 0, 1, [hour]);
    if (a !== b) rows.push({ field: `shade_${hour}`, label: `Walkway in shade at ${hour}:00 (estimate)`, before: a === null ? null : `${a}%`, after: b === null ? null : `${b}%` });
  }
  const dayA = stretchShade(tableBefore, 'proposed', 0, 1), dayB = stretchShade(tableAfter, 'proposed', 0, 1);
  if (dayA !== dayB) rows.push({ field: 'shade_day', label: 'Shade through the day (estimate)', before: `${dayA}%`, after: `${dayB}%` });
  if (findConflicts) {
    const local = ensureLocal(site, after.corridor);
    const issues = plan => new Map(findConflicts({ plan, buildings: local.buildings, crossings: local.crossings, otherRoads: local.otherRoads })
      .filter(issue => issue.severity !== 'info' && issue.type !== 'still_exposed').map(issue => [issue.id, issue.title]));
    const was = issues(before), now = issues(after);
    for (const [id, title] of now) if (!was.has(id)) rows.push({ field: `issue:${id}`, label: 'New possible issue', before: null, after: title });
    for (const [id, title] of was) if (!now.has(id)) rows.push({ field: `issue:${id}`, label: 'Issue resolved', before: title, after: null });
  }
  return rows;
}

// Items drawn in each 3D view. Existing trees are in both; new trees and sails only in After.
export function viewItems(scenario, { existingTrees = [], trees = [], sails = [] }, show = { trees: true, sails: true }) {
  const after = scenario === 'proposed';
  return [...existingTrees, ...(after && show.trees ? trees : []), ...(after && show.sails ? sails : [])];
}

export { MAPPED_TREE };
