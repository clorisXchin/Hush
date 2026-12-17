import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { siteFromMap, localSite } from './v2-site.mjs';
import { planLayout } from './v2-plan-layout.mjs';
import { streetContext, walkSlice, makeView } from './v2-street-drawing.mjs';
import { shadeCases } from './v2-shade-compare.mjs';
import { shadeAnalysis } from './v2-shade.mjs';
import { shadeViewSVG, shadeChartSVG, shadeLegendItems, shadeLegendFor } from './v2-shade-view.mjs';
import { createPlanCheck } from './v2-plan-check.mjs';
const map = JSON.parse(readFileSync(new URL('./brickfields-map.json', import.meta.url)));
const site = siteFromMap(map);
const TUN = map.roads.find(road => road.id === 'way/656394645');
const { plan } = planLayout(TUN, 'c', site);
const local = localSite(site, plan.corridor);
const around = streetContext(plan, map);
const cases = shadeCases(plan, { buildings: local.buildings, mappedTrees: local.mappedTrees });
test('the shade view numbers every new tree and reports the same percentages as the shade code', () => {
  const view = shadeViewSVG(plan, around, local, { hour: 10 });
  assert.equal((view.svg.match(/class="sv-tree"/g) || []).length, 8);
  for (const mark of ['T1', 'T8']) assert.ok(view.svg.includes(`<text>${mark}</text>`));
  const input = scenario => ({ plan, buildings: local.buildings, mappedTrees: local.mappedTrees, hour: 10, scenario });
  assert.equal(view.before, shadeAnalysis(input('existing')).percent);
  assert.equal(view.after, shadeAnalysis(input('proposed')).percent);
  assert.ok(view.after > view.before, 'the plan adds shade at 10:00');
  assert.ok(view.svg.includes(`${view.after}% of the walkway in shade with young trees, ${view.before}% today`));
  assert.ok(view.svg.includes('sv-walk is-shade') && view.svg.includes('sv-walk is-sun'), 'the walkway is coloured by sun and shade');
  assert.ok(view.svg.includes('sv-shade-new'), 'shade added by the plan is its own layer');
});
test('grown trees are drawn with their full-size crown and shade more than young ones', () => {
  const young = shadeViewSVG(plan, around, local, { hour: 12, growth: 'today' }), grown = shadeViewSVG(plan, around, local, { hour: 12, growth: 'grown' });
  assert.equal((young.svg.match(/sv-crown is-grown/g) || []).length, 0);
  assert.equal((grown.svg.match(/sv-crown is-grown/g) || []).length, 8);
  assert.ok(grown.after > young.after, `${grown.after} > ${young.after}`);
  assert.equal(grown.before, young.before, 'the Before figure does not depend on the tree size');
  assert.equal(grown.after, cases.grown.find(row => row.hour === 12).proposed, 'the view and the bars agree');
});
test('when the sun is too low the view says so instead of drawing a wrong figure', () => {
  const view = shadeViewSVG(plan, around, local, { hour: 19 });
  assert.equal(view.before, null);
  assert.match(view.reason, /too low/);
  assert.ok(!view.svg.includes('sv-shade-new') && !view.svg.includes('is-shade'));
  assert.ok(view.svg.includes('the sun is too low for a shade estimate'));
});
test('street names are escaped in the drawing', () => {
  const hostile = { ...plan, street: '<script>alert(1)</script>' };
  const view = shadeViewSVG(hostile, around, local, { hour: 12 });
  assert.ok(!view.svg.includes('<script>') && view.svg.includes('&lt;script&gt;'));
});
test('the day chart has a line for before, young and grown, and breaks a line where an hour has no figure', () => {
  const chart = shadeChartSVG(cases, { hour: 12 });
  for (const line of ['sc-before', 'sc-young', 'sc-grown']) assert.ok(chart.includes(`class="${line}"`), line);
  assert.ok(chart.includes('sc-now'));
  assert.equal((chart.match(/<polyline/g) || []).length, 3);
  const noGrow = shadeChartSVG({ ...cases, canGrow: false });
  assert.ok(!noGrow.includes('sc-grown'));
  const gap = { canGrow: false, today: [{ hour: 8, existing: 10, proposed: 20 }, { hour: 9, existing: null, proposed: null }, { hour: 10, existing: 10, proposed: 30 }, { hour: 11, existing: 5, proposed: 40 }], grown: [] };
  assert.equal((shadeChartSVG(gap).match(/class="sc-before"/g) || []).length, 2, 'two segments around the missing hour');
  assert.ok(shadeChartSVG(gap).includes('100%') === false && shadeChartSVG(gap).includes('50%'), 'the scale fits the data');
});
test('a stretch of the walking line can be cut out by distance', () => {
  const walk = [[0, 0], [10, 0], [10, 10]];
  assert.deepEqual(walkSlice(walk, 5, 15), [[5, 0], [10, 0], [10, 5]]);
  assert.deepEqual(walkSlice(walk, 0, 20).at(-1), [10, 10]);
  assert.deepEqual(walkSlice(walk, 15, 5), [[5, 0], [10, 0], [10, 5]], 'order does not matter');
  const v = makeView(100, 50, [0, 0, 100, 50], 0);
  assert.deepEqual(v.p([0, 0]), [0, 50]);
  assert.deepEqual(v.p([100, 50]), [100, 0]);
});
test('the legend names every colour the drawing uses', () => {
  assert.deepEqual(shadeLegendItems.map(([, text]) => text), ['New tree', 'Stretch short of shade', 'Walkway in shade', 'Walkway in sun', 'Existing shade', 'Shade added by the plan']);
});
test('the plan dialog is wired: mount point, styles and calls', () => {
  const html = readFileSync(new URL('./v2-map.html', import.meta.url), 'utf8');
  assert.ok(html.includes('id="budget-result-check"') && html.includes('./plan-sheet-drawing.css'));
  assert.ok(html.indexOf('budget-plan-options') < html.indexOf('budget-result-check') && html.indexOf('budget-result-check') < html.indexOf('budget-result-items'), 'under the plan cards, above the selected changes');
  const js = readFileSync(new URL('./v2-map.js', import.meta.url), 'utf8');
  assert.match(js, /planCheck\.show\(\{ road: selectedRoad, plan, site: planningSite, data: planningMap, budget: selectedBudget \}\)/);
  assert.match(js, /planningMap = data;/);
  assert.equal(typeof createPlanCheck, 'function');
  assert.ok(readFileSync(new URL('./plan-sheet.css', import.meta.url), 'utf8').includes('page-fit') && readFileSync(new URL('./plan-sheet.html', import.meta.url), 'utf8').includes('plan-sheet-drawing.css'));
});
test('the view draws the covered walkway and the bus stop shelter to scale, with their marks and legend entries', () => {
  assert.equal(plan.walkways.length, 1);
  assert.equal(plan.shelters.length, 1);
  const view = shadeViewSVG(plan, around, local, { hour: 12 });
  assert.equal((view.svg.match(/class="sv-roof"/g) || []).length, 1);
  assert.equal((view.svg.match(/class="sv-shelter-roof"/g) || []).length, 1);
  for (const mark of ['W1', 'B1']) assert.ok(new RegExp(`>${mark}</text>`).test(view.svg), mark);
  assert.ok(view.svg.includes('bus stop shelter at Hotel Prescott') && view.svg.includes('covered walkway, 24 m'));
  assert.deepEqual(shadeLegendFor(plan).map(([, text]) => text), ['New tree', 'Covered walkway', 'Bus stop shelter', ...shadeLegendItems.slice(1).map(([, text]) => text)]);
  const trees = { ...plan, walkways: [], shelters: [] };
  assert.deepEqual(shadeLegendFor(trees), shadeLegendItems);
  assert.ok(!shadeViewSVG(trees, around, local, { hour: 12 }).svg.includes('sv-roof'));
  // The roof counts as shade, so with the roof the walkway is shaded more than with the trees alone.
  assert.ok(view.after > shadeViewSVG(trees, around, local, { hour: 12 }).after);
});
test('the plan buttons show the name, the price and what the plan builds: no photos, pros and cons or photo credits', () => {
  const js = readFileSync(new URL('./v2-map.js', import.meta.url), 'utf8');
  const card = js.slice(js.indexOf('function renderPlanOptions()'), js.indexOf('function renderBudgetResult()'));
  assert.ok(card.includes('option.label') && card.includes('option.title') && card.includes('money(option.cost)') && card.includes('budget-plan-works') && card.includes('covered walkway') && card.includes('Bus stop shelter'), 'name, price and what it builds');
  for (const gone of ['img', 'photo', 'option.pros', 'option.cons', 'option.summary']) assert.ok(!card.includes(gone), `the plan buttons no longer use ${gone}`);
  const html = readFileSync(new URL('./v2-map.html', import.meta.url), 'utf8');
  assert.ok(!html.includes('budget-plan-photo-credits') && !html.includes('Photo credits'));
  assert.ok(!readFileSync(new URL('./v2-map.css', import.meta.url), 'utf8').includes('.budget-plan-photo'));
});
test('the shade panel carries no explanatory note about grown trees or the model', () => {
  const panel = readFileSync(new URL('./v2-plan-check.mjs', import.meta.url), 'utf8');
  assert.ok(!panel.includes('GROWN_NOTE') && !panel.includes('Grown shows') && !panel.includes('assumed full size'));
  assert.ok(panel.includes('Trees grown'), 'the switch itself stays');
});
test('the dialog has no link to a full sheet, and the sheet page opens saved proposal versions only', () => {
  const panel = readFileSync(new URL('./v2-plan-check.mjs', import.meta.url), 'utf8');
  assert.ok(!panel.includes('Open full sheet') && !panel.includes('plan-sheet.html') && !panel.includes('sheetLinkFor'));
  const page = readFileSync(new URL('./plan-sheet.js', import.meta.url), 'utf8');
  assert.ok(!page.includes("params.get('road')") && !page.includes('planLayout') && page.includes("params.get('proposal')"));
});
