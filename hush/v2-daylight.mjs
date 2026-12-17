// How light the map is at each time of day: the sky tone (a colour wash, and the map's brightness and colour), and the
// darkness of night. These are the values the home page map uses; the home page and the 3D preview share them.
// The home page picks a tone by the nearest whole hour. A slider that moves through the whole day also needs a version
// without steps, so `daylightAt()` blends between the same tones and never jumps.
export const SKY_TONES = {
  7: { color: '#2b4664', opacity: .25, brightness: .76, saturation: -.18 },
  8: { color: '#edbd86', opacity: .14, brightness: .92 },
  9: { color: '#f6dfa9', opacity: .06, brightness: 1 },
  16: { color: '#f6dda1', opacity: .06, brightness: 1 },
  17: { color: '#edbd74', opacity: .14, brightness: .94 },
  18: { color: '#e5a164', opacity: .21, brightness: .84 },
  19: { color: '#2f405e', opacity: .3, brightness: .7, saturation: -.2 },
};
export const MAX_NIGHT_OPACITY = .72;
// Night is a dark overlay: full from 20:30 to 6:00, fading in from 19:00 and out from 6:00 to 6:30.
export function nightOpacityAt(hour) {
  if (hour >= 19 && hour < 20.5) return MAX_NIGHT_OPACITY * (hour - 19) / 1.5;
  if (hour >= 20.5 || hour < 6) return MAX_NIGHT_OPACITY;
  if (hour < 6.5) return MAX_NIGHT_OPACITY * (6.5 - hour) / .5;
  return 0;
}
// The home page's tone for a time: the nearest whole hour's tone, none between 10:00 and 15:00, the night tone before 6:30 and from 19:00.
export function skyToneAt(hour) {
  return SKY_TONES[Math.round(hour)] ?? (hour >= 19 || hour < 6.5 ? SKY_TONES[19] : undefined);
}
// The clock icon's face and hand colours: dark at night, the sky tone by day, white hands when the face is dark.
export function clockLook(hour) {
  const night = nightOpacityAt(hour) > 0;
  const tone = skyToneAt(hour);
  return { face: night ? '#05070c' : tone?.color ?? '#e7eee8', ink: night || Math.round(hour) === 7 || Math.round(hour) === 19 ? '#fff' : '#173029' };
}
// ---- the same tones without steps ---------------------------------------------------------------
const NONE = { color: SKY_TONES[9].color, opacity: 0, brightness: 1, saturation: 0 };
const full = tone => ({ saturation: 0, ...tone });
const KEYS = [
  [0, full(SKY_TONES[19])], [6, full(SKY_TONES[19])], [6.5, full(SKY_TONES[7])], [7, full(SKY_TONES[7])], [8, full(SKY_TONES[8])], [9, full(SKY_TONES[9])],
  [10, NONE], [15, { ...NONE, color: SKY_TONES[16].color }], [16, full(SKY_TONES[16])], [17, full(SKY_TONES[17])], [18, full(SKY_TONES[18])],
  [19, full(SKY_TONES[19])], [24, full(SKY_TONES[19])],
];
const channels = color => [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16));
const hex = values => `#${values.map(value => Math.round(value).toString(16).padStart(2, '0')).join('')}`;
const mix = (a, b, t) => a + (b - a) * t;
// Tone and night at any time from 0 to 24 (24 is the same as 0).
export function daylightAt(hour) {
  const h = ((Number(hour) % 24) + 24) % 24;
  let i = KEYS.findIndex(([at]) => at > h);
  if (i === -1) i = KEYS.length - 1;
  if (i === 0) i = 1;
  const [h0, a] = KEYS[i - 1], [h1, b] = KEYS[i];
  const t = h1 === h0 ? 0 : (h - h0) / (h1 - h0);
  const from = channels(a.color), to = channels(b.color);
  return { night: nightOpacityAt(h), color: hex(from.map((value, index) => mix(value, to[index], t))), opacity: mix(a.opacity, b.opacity, t),
    brightness: mix(a.brightness, b.brightness, t), saturation: mix(a.saturation, b.saturation, t) };
}
