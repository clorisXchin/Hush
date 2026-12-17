// The 3D preview of a plan from the plan dialog: the plan's trees on the street, with two sliders.
//   Tree growth: from the tree as planted (0) to fully grown (1). The tree gets bigger in the 3D view and its shade grows with it.
//   Time of day: moves the sun, so the light on the trees and the shade on the walkway change.
// Pure functions, no map library. Shade is the app's own estimate (v2-shade.mjs), not a measurement.
import { shadeAnalysis, SIMULATION_DATE } from './v2-shade.mjs';
import { crownAt, ageText, GROWTH_YEARS, CROWN } from './v2-intervention.mjs';
import { sunPosition } from './v2-sun.mjs';
// The whole day in quarter hours, as on the map's own time slider.
export const TIME = { min: 0, max: 23.75, step: .25, start: 12 };
// Shadows are drawn whenever the sun is above the horizon, never projected from lower than this (as the map does at the
// ends of its day), so a sun just above the horizon does not throw shadows of kilometres. A shade figure is only given
// above LOW_SUN, where the shadows are short enough to mean something.
export const SHADOW_FLOOR = 5;
export const LOW_SUN = 8;
export const GROWTH = { min: 0, max: 100, step: 1, start: 0 };
// The 3D tree model is drawn at these two scales: the same two sizes the implementation view uses for young and grown trees.
export const SCALE = { planted: .65, grown: 1.9 };
const clamp01 = value => Math.min(1, Math.max(0, Number(value) || 0));
export const treeScale = growth => SCALE.planted + (SCALE.grown - SCALE.planted) * clamp01(growth);
// "12:00 PM", as on the map's time slider.
export function formatClock(hour) {
  const minutes = Math.round(hour * 60) % 1440;
  const hours = Math.floor(minutes / 60);
  return `${hours % 12 || 12}:${String(minutes % 60).padStart(2, '0')} ${hours < 12 ? 'AM' : 'PM'}`;
}
// Hand angles for the clock icon, as on the map's time slider.
export const clockHands = hour => ({ minute: Math.round(hour * 60) % 60 * 6, hour: hour * 30 });
// What the growth slider says: a word, and the assumed size at that point.
export function growthText(growth) {
  const g = clamp01(growth), size = crownAt(g);
  const word = g === 0 ? 'As planted' : g === 1 ? 'Fully grown' : `${Math.round(g * 100)}% grown`;
  return { word, age: ageText(g), height_m: Math.round(size.height_m * 10) / 10, crown_m: Math.round(size.radius_m * 2 * 10) / 10,
    detail: `About ${size.height_m.toFixed(1)} m tall, crown ${(size.radius_m * 2).toFixed(1)} m wide` };
}
// The same plan with every tree at one point of growth. The saved plan is not changed.
export const withGrowth = (plan, growth) => ({ ...plan, trees: plan.trees.map(tree => ({ ...tree, growth: clamp01(growth) })) });
// The light for the 3D scene: where the sun is (x east, y north, z up) and how strong it is from 0 to 1.
export function sunLight(hour, latitude, longitude, date = SIMULATION_DATE) {
  const { altitude, azimuth } = sunPosition(date, hour, latitude, longitude);
  const a = Math.max(altitude, 0) * Math.PI / 180, z = azimuth * Math.PI / 180;
  return { x: Math.sin(z) * Math.cos(a), y: Math.cos(z) * Math.cos(a), z: Math.sin(a), strength: Math.min(1, Math.max(0, altitude / 35)), altitude, azimuth };
}
// Shade on the walkway at one time and growth: before the trees, and with them. `site` is { buildings, mappedTrees }.
// Shadows and the sunny or shaded walkway are drawn from sunrise to sunset. The percentages are left out (null) when the
// sun is low or down, with the reason.
export function previewShade(plan, site, { hour = TIME.start, growth = 0 } = {}) {
  const input = scenario => ({ plan: withGrowth(plan, growth), buildings: site.buildings, mappedTrees: site.mappedTrees, hour, scenario,
    minAltitude: 0, floorAltitude: SHADOW_FLOOR });
  const before = shadeAnalysis(input('existing')), after = shadeAnalysis(input('proposed'));
  const altitude = after.sun.altitude;
  const figure = altitude > LOW_SUN;
  return { before: figure ? before.percent : null, after: figure ? after.percent : null, altitude,
    reason: altitude <= 0 ? 'The sun is down, so there are no shadows.' : figure ? null : 'The sun is very low, so shadows are drawn but no shade figure is given.',
    shapes: after.shapes, samples: after.samples || [], crown: crownAt(growth) };
}
// The busiest group of trees: trees no more than `gap` metres apart along the street belong together, and the group with
// the most trees wins (the first on a tie). The camera frames this group so the trees are big enough to see.
export function focusTrees(trees, total, gap = 45) {
  const sorted = [...trees].sort((a, b) => a.along - b.along);
  const groups = [];
  for (const tree of sorted) {
    const last = groups.at(-1);
    if (last && (tree.along - last.at(-1).along) * total <= gap) last.push(tree); else groups.push([tree]);
  }
  return groups.reduce((best, group) => group.length > (best?.length ?? 0) ? group : best, null) ?? [];
}
export { CROWN };

// The walkway as a ribbon: runs of shade and of sun along the walking line, as one line each. A run shares its last sample with the
// next run, so the ribbon has no gaps. `samples` are { coordinates, shaded } in walking order (as shadeAnalysis gives them).
export function walkRuns(samples) {
  const runs = [];
  let from = 0;
  for (let i = 1; i <= samples.length; i++) {
    if (i < samples.length && samples[i].shaded === samples[from].shaded) continue;
    runs.push({ shaded: samples[from].shaded, coordinates: samples.slice(from, Math.min(samples.length, i + 1)).map(sample => sample.coordinates) });
    from = i;
  }
  return runs.filter(run => run.coordinates.length > 1);
}
// How wide the ribbon is: 2.6 m on the ground at every zoom, with a 0.4 m white edge each side. A MapLibre `line-width` is in pixels, so
// this gives the pixels one metre takes at zoom 15 and 21 (Web Mercator at `latitude`) for an interpolate expression.
export const RIBBON = { width_m: 2.6, casing_m: 3.4 };
export const pixelsPerMetre = (latitude, zoom) => 512 * 2 ** zoom / (40075016.686 * Math.cos(latitude * Math.PI / 180));
