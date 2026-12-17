// The figures in the proposal banner, and the text helpers behind the card layout, on real Brickfields data.
// Run: cd hush && node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { glanceFigures, splitLead, plainUnit } from './v2-proposal-card.mjs';
import { siteFromMap, benefitsOf } from './v2-site.mjs';
import { proposalCorridor } from './v2-proposal-card.mjs';
import { buildPlan, validateCreate } from '../backend/ai/intervention.mjs';

const map = JSON.parse(readFileSync(new URL('./brickfields-map.json', import.meta.url)));
const roads = JSON.parse(readFileSync(new URL('./brickfields-priority-roads.json', import.meta.url))).roads;
const SITE = siteFromMap(map);
const berhala = roads.find(road => road.id === 'way/466003300');
const broken = { id: 'archive-map-berhala-path', kind: 'broken', note: 'Cracked slabs.', coordinates: [101.6860447528811, 3.128328392878093], support_count: 7 };
const plan = buildPlan(validateCreate({ street: berhala.name, road_id: berhala.id, corridor: proposalCorridor(berhala), option_id: 'c', budget_rm: 150000, walkers_day_estimate: 700 }),
  'prop-00000000-0000-0000-0000-000000000000', { site: SITE, reports: [broken] });

test('the banner figures come from the saved plan and match the rest of the page', () => {
  const figures = glanceFigures(plan, SITE);
  const named = label => figures.find(figure => figure.label.startsWith(label));
  const cost = figures[0];
  assert.equal(cost.value, `RM${plan.cost_rm.toLocaleString('en-MY')}`);
  assert.match(cost.label, new RegExp(`of RM${plan.budget_rm.toLocaleString('en-MY')} budget`));
  assert.equal(cost.meter, Math.min(100, Math.round(plan.cost_rm / plan.budget_rm * 100)));
  assert.equal(cost.over, false);
  assert.equal(named('New tree').value, String(plan.trees.length));
  assert.equal(named('Footpath repaired').value, `${Math.round(plan.repairs.reduce((sum, item) => sum + Math.abs(item.to_m - item.from_m), 0))} m`);
  // Plans can include a covered walkway, the largest cost, so it has its own figure.
  assert.ok(plan.walkways.length, 'this plan has a covered walkway');
  assert.equal(named('Covered walkway').value, `${Math.round(plan.walkways.reduce((sum, item) => sum + Math.abs(item.to_m - item.from_m), 0))} m`);
  // The shade pair is the same one the "What changes after" list gives for 9:00.
  const listed = benefitsOf(plan, SITE, 9).find(line => line.label === 'Walkway in shade at 09:00');
  assert.equal(named('Walkway in shade at 9:00').value, listed.value);
  assert.match(named('Walkway in shade at 9:00').value, /^\d+(\.\d+)?% → \d+(\.\d+)?%$/);
});

test('bus stop shelters get a figure, with the right singular and plural', () => {
  assert.deepEqual(glanceFigures({ cost_rm: 0, shelters: [{}] }, null), [{ value: '1', label: 'Bus stop shelter' }]);
  assert.deepEqual(glanceFigures({ cost_rm: 0, shelters: [{}, {}] }, null), [{ value: '2', label: 'Bus stop shelters' }]);
  assert.deepEqual(glanceFigures({ cost_rm: 0, walkways: [{ from_m: 10, to_m: 34 }] }, null), [{ value: '24 m', label: 'Covered walkway' }]);
});
test('a plan over budget is flagged, and a plan with no trees or repairs shows only what exists', () => {
  const over = glanceFigures({ ...plan, cost_rm: plan.budget_rm + 1000 }, null);
  assert.equal(over[0].over, true);
  assert.equal(over[0].meter, 100);
  const bare = glanceFigures({ cost_rm: 0, budget_rm: 5000, trees: [], repairs: [] }, null);
  assert.deepEqual(bare, []);
  const noSite = glanceFigures(plan, null);
  assert.ok(!noSite.some(figure => /shade/.test(figure.label)), 'no shade figure without the street data');
  assert.equal(glanceFigures({ ...plan, trees: [plan.trees[0]] }, null).find(figure => /tree/i.test(figure.label)).label, 'New tree');
});

test('the lead sentence is split off safely', () => {
  assert.deepEqual(splitLead('Plant eight trees along the street. Total cost RM 4,000, subject to a site check.'),
    { lead: 'Plant eight trees along the street.', rest: 'Total cost RM 4,000, subject to a site check.' });
  assert.deepEqual(splitLead('Short text'), { lead: 'Short text', rest: '' });
  assert.deepEqual(splitLead(''), { lead: '', rest: '' });
  assert.deepEqual(splitLead(null), { lead: '', rest: '' });
  // An abbreviation or a number early on is not a sentence end when nothing follows it.
  assert.deepEqual(splitLead('Jalan Berhala, 193 m long.'), { lead: 'Jalan Berhala, 193 m long.', rest: '' });
  // The text is kept whole: lead and rest together are the original words.
  const text = 'First sentence is long enough to count. Second sentence follows.  Third.';
  const { lead, rest } = splitLead(text);
  assert.equal(`${lead} ${rest}`, text.replace(/\s+/g, ' '));
});

test('a pending unit or owner reads as plain text', () => {
  assert.equal(plainUnit('pending: to be confirmed by council'), 'to be confirmed by council');
  assert.equal(plainUnit('Landscape unit'), 'Landscape unit');
  assert.equal(plainUnit(null), 'to be confirmed by council');
  assert.equal(plainUnit(''), 'to be confirmed by council');
});
