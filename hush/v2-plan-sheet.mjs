// The plan sheet: a saved proposal version drawn as one printable page, the way a work crew reads it.
// A key plan of the whole street, enlarged details with the distances to measure, a schedule of every item,
// the walkway shade today and grown, and a title block. Pure functions that return HTML and SVG strings, so the
// sheet can be tested without a browser and printed by the browser's own print dialog.
// Positions come from the saved plan (distance along the street and sideways), so the sheet always shows
// what the proposal says. The map around the street is drawn from the mapped buildings, roads and trees.
import { pointAlong, sceneFromPlan, CROWN } from './v2-intervention.mjs';
import { placeText, startText, SUMMARY_HOURS } from './v2-site.mjs';
import { SIMULATION_DATE } from './v2-shade.mjs';
import { esc, f0, f1, money, pct, hourText as hour, pt, bboxOf, makeView, poly, scaleBar, northArrow, streetContext, isFootway, uniqueId } from './v2-street-drawing.mjs';
export const SHEET_W = 1120, SHEET_H = 760;
const CLUSTER_GAP_M = 45;       // trees farther apart than this do not share an enlarged detail
const MIN_DETAIL_M = 30;        // an enlarged detail never shows less than this much street
const FIRST_PAGE_ROWS = 10, NEXT_PAGE_ROWS = 28;
// ---- the model: everything the drawing needs, in metres around the start of the street -------------------
export function sheetModel(plan, data = {}, { version = null, published = false, shade = null, printedAt = '' } = {}) {
  const around = streetContext(plan, data);
  const { toXY, walk, total_m: total } = around;
  const scene = sceneFromPlan(plan);
  const treeLine = (plan.cost_breakdown || []).find(line => /street tree/.test(line.item));
  const treeCost = plan.trees.length && treeLine ? treeLine.cost_rm / plan.trees.length : 0;
  const trees = scene.trees.map(tree => {
    const source = plan.trees.find(item => item.id === tree.id);
    const foot = pointAlong(plan.corridor, tree.along, 0).xy;
    return { id: tree.id, mark: tree.id.toUpperCase(), species: tree.species, maturity: tree.maturity, along: tree.along, chainage_m: Math.round(tree.along * total),
      offset_m: tree.offset_m, xy: tree.xy, foot, place: placeText(plan, source), cost_rm: treeCost, problems: source.addresses || [] };
  });
  const repairs = scene.repairs.map(repair => {
    const line = (plan.cost_breakdown || []).find(item => item.item.includes(`Footpath repair ${repair.id}`));
    const from = Math.min(repair.from_m, repair.to_m), to = Math.max(repair.from_m, repair.to_m);
    return { id: repair.id, mark: repair.id.toUpperCase(), from_m: from, to_m: to, length_m: Math.round(to - from), width_m: repair.width_m,
      ring: repair.band.map(toXY), middle: pointAlong(plan.corridor, total ? (from + to) / 2 / total : .5, 0).xy, cost_rm: line?.cost_rm ?? 0 };
  });
  // A covered walkway is a roof over the walking line, drawn to scale; a bus stop shelter is a roof beside it, at a mapped stop.
  const walkways = scene.walkways.map(walkway => {
    const line = (plan.cost_breakdown || []).find(item => item.item.includes(`Covered walkway ${walkway.id}:`));
    const from = Math.min(walkway.from_m, walkway.to_m), to = Math.max(walkway.from_m, walkway.to_m);
    return { id: walkway.id, mark: walkway.id.toUpperCase(), from_m: from, to_m: to, length_m: Math.round(to - from), width_m: walkway.width_m,
      ring: walkway.band.map(toXY), middle: pointAlong(plan.corridor, total ? (from + to) / 2 / total : .5, 0).xy, cost_rm: line?.cost_rm ?? 0 };
  });
  const shelters = scene.shelters.map(shelter => {
    const source = plan.shelters.find(item => item.id === shelter.id);
    const line = (plan.cost_breakdown || []).find(item => item.item.includes(`Bus stop shelter ${shelter.id} `));
    return { id: shelter.id, mark: shelter.id.toUpperCase(), stop_name: shelter.stop_name, ring: shelter.ring, xy: shelter.xy, along: shelter.along, chainage_m: Math.round(shelter.along * total),
      offset_m: shelter.offset_m, place: placeText(plan, source), cost_rm: line?.cost_rm ?? 0 };
  });
  const rows = [
    ...trees.map(tree => ({ mark: tree.mark, item: `${tree.species}, ${tree.maturity === 'mature' ? 'grown' : 'young'}`, place: tree.place.replace(', 3 m from the walking line', ''), chainage_m: tree.chainage_m, cost_rm: tree.cost_rm })),
    ...repairs.map(repair => ({ mark: repair.mark, item: `Footpath repair, ${repair.length_m} m × ${f1(repair.width_m)} m`, place: `${f0(repair.from_m)} to ${f0(repair.to_m)} m along`, chainage_m: Math.round(repair.from_m), cost_rm: repair.cost_rm })),
    ...walkways.map(walkway => ({ mark: walkway.mark, item: `Covered walkway, ${walkway.length_m} m × ${f1(walkway.width_m)} m`, place: `${f0(walkway.from_m)} to ${f0(walkway.to_m)} m along`, chainage_m: Math.round(walkway.from_m), cost_rm: walkway.cost_rm })),
    ...shelters.map(shelter => ({ mark: shelter.mark, item: `Bus stop shelter${shelter.stop_name ? `, ${shelter.stop_name}` : ''}`, place: shelter.place, chainage_m: shelter.chainage_m, cost_rm: shelter.cost_rm })),
  ];
  const windows = detailWindows(trees, total, walk);
  const shown = new Set(windows.flatMap(item => item.trees.map(tree => tree.id)));
  return {
    street: plan.street, total_m: total, walk, version, published, printedAt,
    plan_label: `Plan ${String(plan.option_id || '').toUpperCase()}`.trim(), cost_rm: plan.cost_rm, budget_rm: plan.budget_rm,
    start_text: startText(plan), trees, repairs, walkways, shelters, rows, windows, tagged: trees.filter(tree => !shown.has(tree.id)),
    context: { buildings: around.buildings, mappedTrees: around.mappedTrees, crossings: around.crossings, roads: around.roads },
    shade: shade ? shadeRows(shade) : null,
    problems: (plan.problems || []).map(problem => ({ id: problem.id, type: problem.type })),
  };
}
const shadeRows = cases => SUMMARY_HOURS.map(h => {
  const row = cases.today.find(item => item.hour === h), grown = cases.grown.find(item => item.hour === h);
  return { hour: h, before: row?.existing ?? null, young: row?.proposed ?? null, grown: cases.canGrow ? grown?.proposed ?? null : null };
});
// Trees close together share an enlarged detail. At most two details fit; the busiest groups are chosen.
export function detailWindows(trees, total, walk) {
  const sorted = [...trees].sort((a, b) => a.along - b.along);
  const clusters = [];
  for (const tree of sorted) {
    const last = clusters.at(-1);
    if (last && (tree.along - last.at(-1).along) * total <= CLUSTER_GAP_M) last.push(tree); else clusters.push([tree]);
  }
  const chosen = clusters.map((list, index) => ({ list, index })).filter(item => item.list.length > 1)
    .sort((a, b) => b.list.length - a.list.length || a.index - b.index).slice(0, 2).sort((a, b) => a.index - b.index);
  return chosen.map(({ list }, k) => {
    const points = list.flatMap(tree => [tree.xy, tree.foot]);
    let box = bboxOf(points);
    const grow = (lo, hi) => (hi - lo < MIN_DETAIL_M ? (MIN_DETAIL_M - (hi - lo)) / 2 : 0);
    const gx = grow(box[0], box[2]), gy = grow(box[1], box[3]);
    box = [box[0] - gx, box[1] - gy, box[2] + gx, box[3] + gy];
    return { tag: 'AB'[k], trees: list, box, from_m: list[0].chainage_m, to_m: list.at(-1).chainage_m };
  });
}
// ---- drawing ---------------------------------------------------------------------------------------------
function mapSVG(model, v, { street = true, north = false, tags = false, windows = [] } = {}) {
  const id = uniqueId(), out = [];
  for (const road of model.context.roads) out.push(`<polyline class="${isFootway(road) ? 'm-foot' : 'm-line'}" points="${poly(v, road.pts)}"/>`);
  for (const building of model.context.buildings) out.push(`<polygon class="m-bldg" points="${poly(v, building.ring)}"/>`);
  out.push(`<defs><pattern id="hatch${id}" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><path d="M0 0V6" class="m-hatch"/></pattern></defs>`);
  for (const repair of model.repairs) out.push(`<polygon class="m-repair" points="${poly(v, repair.ring)}" style="fill:url(#hatch${id})"/>`);
  for (const walkway of model.walkways) out.push(`<polygon class="m-roof" data-id="${esc(walkway.id)}" points="${poly(v, walkway.ring)}"/>`);
  for (const shelter of model.shelters) {
    const [x, y] = v.p(shelter.xy);
    out.push(`<g class="m-item" data-id="${esc(shelter.id)}"><polygon class="m-shelter" points="${poly(v, shelter.ring)}"/><path class="sym-x" transform="translate(${x.toFixed(1)} ${y.toFixed(1)})" d="M-4 -4L4 4M4 -4L-4 4"/></g>`);
  }
  const ribbon = Math.max(3, v.m(4));
  out.push(`<polyline class="m-ribbon-casing" points="${poly(v, model.walk)}" style="stroke-width:${ribbon + 3}px"/>`);
  out.push(`<polyline class="m-ribbon" points="${poly(v, model.walk)}" style="stroke-width:1.6px"/>`);
  for (const p of model.context.mappedTrees) { const [x, y] = v.p(p); out.push(`<circle class="m-mapped" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${Math.max(2.5, v.m(3)).toFixed(1)}"/>`); }
  for (const p of model.context.crossings) {
    const [x, y] = v.p(p);
    out.push(`<g class="m-cross" transform="translate(${x.toFixed(1)} ${y.toFixed(1)})"><rect x="-7" y="-5" width="14" height="10" rx="2"/><path d="M-3 -3v6M0 -3v6M3 -3v6"/></g>`);
  }
  if (street && model.walk.length > 1) {
    const forward = model.walk.at(-1)[0] >= model.walk[0][0];
    const line = forward ? model.walk : [...model.walk].reverse();
    out.push(`<defs><path id="street${id}" d="M${line.map(q => v.p(q).map(n => n.toFixed(1)).join(' ')).join(' L')}"/></defs>`);
    out.push(`<text class="m-street" dy="${-(ribbon / 2 + 5)}"><textPath href="#street${id}" startOffset="38%">${esc(model.street)}</textPath></text>`);
  }
  for (const tree of model.trees) out.push(treeSymbol(v, tree));
  if (tags) {
    for (const tree of model.tagged) out.push(tag(v, tree, `${tree.mark} · ${f0(tree.chainage_m)} m`, 12));
    for (const repair of model.repairs) {
      const [x, y] = v.p(repair.middle);
      out.push(`<text class="tag acc" x="${(x + 8).toFixed(1)}" y="${(y - 12).toFixed(1)}">${esc(repair.mark)} · ${repair.length_m} m</text>`);
    }
    for (const walkway of model.walkways) {
      const [x, y] = v.p(walkway.middle);
      out.push(`<text class="tag acc" x="${(x + 8).toFixed(1)}" y="${(y + 20).toFixed(1)}">${esc(walkway.mark)} · ${walkway.length_m} m covered</text>`);
    }
    for (const shelter of model.shelters) {
      const [x, y] = v.p(shelter.xy);
      out.push(`<text class="tag acc" x="${(x + 10).toFixed(1)}" y="${(y - 8).toFixed(1)}">${esc(shelter.mark)} · bus stop shelter</text>`);
    }
    for (const win of windows) {
      const [x0, y0] = v.p([win.box[0], win.box[3]]), [x1, y1] = v.p([win.box[2], win.box[1]]);
      out.push(`<g><rect class="win-box" x="${x0.toFixed(1)}" y="${y0.toFixed(1)}" width="${(x1 - x0).toFixed(1)}" height="${(y1 - y0).toFixed(1)}"/><text class="tag acc" x="${(x1 + 5).toFixed(1)}" y="${(y0 + 2).toFixed(1)}">${win.tag}</text></g>`);
    }
  }
  out.push(scaleBar(v));
  if (north) out.push(northArrow(v));
  return `<svg class="map" width="${v.w}" height="${v.h}" viewBox="0 0 ${v.w} ${v.h}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${esc(`${model.street} ${tags ? 'key plan' : 'detail'}`)}">${out.join('')}</svg>`;
}
// A tree: dashed circle for the assumed full-size crown to scale, solid circle for the tree as planted, and a cross at the trunk.
function treeSymbol(v, tree) {
  const [x, y] = v.p(tree.xy);
  const planted = CROWN[tree.maturity] || CROWN.young;
  return `<g class="m-item" data-id="${esc(tree.id)}" transform="translate(${x.toFixed(1)} ${y.toFixed(1)})"><circle class="sym-crown" r="${v.m(CROWN.mature.radius_m).toFixed(1)}"/>`
    + `<circle class="sym-young" r="${Math.max(2, v.m(planted.radius_m)).toFixed(1)}"/><circle class="sym" r="3.2"/><path class="sym-x" d="M-6 0H6M0 -6V6"/></g>`;
}
// The side of the walking line a tree stands on, as a unit vector on the page.
function sideOf(v, tree) {
  const [x, y] = v.p(tree.xy), [fx, fy] = v.p(tree.foot);
  const d = Math.hypot(x - fx, y - fy) || 1;
  return [(x - fx) / d, (y - fy) / d];
}
function tag(v, tree, text, gap) {
  const [x, y] = v.p(tree.xy), [sx, sy] = sideOf(v, tree);
  const anchor = sx > .3 ? 'start' : sx < -.3 ? 'end' : 'middle';
  return `<text class="tag" text-anchor="${anchor}" x="${(x + sx * gap).toFixed(1)}" y="${(y + sy * gap + 4).toFixed(1)}">${esc(text)}</text>`;
}
// A dimension: a line between two points of the drawing, pushed sideways by `push` (page pixels), with ticks and the text.
function dimension(v, a, b, text, push) {
  const A = v.p(a), B = v.p(b), dx = B[0] - A[0], dy = B[1] - A[1], len = Math.hypot(dx, dy) || 1, ux = dx / len, uy = dy / len;
  const A2 = [A[0] + push[0], A[1] + push[1]], B2 = [B[0] + push[0], B[1] + push[1]];
  const tick = P => `<path d="M${(P[0] - ux * 3.5 - uy * 3.5).toFixed(1)} ${(P[1] - uy * 3.5 + ux * 3.5).toFixed(1)}L${(P[0] + ux * 3.5 + uy * 3.5).toFixed(1)} ${(P[1] + uy * 3.5 - ux * 3.5).toFixed(1)}"/>`;
  const reach = P => { const k = 1 + 5 / (Math.hypot(push[0], push[1]) || 1); return `<path d="M${P[0].toFixed(1)} ${P[1].toFixed(1)}L${(P[0] + push[0] * k).toFixed(1)} ${(P[1] + push[1] * k).toFixed(1)}" style="opacity:.55"/>`; };
  let angle = Math.atan2(dy, dx) * 180 / Math.PI;
  if (angle > 90 || angle < -90) angle += 180;
  const norm = Math.hypot(push[0], push[1]) || 1, mid = [(A2[0] + B2[0]) / 2 + push[0] / norm * 8, (A2[1] + B2[1]) / 2 + push[1] / norm * 8];
  return `<g class="dim">${reach(A)}${reach(B)}<path d="M${pt(A2)}L${pt(B2)}"/>${tick(A2)}${tick(B2)}</g>`
    + `<text class="dim-text" text-anchor="middle" dominant-baseline="central" transform="translate(${pt(mid)}) rotate(${angle.toFixed(1)})">${esc(text)}</text>`;
}
// The enlarged view of a group of trees: each tree's mark, the distance between neighbours along the street,
// and how far the first tree stands from the walking line.
function detailSVG(model, win, w, h) {
  // The view must hold the trees, their marks (beyond the tree) and the chain of distances (on the walking line's far side).
  // The scale is worked out once to turn those page distances into metres, then the box is widened to include them.
  const rough = makeView(w, h, win.box, 14);
  const reach = points => points.flatMap(tree => {
    const away = [tree.xy[0] - tree.foot[0], tree.xy[1] - tree.foot[1]], n = Math.hypot(...away) || 1;
    return [[tree.xy[0] + away[0] / n * 40 / rough.s, tree.xy[1] + away[1] / n * 40 / rough.s], [tree.foot[0] - away[0] / n * 56 / rough.s, tree.foot[1] - away[1] / n * 56 / rough.s]];
  });
  const v = makeView(w, h, bboxOf([[win.box[0], win.box[1]], [win.box[2], win.box[3]], ...reach(win.trees)]), 6);
  const svg = mapSVG(model, v, { street: false });
  const list = win.trees, first = list[0], [sx, sy] = sideOf(v, first);
  const parts = list.map(tree => tag(v, tree, tree.mark, 17));
  list.slice(1).forEach((tree, i) => {
    const previous = list[i];
    parts.push(dimension(v, previous.foot, tree.foot, `${f1((tree.along - previous.along) * model.total_m)} m`, [-sx * 26, -sy * 26]));
  });
  // The sideways distance is drawn just beyond the first tree, on the side away from the chain of distances, so the two never meet.
  const [fx, fy] = v.p(first.foot), [nx, ny] = v.p(list[1].foot), run = Math.hypot(nx - fx, ny - fy) || 1;
  parts.push(dimension(v, first.foot, first.xy, `${f1(Math.abs(first.offset_m))} m`, [-(nx - fx) / run * 18, -(ny - fy) / run * 18]));
  return svg.replace('</svg>', `${parts.join('')}</svg>`);
}
// ---- the page --------------------------------------------------------------------------------------------
const view = (x, y, w, h, tagText, content) => `<div class="sh-view" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px"><span class="sh-tag">${esc(tagText)}</span>${content}</div>`;
function scheduleTable(rows, { total = null, left = 26, top = 452, width = 576, continued = false } = {}) {
  const body = rows.map(row => `<tr><td>${esc(row.mark)}</td><td>${esc(row.item)}</td><td>${esc(row.place)}</td><td class="n">${f0(row.chainage_m)}</td><td class="n">${money(row.cost_rm)}</td></tr>`).join('');
  const foot = total === null ? `<tr><td colspan="5">${continued ? 'Continued on the next sheet' : ''}</td></tr>`
    : `<tr><td colspan="4">Total, planning allowance</td><td class="n">${money(total)}</td></tr>`;
  return `<table class="sh-table" style="left:${left}px;top:${top}px;width:${width}px"><thead><tr><th>Mark</th><th>Item</th><th>Position</th><th class="n">Chainage, m</th><th class="n">Allowance</th></tr></thead><tbody>${body}</tbody><tfoot>${foot}</tfoot></table>`;
}
function shadeBox(model, top) {
  if (!model.shade) return '';
  const grown = model.shade.some(row => row.grown !== null);
  const head = `<tr><th>Walkway in shade</th><th class="n">Before</th><th class="n">${grown ? 'After, young' : 'After'}</th>${grown ? '<th class="n">After, grown</th>' : ''}</tr>`;
  const body = model.shade.map(row => `<tr><td>${hour(row.hour)}</td><td class="n">${pct(row.before)}</td><td class="n">${pct(row.young)}</td>${grown ? `<td class="n">${pct(row.grown)}</td>` : ''}</tr>`).join('');
  const date = new Date(`${SIMULATION_DATE}T12:00:00Z`).toLocaleDateString('en-MY', { day: 'numeric', month: 'long', timeZone: 'UTC' });
  return `<div class="sh-shade" style="top:${top}px"><table>${head}${body}</table><p>Modelled for ${esc(date)} from mapped buildings, mapped trees and assumed crowns. Not a measurement.</p></div>`;
}
function titleBlock(model, page, pages) {
  const measured = model.start_text.replace(/^Distances are measured from the /, '').replace(/ \(.*$/, '');
  const version = model.version ? `Version ${model.version}${model.published ? ' · Published' : ' · Not published'}` : 'Not saved as a proposal yet';
  const trees = model.trees.length, repairs = model.repairs.length, roofed = model.walkways.reduce((sum, walkway) => sum + walkway.length_m, 0), shelters = model.shelters.length;
  const works = [trees ? `${trees} tree${trees === 1 ? '' : 's'}` : '', roofed ? `${roofed} m covered walkway` : '', shelters ? `${shelters} bus stop shelter${shelters === 1 ? '' : 's'}` : '',
    repairs ? `${repairs} footpath repair${repairs === 1 ? '' : 's'}` : ''].filter(Boolean).join(', ') || 'No works';
  return `<div class="sh-title">
      <div><small>Project</small><b>${esc(model.street)}</b><br>${esc(works)}</div>
      <div><small>Plan</small><b>${esc(model.plan_label)}</b> · ${money(model.cost_rm)}<br>${esc(version)}</div>
      <div><small>Measured from</small>${esc(measured)}<br>Street length ${f0(model.total_m)} m</div>
      <div><small>Status</small><b>Draft for site review</b><br>Not for construction</div>
      <div><small>Map data</small>OpenStreetMap contributors${model.printedAt ? `<br>Printed ${esc(model.printedAt)}` : ''}</div>
      <div><small>Sheet</small>${page} of ${pages} · scale bars only</div>
    </div>`;
}
function notes(model) {
  return `<div class="sh-notes"><b>Notes.</b> 1. Positions follow the saved proposal and the mapped data. Verge width, utilities and root space need a site check before work. `
    + `2. Allowances are planning figures, not quotations. 3. Solid circle: tree as planted. Dashed circle: assumed full-size crown, ${CROWN.mature.radius_m * 2} m wide. `
    + `4. Distances are in metres, along and across the mapped walking line. Chainage is measured from the start of the street.`
    + (model.walkways.length || model.shelters.length ? ` 5. Roofs: outlined strip is a covered walkway, filled rectangle a bus stop shelter. Check services, drainage, ownership and the bus operator first.` : '')
    + `</div>`;
}
const head = (model, subtitle) => `<div class="sh-head"><h4>${esc(model.street)}: ${esc(model.plan_label)}</h4><span>${esc(subtitle)} · draft for site review</span></div>`;
// All pages of the sheet. Page 1 has the drawings; a long schedule continues on the pages after it.
export function sheetPages(model) {
  const rest = model.rows.slice(FIRST_PAGE_ROWS);
  const chunks = [];
  for (let i = 0; i < rest.length; i += NEXT_PAGE_ROWS) chunks.push(rest.slice(i, i + NEXT_PAGE_ROWS));
  const pages = 1 + chunks.length;
  const klass = 'sheet bp';
  const first = [];
  const winH = model.shade ? 420 : 526, windows = model.windows;
  const keyW = windows.length ? 576 : 1070, keyH = 380;
  const keyBox = bboxOf([...model.walk, ...model.trees.map(tree => tree.xy), ...model.repairs.flatMap(repair => repair.ring), ...model.walkways.flatMap(walkway => walkway.ring), ...model.shelters.flatMap(shelter => shelter.ring)]);
  const keyView = makeView(keyW, keyH, keyBox, 30);
  first.push(view(26, 62, keyW, keyH, 'KEY PLAN', mapSVG(model, keyView, { north: true, tags: true, windows })));
  if (windows.length) {
    const each = windows.length === 1 ? winH : (winH - 10) / 2;
    windows.forEach((win, k) => {
      const y = 62 + k * (each + 10);
      const range = win.from_m === win.to_m ? `${f0(win.from_m)} m` : `${f0(win.from_m)} to ${f0(win.to_m)} m`;
      first.push(view(616, y, 480, each, `DETAIL ${win.tag} · ${range} ALONG`, detailSVG(model, win, 480, each)));
    });
  }
  const shadeTop = 492;
  const keep = model.rows.slice(0, FIRST_PAGE_ROWS);
  const body = [
    `<div class="sh-grid"></div>`, head(model, 'Plan sheet'), ...first,
    model.shade ? shadeBox(model, shadeTop) : '',
    scheduleTable(keep, { total: pages === 1 ? model.cost_rm : null, continued: pages > 1 }),
    titleBlock(model, 1, pages), notes(model),
  ];
  const result = [`<div class="${klass}" id="sheet-1">${body.join('')}</div>`];
  chunks.forEach((chunk, k) => {
    const last = k === chunks.length - 1;
    result.push(`<div class="${klass}" id="sheet-${k + 2}"><div class="sh-grid"></div>${head(model, 'Schedule, continued')}`
      + scheduleTable(chunk, { total: last ? model.cost_rm : null, continued: !last, left: 26, top: 62, width: 1068 })
      + titleBlock(model, k + 2, pages) + `</div>`);
  });
  return result;
}
