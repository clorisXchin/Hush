// Planning allowances based on the public references documented in README.md.
// Actual street work still needs a verge and utility check and a supplier quotation.
export const budgetMin = 1000;
export const budgetMax = 25000;
export const defaultBudget = 15000;

export const treeMix = [
  { name: 'Bunga Tanjung', scientific: 'Mimusops elengi', count: 4, unit: 320, role: 'Dense evergreen shade along the walking edge' },
  { name: 'Kayu Manis hutan', scientific: 'Cinnamomum iners', count: 2, unit: 380, role: 'Compact canopy near narrower planting spaces' },
  { name: 'Bungor Raya', scientific: 'Lagerstroemia speciosa', count: 2, unit: 350, role: 'Flowering canopy at wider verge sections' },
];

export const fixedPlanOptions = [
  {
    id: 'a', label: 'Plan A', title: 'Start with trees', timing: 'Lowest cost',
    summary: 'Plant two young shade trees at suitable points.',
    pros: 'Lowest cost and adds greenery to the route.',
    cons: 'Small coverage at first; trees need time and ongoing care.',
    items: [
      { id: 'trees', title: '2 young street trees', cost: 1000, count: 2, maturity: 'young',
        mix: [{ ...treeMix[0], count: 1 }, { ...treeMix[1], count: 1 }],
        detail: 'RM500 each for supply, planting, soil and supports; siting needs review' },
    ],
  },
  {
    id: 'b', label: 'Plan B', title: 'Shade a stretch', timing: 'Balanced',
    summary: 'Plant four young trees, starting where the walkway has least shade.',
    pros: 'Doubles Plan A and reaches the sunniest stretch first.',
    cons: 'Shade still grows over time; needs suitable planting space and ongoing care.',
    items: [
      { id: 'trees', title: '4 young street trees', cost: 2000, count: 4, maturity: 'young',
        mix: [{ ...treeMix[0], count: 2 }, { ...treeMix[1], count: 1 }, { ...treeMix[2], count: 1 }],
        detail: 'RM500 each for supply, planting, soil and supports; siting needs review' },
    ],
  },
  {
    id: 'c', label: 'Plan C', title: 'Shade the street', timing: 'Widest cover',
    summary: 'Plant eight young trees along the route, starting where the walkway has least shade.',
    pros: 'The widest cover and a canopy along the whole route as the trees grow.',
    cons: 'Needs suitable planting space along the street and ongoing care.',
    items: [
      { id: 'trees', title: '8 young street trees', cost: 4000, count: 8, maturity: 'young', mix: treeMix,
        detail: 'RM500 each for supply, planting, soil and supports; siting needs review' },
    ],
  },
].map(option => ({ ...option, cost: option.items.reduce((sum, item) => sum + item.cost, 0) }));

export function fixedPlanForBudget(id, budget) {
  const option = fixedPlanOptions.find(item => item.id === id);
  if (!option || budget < option.cost) return null;
  return { ...option, included: option.items, remaining: budget - option.cost };
}

export function planForBudget(budget) {
  const option = fixedPlanOptions.filter(item => item.cost <= budget).at(-1);
  return option ? fixedPlanForBudget(option.id, budget) : null;
}
