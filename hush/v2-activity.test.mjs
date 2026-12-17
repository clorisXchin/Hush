import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { activityNames, nextActivity } from './v2-activity.mjs';
import { destinationSignal, priorityAt, priorityFactors } from './v2-street-priority.mjs';
import { walkingDestinations } from './v2-destinations.mjs';
import { legacyReports, mapConcerns } from './v2-report-references.mjs';

const road = { name: 'Jalan Tun Sambanthan', kind: 'secondary',
  coordinates: [[101.6840, 3.1296], [101.6850, 3.1304]] };

test('reports and supporters increase walkers without changing destination proximity', () => {
  const baseline = priorityFactors(road, 13);
  const reported = priorityFactors(road, 13, { reportCount: 1 });
  const supported = priorityFactors(road, 13, { reportCount: 1, supportCount: 1 });
  assert.equal(reported.walkerCount - baseline.walkerCount, 8);
  assert.equal(supported.walkerCount - reported.walkerCount, 4);
  assert.equal(supported.destinations, baseline.destinations);
  assert.ok(priorityAt(road, 13, { reportCount: 1, supportCount: 1, concernKind: 'hot' })
    > priorityAt(road, 13, { reportCount: 1, concernKind: 'hot' }));
  assert.ok(destinationSignal(road).proximity > 0);
  const edgeRoad = { name: 'Edge street', kind: 'residential',
    coordinates: [[101.6779, 3.1221], [101.6780, 3.1222]] };
  assert.notEqual(destinationSignal(edgeRoad).proximity, destinationSignal(road).proximity);
});

test('report coordinates match the nearby walking hotspot automatically', () => {
  assert.equal(walkingDestinations.length, 10);
  assert.ok(walkingDestinations.every(place => place.source.startsWith('https://www.openstreetmap.org/')));
  const marketPoint = walkingDestinations.find(place => place.id === 'pasar-malam-berhala').coordinates;
  const indiaPoint = walkingDestinations.find(place => place.id === 'little-india').coordinates;
  const market = destinationSignal(road, [marketPoint]);
  const india = destinationSignal(road, [indiaPoint]);
  assert.equal(market.nearestName, 'Pasar Malam Jalan Berhala');
  assert.equal(india.nearestName, 'Little India, Jalan Tun Sambanthan');
  assert.equal(market.nearestDistance, 0);
  assert.notEqual(priorityFactors(road, 13, { reportLocations: [marketPoint] }).destinations,
    priorityFactors(road, 13).destinations);
});

test('heat and darkness use opposite time conditions', () => {
  assert.equal(priorityFactors(road, 13, { concernKind: 'hot' }).condition, 1);
  assert.equal(priorityFactors(road, 13, { concernKind: 'dark' }).condition, 0);
  assert.equal(priorityFactors(road, 19, { concernKind: 'hot' }).condition, 0);
  assert.equal(priorityFactors(road, 19, { concernKind: 'dark' }).condition, 1);
});

test('activity selects a mapped concern and fictional first name', () => {
  const concerns = [{ kind: 'hot', roadName: road.name }];
  assert.deepEqual(nextActivity(concerns, () => 0), { name: activityNames[0], concern: concerns[0] });
  assert.equal(nextActivity([], () => 0), null);
});

test('reports panel receives the same session support count', () => {
  const count = new Map([[road.name, 3]]);
  const report = legacyReports({}, [], count).find(item => item.road_name === road.name);
  assert.equal(report.me_too_count, 3);
  assert.equal(report.illustrativeSupport, true);
});

test('reported Brickfields streets lead the 1 PM priority ranking, with the school link first', () => {
  const roads = JSON.parse(readFileSync(new URL('./brickfields-priority-roads.json', import.meta.url))).roads;
  const named = new Map();
  for (const item of roads) {
    if (item.name !== 'Unnamed mapped way' && !named.has(item.name)) named.set(item.name, item);
  }
  const concernByRoad = new Map(mapConcerns.map(item => [item.roadName, item]));
  const ranked = [...named.values()].map(item => {
    const concern = concernByRoad.get(item.name);
    return { name: item.name, score: priorityAt(item, 13, {
      reportCount: concern ? 1 : 0,
      supportCount: concern?.startingSupportCount || 0,
      concernKind: concern?.kind || null,
    }) };
  }).sort((a, b) => b.score - a.score);
  const top = ranked.slice(0, 3);
  assert.ok(top.every(item => concernByRoad.has(item.name)), `Top streets: ${top.map(item => item.name).join(', ')}`);
  assert.equal(ranked[0].name, 'Jalan Thambipillay');
  assert.ok(ranked.every(item => item.score >= 0 && item.score <= 1));
});
