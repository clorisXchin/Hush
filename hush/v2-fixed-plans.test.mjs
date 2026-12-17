import assert from 'node:assert/strict';
import { budgetMin, budgetMax, fixedPlanOptions, fixedPlanForBudget } from './v2-street-plan.mjs';
import { buildSavedPlan } from './v2-workspace.mjs';

assert.deepEqual(fixedPlanOptions.map(plan => [plan.id, plan.cost]), [
  ['a', 1000], ['b', 2000], ['c', 4000],
]);
assert.equal(budgetMin, 1000);
assert.equal(budgetMax, 25000);
assert.equal(fixedPlanForBudget('c', 3000), null);
assert.equal(fixedPlanForBudget('b', 4000)?.remaining, 2000);
assert.equal(fixedPlanForBudget('missing', 25000), null);
assert.ok(fixedPlanOptions.every(plan => plan.cost === plan.items.reduce((sum, item) => sum + item.cost, 0)));

const road = {
  id: 'way/example', name: 'Jalan Elmina Ilham 3',
  coordinates: [[101.5178, 3.1857], [101.5182, 3.1855], [101.5188, 3.1853]],
};
const trees = buildSavedPlan(road, 1000, fixedPlanForBudget('a', 1000));
const four = buildSavedPlan(road, 2000, fixedPlanForBudget('b', 2000));
const eight = buildSavedPlan(road, 4000, fixedPlanForBudget('c', 4000));
assert.equal(trees.planId, 'a');
assert.equal(trees.items.find(item => item.id === 'trees').quantity, 2);
assert.equal(four.items.find(item => item.id === 'trees').quantity, 4);
assert.equal(eight.items.find(item => item.id === 'trees').quantity, 8);
assert.ok(![trees, four, eight].some(saved => saved.items.some(item => ['crossing', 'sail'].includes(item.id))));
console.log('Fixed plan costs, budget eligibility, and saved quantities passed');
