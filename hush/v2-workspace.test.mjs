import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildSavedPlan, pointAlongRoad } from './v2-workspace.mjs';
import { planForBudget } from './v2-street-plan.mjs';

const road = { id: 'way/example', name: 'Jalan Tun Sambanthan',
  coordinates: [[101.6840, 3.1296], [101.6845, 3.1300], [101.6850, 3.1304]] };
const first = pointAlongRoad(road, .25);
const last = pointAlongRoad(road, .75);
assert.ok(first[0] < last[0]);
assert.ok(first[0] >= road.coordinates[0][0] && last[0] <= road.coordinates.at(-1)[0]);

const saved = buildSavedPlan(road, 15000, planForBudget(15000));
assert.equal(saved.cost, 4000);
assert.deepEqual(saved.items.map(item => item.id), ['trees']);
assert.equal(saved.items.filter(item => item.coordinates).length, 1);
const trees = saved.items.find(item => item.id === 'trees');
trees.coordinates = [101.6843, 3.1298];
trees.locationReviewed = true;
trees.status = 'Planned';
// A smaller budget gives a smaller plan; the trees item stays the same item and keeps its reviewed position.
const updated = buildSavedPlan(road, 2000, planForBudget(2000), saved);
assert.equal(updated.id, saved.id);
assert.equal(updated.items.find(item => item.id === 'trees').quantity, 4);
assert.deepEqual(updated.items.find(item => item.id === 'trees').coordinates, trees.coordinates);
const restored = buildSavedPlan(road, 15000, planForBudget(15000), saved);
assert.deepEqual(restored.items.find(item => item.id === 'trees').coordinates, trees.coordinates);
assert.equal(restored.items.find(item => item.id === 'trees').status, 'Planned');

// The seeded plan uses the mapped Jalan Thambipillay way beside the Vivekananda schools.
const mappedRoads = JSON.parse(readFileSync(new URL('./brickfields-priority-roads.json', import.meta.url))).roads;
const seededRoad = mappedRoads.find(item => item.id === 'way/177262722');
assert.ok(seededRoad, 'Seeded plan street must be in the priority streets');
const seededPlan = buildSavedPlan(seededRoad, 15000, planForBudget(15000));
assert.equal(seededPlan.roadName, 'Jalan Thambipillay');
assert.equal(seededPlan.cost, 4000);
assert.equal(seededPlan.budget - seededPlan.cost, 11000);
assert.equal(seededPlan.items.filter(item => item.coordinates).length, 1);
assert.ok(seededPlan.items.every(item => item.status === 'Proposed' && !item.locationReviewed));
console.log('Saved plan positions, package changes, and reviewed locations passed');
