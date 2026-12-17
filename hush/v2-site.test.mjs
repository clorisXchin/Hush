// Before/After items, problems, explanations and the proposal card's request, on real Brickfields data.
// Run: cd hush && node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { siteFromMap, localSite, shadeTable, explainProblems, benefitsOf, viewItems, detectProblems, SUMMARY_HOURS } from './v2-site.mjs';
import { sceneFromPlan } from './v2-intervention.mjs';
import { HOURS } from './v2-shade.mjs';
import { draftRequest, walkersDay, proposalCorridor, changeLabel, changeValue } from './v2-proposal-card.mjs';
import { buildPlan, validateCreate } from '../backend/ai/intervention.mjs';

const map = JSON.parse(readFileSync(new URL('./brickfields-map.json', import.meta.url)));
const roads = JSON.parse(readFileSync(new URL('./brickfields-priority-roads.json', import.meta.url))).roads;
const SITE = siteFromMap(map);
const berhala = roads.find(road => road.id === 'way/466003300');
const broken = { id: 'archive-map-berhala-path', kind: 'broken', note: 'Cracked slabs.', coordinates: [101.6860447528811, 3.128328392878093], support_count: 7 };
const plan = buildPlan(validateCreate({ street: berhala.name, road_id: berhala.id, corridor: proposalCorridor(berhala), option_id: 'c', budget_rm: 20000, walkers_day_estimate: 700 }),
  'prop-00000000-0000-0000-0000-000000000000', { site: SITE, reports: [broken] });

test('Before shows no proposed item; existing trees are in both views', () => {
  const scene = sceneFromPlan(plan);
  const existingTrees = map.trees.map((point, index) => ({ id: `mapped-${index}`, kind: 'tree', existing: true, coordinates: point }));
  const sets = { existingTrees, trees: scene.trees, sails: scene.sails };
  const before = viewItems('existing', sets), after = viewItems('proposed', sets);
  assert.equal(before.length, existingTrees.length);
  assert.ok(before.every(item => item.existing));
  assert.equal(after.length, existingTrees.length + scene.trees.length + scene.sails.length);
  assert.equal(viewItems('proposed', sets, { trees: false, sails: true }).filter(item => !item.existing).length, scene.sails.length);
});

test('a broken-path report becomes a problem with a repair band drawn in both views', () => {
  const problem = plan.problems.find(item => item.type === 'broken_path');
  assert.ok(problem);
  const [repair] = sceneFromPlan(plan).repairs;
  assert.deepEqual(repair.addresses, [problem.id]);
  assert.ok(repair.band.length >= 4);
  assert.ok(detectProblems(plan, localSite(SITE, plan.corridor), [], shadeTable(plan, SITE)).every(item => item.type !== 'broken_path'), 'no report, no repair');
});

test('the explanation gives the same shade figure whatever hours the shade table holds', () => {
  const site = localSite(SITE, plan.corridor);
  const summary = explainProblems(plan, site, shadeTable(plan, site, SUMMARY_HOURS));
  const allDay = explainProblems(plan, site, shadeTable(plan, site, HOURS));
  assert.deepEqual(summary.map(item => [item.shade_before, item.shade_after]), allDay.map(item => [item.shade_before, item.shade_after]));
  const heat = summary.find(item => item.type === 'heat');
  assert.match(heat.rows.outcome, /not a temperature/);
});

test('benefits say what they are based on and never claim a temperature', () => {
  const lines = benefitsOf(plan, localSite(SITE, plan.corridor), 12);
  assert.ok(lines.every(line => line.basis));
  assert.ok(lines.some(line => line.label === 'People who walk here' && /not a count/.test(line.basis)));
  assert.equal(lines.some(line => /°C|degree|cooler/i.test(`${line.value} ${line.basis}`)), false);
});

test('the draft becomes one request: recommended option, budget, walkers and draft text', () => {
  const draft = { why: 'Hot.', recommendation: 'Plan B.', steps: ['A'], kpis: ['K'], recommended_option: 'b', warnings: ['Check the figure.'],
    options: [{ id: 'a', label: 'Plan A', title: 'Trees', cost_rm: 1000, fits_budget: true, assessment: 'Cheap.' }] };
  const request = draftRequest(berhala, draft, 9000, 640);
  assert.deepEqual([request.option_id, request.budget_rm, request.walkers_day_estimate, request.draft.recommended_option], ['b', 9000, 640, 'b']);
  assert.equal('cost_rm' in request.draft.options[0], false, 'prices come from the server');
  assert.equal(draftRequest(berhala, { ...draft, recommended_option: 'z' }, 9000, 0).option_id, 'a');
  assert.ok(request.corridor.length >= 2 && request.corridor.length <= 300);
  assert.equal(walkersDay(hour => hour * 10), (8 + 9 + 10 + 11 + 12 + 13 + 14 + 15 + 16 + 17) * 10);
});

test('change rows read plainly', () => {
  assert.equal(changeLabel({ field: 'tree:t3', change: 'moved', label: 'Tree t3' }), 'Moved: Tree t3');
  assert.equal(changeLabel({ field: 'issue:x', change: undefined, label: 'New possible issue' }), 'New possible issue');
  assert.equal(changeValue('cost_rm', 13000), 'RM13,000');
  assert.equal(changeValue('steps', []), '—');
});
