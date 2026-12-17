// "Check the shade, today and grown": the same plan with its new trees as they are planted (young) and at the
// assumed full size (CROWN.mature). Positions never change; only the crown does. It is a size assumption,
// not a growth forecast, so no number of years is claimed anywhere. Pure functions, no map library.
import { shadeByHour } from './v2-shade.mjs';
import { CROWN, GROWTH_YEARS } from './v2-intervention.mjs';
export const GROWN_NOTE = `Grown shows the same trees at an assumed full size (about ${CROWN.mature.height_m} m tall, crown ${CROWN.mature.radius_m * 2} m wide), which the view assumes takes about ${GROWTH_YEARS} years. `
  + 'It is a size and time assumption, not a forecast: how long trees take to get there depends on the species and their care. '
  + 'When the sun is low, a taller tree throws its shadow farther from the walkway, so grown trees can shade less than young ones early in the morning.';
// The plan with every new tree at the assumed full size.
export const grownPlan = plan => ({ ...plan, trees: plan.trees.map(tree => ({ ...tree, maturity: 'mature' })) });
// Is there anything to grow? False when there are no new trees or they are all full size already.
export const canGrow = plan => plan.trees.some(tree => tree.maturity !== 'mature');
// Shaded share of the walkway at each hour: before, after with the trees as planned, and after with grown trees.
// `site` is { buildings, mappedTrees } as the planner holds them (building footprints and mapped trees).
export function shadeCases(plan, { buildings = [], mappedTrees = [] } = {}) {
  const input = tryPlan => ({ plan: tryPlan, buildings, mappedTrees });
  const today = shadeByHour(input(plan));
  const grow = canGrow(plan);
  const grown = grow ? shadeByHour(input(grownPlan(plan))) : today;
  return { canGrow: grow, today, grown };
}
// The bars for one hour. `active` marks the case the map is showing now ('today' or 'grown').
export function shadeBars(cases, hour, growth = 'today') {
  const row = cases.today.find(item => item.hour === hour);
  const grownRow = cases.grown.find(item => item.hour === hour);
  if (!row) return [];
  if (!cases.canGrow) return [
    { label: 'Before', value: row.existing, kind: 'before', active: false },
    { label: 'After', value: row.proposed, kind: 'after', active: true },
  ];
  return [
    { label: 'Before', value: row.existing, kind: 'before', active: false },
    { label: 'After, young trees', value: row.proposed, kind: 'after', active: growth === 'today' },
    { label: 'After, grown trees', value: grownRow?.proposed ?? null, kind: 'grown', active: growth === 'grown' },
  ];
}
// The hour in which the plan helps least or most, so the weak hours are not hidden behind the noon figure.
export function shadeRange(cases, key = 'today') {
  const gains = cases[key].filter(row => row.existing !== null && row.proposed !== null).map(row => ({ hour: row.hour, gain: Math.round((row.proposed - row.existing) * 10) / 10 }));
  if (!gains.length) return null;
  const sorted = [...gains].sort((a, b) => a.gain - b.gain);
  return { least: sorted[0], most: sorted.at(-1) };
}
