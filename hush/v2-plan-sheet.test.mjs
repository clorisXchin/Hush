import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildPlan, validateCreate } from '../backend/ai/intervention.mjs';
import { siteFromMap, localSite } from './v2-site.mjs';
import { proposalCorridor, sheetLink, viewerLink } from './v2-proposal-card.mjs';
import { shadeCases } from './v2-shade-compare.mjs';
import { sheetModel, sheetPages, detailWindows } from './v2-plan-sheet.mjs';
const map = JSON.parse(readFileSync(new URL('./brickfields-map.json', import.meta.url)));
const site = siteFromMap(map);
const road = name => map.roads.find(item => item.name === name && item.walkable);
const BERHALA = road('Jalan Berhala');
const BROKEN = { id: 'broken-1', kind: 'broken', note: 'Cracked slabs.', coordinates: BERHALA.coordinates[Math.floor(BERHALA.coordinates.length / 2)], support_count: 3 };
const planFor = (street, option = 'c', reports = []) => buildPlan(validateCreate({ street: street.name, road_id: street.id, corridor: proposalCorridor(street), option_id: option, budget_rm: 15000 }),
  'prop-00000000-0000-0000-0000-000000000000', { site, reports });
const shadeOf = plan => { const local = localSite(site, plan.corridor); return shadeCases(plan, { buildings: local.buildings, mappedTrees: local.mappedTrees }); };
const berhala = planFor(BERHALA, 'c', [BROKEN]);
const page = (plan, extra = {}) => sheetPages(sheetModel(plan, map, extra));
test('the schedule lists every tree, repair and covered walkway with its chainage and allowance, and adds up to the plan cost', () => {
  assert.equal(berhala.trees.length, 8);
  assert.equal(berhala.repairs.length, 1);
  assert.equal(berhala.walkways.length, 1);
  const model = sheetModel(berhala, map);
  assert.deepEqual(model.rows.map(row => row.mark), ['T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'T8', 'R1', 'W1']);
  assert.equal(model.rows.reduce((sum, row) => sum + row.cost_rm, 0), berhala.cost_rm);
  for (const tree of model.trees) assert.equal(tree.chainage_m, Math.round(tree.along * model.total_m));
  assert.equal(model.rows.find(row => row.mark === 'R1').chainage_m, Math.round(berhala.repairs[0].from_m));
  assert.equal(model.rows.find(row => row.mark === 'W1').chainage_m, Math.round(berhala.walkways[0].from_m));
});
test('a bus stop shelter is in the schedule with its stop, and the sheet draws it and the covered walkway to scale', () => {
  const tun = planFor(map.roads.find(item => item.id === 'way/656394645'), 'c');
  assert.equal(tun.shelters.length, 1);
  const model = sheetModel(tun, map);
  const row = model.rows.find(item => item.mark === 'B1');
  assert.deepEqual([row.item, row.cost_rm], ['Bus stop shelter, Hotel Prescott', 20000]);
  assert.equal(model.rows.reduce((sum, item) => sum + item.cost_rm, 0), tun.cost_rm);
  const [first] = sheetPages(model);
  assert.ok(first.includes('class="m-shelter"') && first.includes('class="m-roof"'));
  for (const text of ['B1 · bus stop shelter', 'W1 · 24 m covered', '24 m covered walkway, 1 bus stop shelter', 'Covered walkway, 24 m × 3.0 m', 'Bus stop shelter, Hotel Prescott', '5. Roofs:']) assert.ok(first.includes(text), text);
  const without = sheetPages(sheetModel({ ...tun, shelters: [], walkways: [] }, map))[0];
  assert.ok(!without.includes('Roofs:') && !without.includes('m-shelter'));
});
test('every tree is either in an enlarged detail or tagged on the key plan, and at most two details are drawn', () => {
  const model = sheetModel(berhala, map);
  assert.ok(model.windows.length >= 1 && model.windows.length <= 2);
  const inWindows = model.windows.flatMap(win => win.trees.map(tree => tree.id));
  assert.deepEqual([...inWindows, ...model.tagged.map(tree => tree.id)].sort(), model.trees.map(tree => tree.id).sort());
  assert.equal(new Set(inWindows).size, inWindows.length, 'no tree is in two details');
  for (const win of model.windows) for (const tree of win.trees) {
    assert.ok(tree.xy[0] >= win.box[0] && tree.xy[0] <= win.box[2] && tree.xy[1] >= win.box[1] && tree.xy[1] <= win.box[3], `${tree.id} lies inside detail ${win.tag}`);
  }
});
test('details group trees that stand close together, and trees far apart are not drawn as one', () => {
  const tree = (id, metres) => ({ id, along: metres / 400, chainage_m: metres, xy: [metres, 0], foot: [metres, -3] });
  const windows = detailWindows([tree('t1', 10), tree('t2', 30), tree('t3', 200), tree('t4', 215), tree('t5', 230), tree('t6', 380)], 400, []);
  assert.deepEqual(windows.map(win => win.trees.map(item => item.id)), [['t1', 't2'], ['t3', 't4', 't5']]);
  assert.deepEqual(windows.map(win => win.tag), ['A', 'B']);
  assert.ok(windows.every(win => win.box[2] - win.box[0] >= 30), 'a detail never zooms in past 30 m');
  assert.deepEqual(detailWindows([tree('t1', 10), tree('t2', 200)], 400, []), []);
});
test('page 1 carries the street, the plan, every mark, the distances between trees, the total and the status', () => {
  const [first, ...more] = page(berhala, { version: 2, published: true, shade: shadeOf(berhala) });
  assert.equal(more.length, 0);
  for (const text of ['Jalan Berhala: Plan C', 'KEY PLAN', 'DETAIL A', 'Draft for site review', 'Not for construction', 'Version 2 · Published', 'OpenStreetMap contributors', 'RM70,000', '1 of 1',
    'Footpath repair, 20 m', 'Covered walkway, 24 m', '8 trees, 24 m covered walkway, 1 footpath repair']) assert.ok(first.includes(text), text);
  for (const mark of ['T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'T8', 'R1', 'W1']) assert.ok(first.includes(`<td>${mark}</td>`), `schedule row ${mark}`);
  const model = sheetModel(berhala, map);
  for (const win of model.windows) win.trees.slice(1).forEach((tree, i) => {
    const gap = ((tree.along - win.trees[i].along) * model.total_m).toFixed(1);
    assert.ok(first.includes(`${gap} m`), `distance ${gap} m between ${win.trees[i].mark} and ${tree.mark}`);
  });
  assert.ok(!/sail/i.test(first));
});
test('the shade table shows before, young and grown at 9, 12 and 15, and is left out when there is no shade data', () => {
  const shade = shadeOf(berhala);
  const [withShade] = page(berhala, { shade });
  for (const text of ['Walkway in shade', 'After, young', 'After, grown', '09:00', '12:00', '15:00', 'Modelled for 21 March']) assert.ok(withShade.includes(text), text);
  const noon = shade.today.find(row => row.hour === 12), grownNoon = shade.grown.find(row => row.hour === 12);
  assert.ok(withShade.includes(`${grownNoon.proposed}%`), 'grown figure at noon');
  assert.ok(noon.existing !== null);
  const [without] = page(berhala);
  assert.ok(!without.includes('Walkway in shade'));
  assert.ok(without.includes('DETAIL A'), 'the details use the space the shade table would take');
});
test('the sheet is always the blueprint: there is no paper look and no way to switch', () => {
  const [sheet] = page(berhala);
  assert.match(sheet, /class="sheet bp"/);
  assert.ok(!/paper/i.test(sheet));
  for (const file of ['plan-sheet.html', 'plan-sheet.js', 'plan-sheet-drawing.css', 'v2-plan-check.mjs']) {
    const text = readFileSync(new URL(`./${file}`, import.meta.url), 'utf8');
    assert.ok(!/style-paper|style-blueprint|sheet\.paper|'paper'|>Paper</.test(text), `${file} has no paper option`);
  }
});
test('a long schedule continues on more sheets, and the total is printed once, on the last', () => {
  const trees = Array.from({ length: 45 }, (_, i) => ({ id: `t${i + 1}`, species: 'Bunga Tanjung', along: (i + .5) / 45, offset_m: 3, maturity: 'young', addresses: [] }));
  const long = { ...berhala, trees, repairs: [], walkways: [], shelters: [], problems: [], cost_breakdown: [{ item: '45 street trees', cost_rm: 22500 }], cost_rm: 22500 };
  const pages = page(long);
  assert.equal(pages.length, 3);
  assert.deepEqual(pages.map(html => (html.match(/<td>T\d+<\/td>/g) || []).length), [10, 28, 7]);
  assert.equal(pages.filter(html => html.includes('Total, planning allowance')).length, 1);
  assert.ok(pages.at(-1).includes('RM22,500') && pages[1].includes('Continued on the next sheet'));
  pages.forEach((html, k) => assert.ok(html.includes(`${k + 1} of 3`)));
  const marks = pages.flatMap(html => html.match(/<td>T\d+<\/td>/g));
  assert.equal(new Set(marks).size, 45, 'each tree is on exactly one sheet');
});
test('a plan with no trees, or with only a repair, still draws a sheet', () => {
  const bare = { ...berhala, trees: [], walkways: [], shelters: [], cost_breakdown: berhala.cost_breakdown.filter(line => /Footpath repair/.test(line.item)) };
  bare.cost_rm = bare.cost_breakdown.reduce((sum, line) => sum + line.cost_rm, 0);
  const [html] = page(bare);
  assert.ok(html.includes('KEY PLAN') && !html.includes('DETAIL A') && html.includes('R1'));
  assert.ok(html.includes('1 footpath repair') && !html.includes('0 trees'));
  const empty = page({ ...bare, repairs: [], cost_breakdown: [], cost_rm: 0 })[0];
  assert.ok(empty.includes('No works') && empty.includes('RM0'));
});
test('street names and species are escaped in the sheet', () => {
  const hostile = { ...berhala, street: '<img src=x onerror=alert(1)> & "Jalan"', trees: berhala.trees.map(tree => ({ ...tree, species: '<b>Tree</b>' })) };
  const [html] = page(hostile);
  assert.ok(!html.includes('<img') && !html.includes('<b>Tree'));
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt; &amp; &quot;Jalan&quot;'));
});
test('the page, its styles and its links exist', () => {
  const html = readFileSync(new URL('./plan-sheet.html', import.meta.url), 'utf8');
  for (const needle of ['./plan-sheet.css', './plan-sheet.js', 'id="print"', 'id="back-3d"']) assert.ok(html.includes(needle), needle);
  const css = readFileSync(new URL('./plan-sheet.css', import.meta.url), 'utf8');
  assert.match(css, /@page\{size:A4 landscape/);
  assert.match(css, /print-color-adjust:exact/);
  assert.match(readFileSync(new URL('./map-3d.js', import.meta.url), 'utf8'), /plan-sheet\.html\?proposal=/);
});
test('the proposal card and the detail link to the sheet of the current version', () => {
  assert.equal(sheetLink('prop-1', 3), './plan-sheet.html?proposal=prop-1&version=3');
  assert.equal(sheetLink('a b', 1), './plan-sheet.html?proposal=a%20b&version=1');
  assert.equal(viewerLink('prop-1', 3).replace('map-3d', 'plan-sheet'), sheetLink('prop-1', 3), 'same address shape as the 3D view');
  assert.match(readFileSync(new URL('./v2-proposal-card.mjs', import.meta.url), 'utf8'), /sheetLink\(proposal\.id, version\.version\)/);
  const review = readFileSync(new URL('./v2-proposal-review.mjs', import.meta.url), 'utf8');
  assert.match(review, /sheetLink\(proposal\.id, proposal\.current_version\)/);
});
