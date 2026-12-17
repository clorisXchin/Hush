import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { budgetMin, budgetMax, defaultBudget, fixedPlanOptions, fixedPlanForBudget, planForBudget } from './v2-street-plan.mjs';
import { UNIT } from './v2-plan-build.mjs';
import { buildSavedPlan } from './v2-workspace.mjs';

// Each plan mixes trees, a covered walkway and (from Plan B) a bus stop shelter, priced from the unit rates in v2-plan-build.mjs.
assert.deepEqual(fixedPlanOptions.map(plan => [plan.id, plan.cost]), [
  ['a', 16000], ['b', 52000], ['c', 84000],
]);
assert.deepEqual(fixedPlanOptions.map(plan => plan.items.map(item => item.id)), [['trees', 'walkway'], ['trees', 'walkway', 'shelter'], ['trees', 'walkway', 'shelter']]);
assert.deepEqual(fixedPlanOptions.map(plan => plan.items.find(item => item.id === 'walkway').length_m), [6, 12, 24]);
assert.equal(UNIT.tree_rm, 500);
assert.deepEqual([UNIT.shelter_rm, UNIT.walkway_rm_per_m], [20000, 2500]);
assert.equal(budgetMin, 10000);
assert.equal(budgetMax, 100000);
assert.ok(fixedPlanForBudget('a', budgetMin) === null && fixedPlanForBudget('a', 16000), 'the first plan needs RM16,000');
assert.equal(planForBudget(defaultBudget)?.id, 'b', 'the default budget affords Plan B');
assert.equal(fixedPlanForBudget('c', 70000), null);
assert.equal(fixedPlanForBudget('b', 60000)?.remaining, 8000);
assert.equal(fixedPlanForBudget('missing', 100000), null);
for (const html of ['v2-map.html']) {
  const text = readFileSync(new URL(`./${html}`, import.meta.url), 'utf8');
  assert.ok(text.includes(`min="${budgetMin}" max="${budgetMax}"`) && text.includes('RM10,000') && text.includes('RM100,000'), 'the budget form matches the budget range');
}
assert.ok(fixedPlanOptions.every(plan => plan.cost === plan.items.reduce((sum, item) => sum + item.cost, 0)));

const road = {
  id: 'way/example', name: 'Jalan Elmina Ilham 3',
  coordinates: [[101.5178, 3.1857], [101.5182, 3.1855], [101.5188, 3.1853]],
};
const trees = buildSavedPlan(road, 20000, fixedPlanForBudget('a', 20000));
const four = buildSavedPlan(road, 60000, fixedPlanForBudget('b', 60000));
const eight = buildSavedPlan(road, 90000, fixedPlanForBudget('c', 90000));
assert.equal(trees.planId, 'a');
assert.equal(trees.items.find(item => item.id === 'trees').quantity, 2);
assert.equal(four.items.find(item => item.id === 'trees').quantity, 4);
assert.equal(eight.items.find(item => item.id === 'trees').quantity, 8);
assert.deepEqual(eight.items.map(item => [item.id, item.cost]), [['trees', 4000], ['walkway', 60000], ['shelter', 20000]]);
assert.ok(![trees, four, eight].some(saved => saved.items.some(item => ['crossing', 'sail'].includes(item.id))));
console.log('Fixed plan costs, budget eligibility, and saved quantities passed');
