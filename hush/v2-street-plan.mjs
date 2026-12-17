// Planning allowances based on the public references documented in README.md (the bus stop shelter and covered walkway
// rates are assumed, and say so). Actual street work still needs a verge and utility check and a supplier quotation.
// The three plans mix trees, a covered walkway and a bus stop shelter, and each one holds the one before it.
import { UNIT, OPTIONS, BUILDS, BUILD_LABELS, cleanBuilds } from './v2-plan-build.mjs';
export const budgetMin = 20000;
export const budgetMax = 150000;
export const defaultBudget = 100000;
export const treeMix = [
  { name: 'Bunga Tanjung', scientific: 'Mimusops elengi', count: 4, unit: 320, role: 'Dense evergreen shade along the walking edge' },
  { name: 'Kayu Manis hutan', scientific: 'Cinnamomum iners', count: 2, unit: 380, role: 'Compact canopy near narrower planting spaces' },
  { name: 'Bungor Raya', scientific: 'Lagerstroemia speciosa', count: 2, unit: 350, role: 'Flowering canopy at wider verge sections' },
];
const money = value => `RM${value.toLocaleString('en-MY')}`;
const treesItem = (count, mix) => ({ id: 'trees', title: `${count} young street trees`, cost: count * UNIT.tree_rm, count, maturity: 'young', mix,
  detail: `${money(UNIT.tree_rm)} each for supply, planting, soil and supports; siting needs review` });
const walkwayItem = metres => ({ id: 'walkway', title: `${metres} m covered walkway`, cost: metres * UNIT.walkway_rm_per_m, count: 1, length_m: metres,
  detail: `Assumed ${money(UNIT.walkway_rm_per_m)} a metre for a roof over the footpath on the sunniest stretch; services, drainage and ownership need a survey` });
const shelterItem = () => ({ id: 'shelter', title: '1 bus stop shelter', cost: UNIT.shelter_rm, count: 1,
  detail: `Assumed ${money(UNIT.shelter_rm)} for a roof over the waiting area at a mapped bus stop with no shelter mapped; the bus operator must agree` });
const planFrom = (id, text, items) => ({ id, label: OPTIONS[id].label, ...text, items });
const allPlans = [
  planFrom('a', {
    title: 'Roof the sunniest stretch', timing: 'Lowest cost',
    summary: 'Plant two young trees and put a short covered walkway on the sunniest part of the walkway.',
    pros: 'The lowest cost, with shade that works from the first day under the roof.',
    cons: 'Covers only a short stretch; the trees need time and ongoing care.',
  }, [treesItem(2, [{ ...treeMix[0], count: 1 }, { ...treeMix[1], count: 1 }]), walkwayItem(OPTIONS.a.walkway_m)]),
  planFrom('b', {
    title: 'Shade the walk and the bus stop', timing: 'Balanced',
    summary: 'Four young trees, a longer covered walkway and a shelter at a bus stop that has none mapped.',
    pros: 'Shade for people walking and for people waiting for the bus.',
    cons: 'The shelter needs a mapped bus stop without a shelter within 30 m of the street, and the operator\'s agreement.',
  }, [treesItem(4, [{ ...treeMix[0], count: 2 }, { ...treeMix[1], count: 1 }, { ...treeMix[2], count: 1 }]), walkwayItem(OPTIONS.b.walkway_m), shelterItem()]),
  planFrom('c', {
    title: 'Shade the street', timing: 'Widest cover',
    summary: 'Eight young trees along the route, the longest covered walkway and a bus stop shelter.',
    pros: 'The widest cover now, and a canopy along the route as the trees grow.',
    cons: 'The highest cost, and it needs space for the trees, the roof and the shelter along the street.',
  }, [treesItem(8, treeMix), walkwayItem(OPTIONS.c.walkway_m), shelterItem()]),
].map(option => ({ ...option, cost: option.items.reduce((sum, item) => sum + item.cost, 0) }));

// The same three plans with only the builds the user picked (trees, covered walkway, bus stop shelter, alone or together). Each plan keeps its
// size for each build, so the numbers never change from one street or one choice to the next: only which builds are in. A plan with nothing
// left in it is dropped, and so is a plan that repeats a smaller one (for example Plan B and Plan C with only a shelter).
const CAUTION = { trees: 'young trees need time and care before they shade much', walkway: 'a roof covers only the stretch it is built on',
  shelter: "the shelter needs a mapped bus stop without one, and the operator's agreement" };
const BENEFIT = { trees: 'a canopy that grows over the years', walkway: 'shade from the first day under the roof', shelter: 'shade for people waiting for the bus' };
const SIZE = { a: 'Smallest', b: 'Medium', c: 'Largest' };
const sentence = text => text.charAt(0).toUpperCase() + text.slice(1);
const listOf = words => words.join(', ').replace(/, ([^,]*)$/, ' and $1');
export function fixedPlanOptionsFor(builds) {
  const picked = cleanBuilds(builds);
  if (picked.length === BUILDS.length) return allPlans;
  const seen = new Set();
  return allPlans.map(option => {
    const items = option.items.filter(item => picked.includes(item.id));
    return { ...option, items, cost: items.reduce((sum, item) => sum + item.cost, 0), timing: SIZE[option.id],
      title: sentence(listOf(picked.map(kind => BUILD_LABELS[kind].toLowerCase()))),
      summary: `${sentence(listOf(items.map(item => item.title)))}.`,
      pros: `${sentence(listOf(picked.map(kind => BENEFIT[kind])))}.`, cons: `${sentence(listOf(picked.map(kind => CAUTION[kind])))}.` };
  }).filter(option => {
    const signature = option.items.map(item => `${item.id}:${item.cost}`).join('|');
    if (!option.items.length || seen.has(signature)) return false;
    seen.add(signature);
    return true;
  });
}
export const fixedPlanOptions = allPlans;
export function fixedPlanForBudget(id, budget, builds) {
  const option = fixedPlanOptionsFor(builds).find(item => item.id === id);
  if (!option || budget < option.cost) return null;
  return { ...option, included: option.items, remaining: budget - option.cost, builds: cleanBuilds(builds) };
}
export function planForBudget(budget, builds) {
  const option = fixedPlanOptionsFor(builds).filter(item => item.cost <= budget).at(-1);
  return option ? fixedPlanForBudget(option.id, budget, builds) : null;
}
