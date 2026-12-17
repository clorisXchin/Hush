import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SKY_TONES, MAX_NIGHT_OPACITY, nightOpacityAt, skyToneAt, clockLook, daylightAt } from './v2-daylight.mjs';
test('the map\'s own tones are unchanged: the home page still reads the same tables', () => {
  assert.deepEqual(SKY_TONES[7], { color: '#2b4664', opacity: .25, brightness: .76, saturation: -.18 });
  assert.deepEqual(SKY_TONES[19], { color: '#2f405e', opacity: .3, brightness: .7, saturation: -.2 });
  assert.equal(MAX_NIGHT_OPACITY, .72);
  assert.equal(nightOpacityAt(12), 0);
  assert.equal(nightOpacityAt(3), .72);
  assert.equal(nightOpacityAt(6.25), .72 * .25 / .5);
  assert.equal(nightOpacityAt(19.75), .72 * .75 / 1.5);
  assert.equal(nightOpacityAt(21), .72);
  assert.equal(skyToneAt(12), undefined);
  assert.equal(skyToneAt(8).color, '#edbd86');
  assert.equal(skyToneAt(3), SKY_TONES[19]);
  assert.deepEqual(clockLook(12), { face: '#e7eee8', ink: '#173029' });
  assert.deepEqual(clockLook(2), { face: '#05070c', ink: '#fff' });
  const home = readFileSync(new URL('./v2-map.js', import.meta.url), 'utf8');
  assert.ok(home.includes("from './v2-daylight.mjs'") && !home.includes('const skyTones') && !home.includes('const maxNightOpacity'));
});
test('the smooth tone matches the home page tone at each hour it defines, and at midday and at night', () => {
  for (const hour of [7, 8, 9, 16, 17, 18, 19]) {
    const tone = SKY_TONES[hour], now = daylightAt(hour);
    assert.equal(now.color, tone.color, `${hour}:00 colour`);
    assert.ok(Math.abs(now.opacity - tone.opacity) < 1e-9 && Math.abs(now.brightness - tone.brightness) < 1e-9, `${hour}:00`);
    assert.ok(Math.abs(now.saturation - (tone.saturation ?? 0)) < 1e-9, `${hour}:00 saturation`);
  }
  for (const hour of [10, 12, 14]) assert.equal(daylightAt(hour).opacity, 0, `${hour}:00 has no tint`);
  assert.equal(daylightAt(12).brightness, 1);
  assert.equal(daylightAt(3).night, MAX_NIGHT_OPACITY);
  assert.equal(daylightAt(22).night, MAX_NIGHT_OPACITY);
  assert.equal(daylightAt(24).night, daylightAt(0).night, '24:00 is midnight');
});
test('it gets darker as it gets earlier, and there is no sudden brightening around 7:00 or 8:00', () => {
  const at = h => daylightAt(h);
  // From 9:00 back to 6:00 the map only gets darker: less bright, more tinted or more night.
  const darkness = h => (1 - at(h).brightness) + at(h).night + at(h).opacity * .5;
  let last = -1;
  for (let h = 9; h >= 6; h -= .25) { const d = darkness(h); assert.ok(d >= last - 1e-9, `${h}: ${d} >= ${last}`); last = d; }
  assert.ok(darkness(7.75) > darkness(8) && darkness(7.5) > darkness(7.75), '7:45 is darker than 8:00, 7:30 darker still');
  assert.ok(darkness(6.75) > darkness(8) && darkness(6.5) >= darkness(7), 'and 6:45 is dark');
  assert.ok(at(6.75).brightness < .8 && at(6.75).color === SKY_TONES[7].color);
  assert.ok(at(5).night === MAX_NIGHT_OPACITY && at(6.25).night > 0 && at(6.25).night < MAX_NIGHT_OPACITY);
  // No jump anywhere in the 24 hours: the tint and brightness change by at most a few percent in a quarter hour, and
  // the night overlay by no more than its own 30-minute fade (a map-wide darkening, as on the home page).
  let tint = 0, night = 0;
  for (let h = 0; h < 24; h += .25) {
    const a = at(h), b = at(h + .25);
    tint = Math.max(tint, Math.abs(a.brightness - b.brightness), Math.abs(a.opacity - b.opacity));
    night = Math.max(night, Math.abs(a.night - b.night));
  }
  assert.ok(tint < .13, `largest tint or brightness step in a quarter hour: ${tint}`);
  assert.ok(night <= MAX_NIGHT_OPACITY * .25 / .5 + 1e-9, `largest night step: ${night}`);
  const home = (h) => skyToneAt(h)?.brightness ?? 1;
  assert.ok(Math.abs(home(7.4) - home(7.6)) > .1, 'the home page\'s hourly tone does jump (which is why the preview uses the smooth one)');
});
test('it is the same every day around the clock: any hour, even past 24 or below 0, gives a valid tone', () => {
  for (const hour of [-1, 0, 5.5, 23.99, 24, 25, 36]) {
    const now = daylightAt(hour);
    assert.match(now.color, /^#[0-9a-f]{6}$/);
    for (const value of [now.night, now.opacity, now.brightness]) assert.ok(Number.isFinite(value) && value >= 0 && value <= 1);
  }
});
