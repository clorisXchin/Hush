import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { siteFromMap, localSite } from './v2-site.mjs';
import { planLayout } from './v2-plan-layout.mjs';
import { CROWN, crownAt, sceneFromPlan } from './v2-intervention.mjs';
import { shadeAnalysis } from './v2-shade.mjs';
import { TIME, GROWTH, SCALE, SHADOW_FLOOR, LOW_SUN, treeScale, formatClock, clockHands, growthText, withGrowth, sunLight, previewShade, focusTrees } from './v2-preview-3d.mjs';
const map = JSON.parse(readFileSync(new URL('./brickfields-map.json', import.meta.url)));
const site = siteFromMap(map);
const TUN = map.roads.find(road => road.id === 'way/656394645');
const { plan } = planLayout(TUN, 'c', site);
const local = localSite(site, plan.corridor);
test('a tree grows in a straight line from the planted size to the full size', () => {
  assert.deepEqual(crownAt(0), CROWN.young);
  assert.deepEqual(crownAt(1), CROWN.mature);
  const half = crownAt(.5);
  const near = (a, b) => Math.abs(a - b) < 1e-9;
  assert.ok(near(half.height_m, (CROWN.young.height_m + CROWN.mature.height_m) / 2));
  assert.ok(near(half.radius_m, (CROWN.young.radius_m + CROWN.mature.radius_m) / 2));
  assert.deepEqual(crownAt(-3), CROWN.young, 'below 0 is clamped');
  assert.deepEqual(crownAt(9), CROWN.mature, 'above 1 is clamped');
  assert.deepEqual(crownAt(undefined), CROWN.young);
});
test('the scene takes the crown from a tree\'s growth when it has one, and from young or mature when it does not', () => {
  const saved = sceneFromPlan(plan).trees[0];
  assert.equal(saved.radius_m, CROWN.young.radius_m);
  const half = sceneFromPlan(withGrowth(plan, .5)).trees[0];
  assert.equal(half.radius_m, crownAt(.5).radius_m);
  assert.equal(half.height_m, crownAt(.5).height_m);
  assert.deepEqual([sceneFromPlan(withGrowth(plan, 0)).trees[0].radius_m, sceneFromPlan(withGrowth(plan, 1)).trees[0].radius_m], [CROWN.young.radius_m, CROWN.mature.radius_m]);
  const mature = sceneFromPlan({ ...plan, trees: plan.trees.map(tree => ({ ...tree, maturity: 'mature' })) }).trees[0];
  assert.equal(mature.radius_m, CROWN.mature.radius_m, 'a saved mature tree is still mature');
  assert.ok(plan.trees.every(tree => tree.growth === undefined), 'withGrowth does not change the saved plan');
});
test('trees get bigger as the growth slider moves: the 3D scale rises from planted to grown', () => {
  assert.equal(treeScale(0), SCALE.planted);
  assert.equal(treeScale(1), SCALE.grown);
  let last = 0;
  for (let g = 0; g <= 100; g += 5) { const scale = treeScale(g / 100); assert.ok(scale > last, `scale rises at ${g}%`); last = scale; }
  assert.ok(treeScale(1) / treeScale(0) > 2.5, 'a grown tree is well over twice the size of a planted one');
});
test('the shade the trees make grows with them, and matches the shade code at both ends', () => {
  const at = (growth, hour = 12) => previewShade(plan, local, { hour, growth });
  const input = (tryPlan, hour) => ({ plan: tryPlan, buildings: local.buildings, mappedTrees: local.mappedTrees, hour, scenario: 'proposed' });
  const mature = { ...plan, trees: plan.trees.map(tree => ({ ...tree, maturity: 'mature' })) };
  assert.equal(at(0).after, shadeAnalysis(input(plan, 12)).percent, 'planted equals the saved young trees');
  assert.equal(at(1).after, shadeAnalysis(input(mature, 12)).percent, 'fully grown equals the mature trees');
  let last = -1;
  for (const growth of [0, .25, .5, .75, 1]) { const { after } = at(growth, 12); assert.ok(after >= last, `${growth}: ${after} >= ${last}`); last = after; }
  assert.ok(at(1).after - at(0).after > 10, 'growing adds a lot of shade at noon');
  assert.equal(at(0).before, at(1).before, 'the shade before the trees does not depend on their size');
  assert.ok(at(1).shapes.some(shape => shape.type === 'proposed-tree') && at(1).samples.length > 50);
});
test('the time slider moves the shade, and shadows are drawn from sunrise to sunset, not only when the sun is high', () => {
  const noon = previewShade(plan, local, { hour: 12, growth: 1 }), morning = previewShade(plan, local, { hour: 9, growth: 1 });
  assert.notEqual(noon.after, morning.after);
  const quarter = previewShade(plan, local, { hour: 10.25, growth: 1 });
  assert.ok(quarter.after !== null && quarter.reason === null, 'quarter hours work');
  // 7:45 AM: the sun is 6 degrees up. Shadows are drawn (the old limit of 8 degrees drew none), but no shade figure yet.
  const early = previewShade(plan, local, { hour: 7.75, growth: 1 });
  assert.ok(early.altitude > 0 && early.altitude < 8);
  assert.ok(early.shapes.length > 0, 'shadows at 7:45 AM');
  assert.ok(early.shapes.some(shape => shape.type === 'building'), 'building shadows');
  assert.equal(early.after, null);
  assert.match(early.reason, /very low/);
  // 7:30: the sun is only 2 degrees up, so shadows are drawn but never projected from lower than the floor.
  const dawn = previewShade(plan, local, { hour: 7.5, growth: 1 });
  assert.ok(sunLight(7.5, plan.corridor[0][1], plan.corridor[0][0]).altitude < SHADOW_FLOOR, 'the real sun is lower than the floor');
  assert.equal(dawn.altitude, SHADOW_FLOOR, 'so the shadows are projected from the floor');
  assert.ok(dawn.shapes.length > 0);
  // Without the floor the shadows from a 2 degree sun would be about twice as long again as from 5 degrees.
  const reach = shapes => Math.max(...shapes.map(shape => Math.max(...shape.ring.map(([lng]) => Math.abs(lng - plan.corridor[0][0])))));
  const raw = shadeAnalysis({ plan, buildings: local.buildings, mappedTrees: local.mappedTrees, hour: 7.5, scenario: 'existing', minAltitude: 0, floorAltitude: 0 });
  assert.ok(raw.shapes.length > 0 && reach(dawn.shapes) < reach(raw.shapes) * .6, `the floor shortens the shadows: ${reach(dawn.shapes)} against ${reach(raw.shapes)}`);
  // 8:00 AM: the sun is 10 degrees up and the figure starts.
  assert.ok(previewShade(plan, local, { hour: 8, growth: 1 }).after !== null);
  // At night there is nothing to draw.
  for (const hour of [0, 3, 6, 7, 19.75, 23.75]) {
    const night = previewShade(plan, local, { hour, growth: 1 });
    assert.equal(night.shapes.length, 0, `no shadows at ${hour}`);
    assert.equal(night.after, null);
    assert.match(night.reason, /sun is down/);
  }
  // The same rules at the other end of the day.
  assert.ok(previewShade(plan, local, { hour: 18.5, growth: 1 }).after !== null);
  assert.ok(previewShade(plan, local, { hour: 19, growth: 1 }).shapes.length > 0, 'shadows at 7:00 PM, the sun is 5 degrees up');
});
test('the sun moves across the sky: east in the morning, overhead at noon, west in the afternoon', () => {
  const [lng, lat] = plan.corridor[0];
  const morning = sunLight(9, lat, lng), noon = sunLight(12, lat, lng), afternoon = sunLight(16, lat, lng), dawn = sunLight(TIME.min, lat, lng);
  assert.ok(morning.x > 0 && afternoon.x < 0, 'x is east');
  assert.ok(noon.z > morning.z && noon.z > afternoon.z, 'highest at noon');
  assert.ok(noon.strength > dawn.strength && dawn.strength < .5, 'weak light near dawn');
  for (const light of [morning, noon, afternoon]) assert.ok(Math.abs(Math.hypot(light.x, light.y, light.z) - 1) < 1e-9, 'a direction');
});
test('the sliders read like the map\'s own: 12:00 PM, quarter hours, hands on the clock, and a word for the growth', () => {
  assert.equal(formatClock(12), '12:00 PM');
  assert.equal(formatClock(9.25), '9:15 AM');
  assert.equal(formatClock(15.5), '3:30 PM');
  assert.deepEqual(clockHands(3), { minute: 0, hour: 90 });
  assert.deepEqual(clockHands(6.5), { minute: 180, hour: 195 });
  assert.deepEqual([TIME.min, TIME.max, TIME.step, TIME.start], [0, 23.75, .25, 12], 'the whole day, like the map');
  assert.equal(LOW_SUN, 8);
  assert.deepEqual([GROWTH.min, GROWTH.max, GROWTH.start], [0, 100, 0]);
  assert.equal(growthText(0).word, 'As planted');
  assert.equal(growthText(1).word, 'Fully grown');
  assert.equal(growthText(.4).word, '40% grown');
  assert.deepEqual([0, .03, .4, .5, 1].map(growth => growthText(growth).age), ['Planting day', 'About 1 year after planting', 'About 6 years after planting', 'About 8 years after planting', 'About 15 years after planting']);
  assert.equal(growthText(0).detail, 'About 3.5 m tall, crown 2.4 m wide');
  assert.equal(growthText(1).detail, 'About 9.0 m tall, crown 8.0 m wide');
});
test('the camera frames the busiest group of trees, not the whole street', () => {
  const tree = (id, metres) => ({ id, along: metres / 400 });
  const trees = [tree('a', 10), tree('b', 30), tree('c', 200), tree('d', 215), tree('e', 230), tree('f', 380)];
  assert.deepEqual(focusTrees(trees, 400).map(item => item.id), ['c', 'd', 'e']);
  assert.deepEqual(focusTrees([tree('a', 10), tree('b', 300)], 400).map(item => item.id), ['a'], 'ties go to the first group');
  assert.deepEqual(focusTrees([], 400), []);
  const { total } = { total: 368 };
  const group = focusTrees(plan.trees, total);
  assert.ok(group.length >= 2 && group.length < plan.trees.length || plan.trees.length <= 2);
});
test('the 3D page is wired: two sliders, the real tree positions, the street from the dialog, and no straight-line placement', () => {
  const html = readFileSync(new URL('./map-3d.html', import.meta.url), 'utf8');
  for (const id of ['preview-growth', 'preview-time', 'preview-shade', 'preview-bars', 'preview-clock-hour']) assert.ok(html.includes(`id="${id}"`), id);
  assert.equal((html.match(/id="preview"[\s\S]*?<\/aside>/)[0].match(/type="range"/g) || []).length, 2, 'exactly two sliders');
  const js = readFileSync(new URL('./map-3d.js', import.meta.url), 'utf8');
  assert.ok(js.includes('planLayout(previewRoad, planId') && js.includes("get('road')") && js.includes('startPreview(data, firstLabel)'));
  assert.ok(!js.includes('preview-tree-${index}') && !js.includes("along((index + 1) / (treeItem.count + 1)"), 'the old evenly spaced trees are gone');
  assert.ok(js.includes('treeScale(item.growth)') && js.includes('setSunHour'));
  assert.ok(js.includes("getCanvasContainer().append($('sky-wash'), $('night'))"), 'the night overlay darkens the map and trees but not the zoom buttons');
  assert.ok(js.includes('daylightAt(state.hour)') && js.includes('clockLook(state.hour)') && js.includes('canvas().style.filter') === false || js.includes('getCanvas().style.filter'));
  assert.ok(html.includes('id="sky-wash"') && html.includes('id="night"') && html.includes('max="23.75"'), 'the whole day');
  const planner = readFileSync(new URL('./v2-map.js', import.meta.url), 'utf8');
  assert.match(planner, /url\.searchParams\.set\('road', String\(selectedRoad\.id\)\)/);
  const css = readFileSync(new URL('./map-3d.css', import.meta.url), 'utf8');
  assert.ok(css.includes('.preview-control') && css.includes('.time-clock'));
});
