import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildPlan, validateCreate } from '../backend/ai/intervention.mjs';
import { siteFromMap, localSite } from './v2-site.mjs';
import { proposalCorridor } from './v2-proposal-card.mjs';
import { HOURS } from './v2-shade.mjs';
import { CROWN } from './v2-intervention.mjs';
import { grownPlan, canGrow, shadeCases, shadeBars, shadeRange, GROWN_NOTE } from './v2-shade-compare.mjs';
const map = JSON.parse(readFileSync(new URL('./brickfields-map.json', import.meta.url)));
const site = siteFromMap(map);
const road = map.roads.find(item => item.id === 'way/656394645');
const corridor = proposalCorridor(road);
const local = localSite(site, corridor);
const planFor = option => buildPlan(validateCreate({ street: road.name, road_id: road.id, corridor, option_id: option, budget_rm: 15000 }), 'prop-00000000-0000-0000-0000-000000000000', { site });
test('grown trees keep every position and change only the size', () => {
  const plan = planFor('c');
  const grown = grownPlan(plan);
  assert.ok(canGrow(plan));
  assert.ok(plan.trees.every(tree => tree.maturity === 'young'), 'the saved plan is not changed');
  assert.deepEqual(grown.trees.map(({ id, along, offset_m, species }) => [id, along, offset_m, species]), plan.trees.map(({ id, along, offset_m, species }) => [id, along, offset_m, species]));
  assert.ok(grown.trees.every(tree => tree.maturity === 'mature'));
  assert.ok(!canGrow(grown), 'full-size trees have nothing left to grow');
  assert.ok(!canGrow({ ...plan, trees: [] }));
});
test('grown trees shade more than young ones from 9:00 to 16:00, and by a lot around noon', () => {
  const cases = shadeCases(planFor('c'), local);
  assert.equal(cases.today.length, HOURS.length);
  for (const [index, row] of cases.today.entries()) {
    const grown = cases.grown[index];
    assert.equal(grown.hour, row.hour);
    if (row.proposed === null) { assert.equal(grown.proposed, null); continue; }
    // At 8:00 the low sun throws a taller tree's shadow past the walkway, so grown can be lower there: the model's own result.
    if (row.hour >= 9 && row.hour <= 16) assert.ok(grown.proposed >= row.proposed, `${row.hour}:00 grown ${grown.proposed} >= young ${row.proposed}`);
    assert.ok(row.proposed >= row.existing, `${row.hour}:00 after ${row.proposed} >= before ${row.existing}`);
  }
  const noon = hour => [cases.today, cases.grown].map(list => list.find(row => row.hour === hour).proposed);
  assert.ok(noon(12)[1] - noon(12)[0] > 10, `grown adds ${noon(12)[1] - noon(12)[0]} points at noon`);
  assert.ok(noon(8)[1] < noon(8)[0], 'at 8:00 grown trees shade less, and the note says why');
});
test('the bars name the three cases and mark the one on the map; a plan with no growth shows two', () => {
  const cases = shadeCases(planFor('c'), local);
  const bars = shadeBars(cases, 12, 'grown');
  assert.deepEqual(bars.map(bar => bar.label), ['Before', 'After, young trees', 'After, grown trees']);
  assert.deepEqual(bars.map(bar => bar.active), [false, false, true]);
  assert.deepEqual(shadeBars(cases, 12, 'today').map(bar => bar.active), [false, true, false]);
  assert.equal(bars[0].value, cases.today.find(row => row.hour === 12).existing);
  const none = shadeCases({ ...planFor('c'), trees: [] }, local);
  assert.deepEqual(shadeBars(none, 12).map(bar => bar.label), ['Before', 'After']);
  assert.deepEqual(shadeBars(cases, 3), [], 'an hour outside the day gives no bars');
});
test('the range names the weakest and strongest hour of the plan', () => {
  const cases = shadeCases(planFor('c'), local);
  const young = shadeRange(cases, 'today'), grown = shadeRange(cases, 'grown');
  assert.ok(young.most.gain >= young.least.gain);
  assert.ok(grown.most.gain > young.most.gain, 'grown trees add more on the best hour');
  assert.ok(HOURS.includes(grown.most.hour) && HOURS.includes(young.least.hour));
  assert.equal(shadeRange({ today: [{ hour: 19, existing: null, proposed: null }] }), null);
});
test('the note states the assumed size and says it is not a forecast', () => {
  assert.match(GROWN_NOTE, new RegExp(`${CROWN.mature.height_m} m tall`));
  assert.match(GROWN_NOTE, new RegExp(`${CROWN.mature.radius_m * 2} m wide`));
  assert.match(GROWN_NOTE, /not a forecast/);
  assert.match(GROWN_NOTE, /early in the morning/);
  assert.ok(!/\byears?\b/.test(GROWN_NOTE), 'no number of years is claimed');
});
