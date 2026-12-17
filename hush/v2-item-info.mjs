// What a click on something in the 3D view shows: its name, its price and what it is. Pure functions that return plain data (no HTML),
// so the 3D page can show it as text and tests can check it. Prices come from the plan's own cost lines, which come from the unit
// rates in v2-plan-build.mjs (the shelter, walkway and repair rates are assumed, and the card says so).
import { UNIT } from './v2-plan-build.mjs';
import { placeText } from './v2-site.mjs';
import { CROWN, SHELTER, WALKWAY, ageText } from './v2-intervention.mjs';

const money = value => `RM${Math.round(value).toLocaleString('en-MY')}`;
const metres = value => `${Math.round(value * 10) / 10} m`;
const costLine = (plan, text) => (plan.cost_breakdown || []).find(line => line.item.includes(text))?.cost_rm ?? null;
// "P1" -> "the stretch short of shade from 0 m to 164 m"
const helps = (plan, ids = []) => ids.map(id => (plan.problems || []).find(problem => problem.id === id)).filter(Boolean)
  .map(problem => `${problem.type === 'heat' ? 'Stretch short of shade' : 'Damaged footpath'} ${problem.id}, ${Math.round(problem.from_m)} to ${Math.round(problem.to_m)} m along`);
const row = (label, value) => ({ label, value });

// `item` is what the 3D view holds for the thing clicked: `kind` ('tree', 'shelter', 'walkway', 'repair'), the plan's id for it
// (`planId`, or `id`), and for a mapped tree `existing: true`.
export function itemInfo(plan, item) {
  const id = item.planId ?? item.id;
  if (item.kind === 'tree' && item.existing) return { title: 'Existing tree', kind: 'Mapped tree', price: null,
    facts: [row('Source', 'Mapped in OpenStreetMap')], note: 'It stays as it is. New trees are placed at least 4 m from it.' };
  if (item.kind === 'tree') {
    const tree = plan.trees.find(entry => entry.id === id);
    if (!tree) return null;
    const size = Number.isFinite(item.height_m) ? item : CROWN[tree.maturity] ?? CROWN.young;
    return { title: `Tree ${id.toUpperCase()} · ${tree.species}`, kind: 'New tree', price: { rm: costLine(plan, 'street tree') !== null ? costLine(plan, 'street tree') / plan.trees.length : UNIT.tree_rm,
      basis: 'Supply, planting, soil and supports; a planning allowance, not a quotation' },
    facts: [row('Position', placeText(plan, tree)),
      row('Age shown', Number.isFinite(item.growth) ? `${ageText(item.growth)} (an assumption)` : tree.maturity === 'mature' ? `${ageText(1)} (an assumption)` : ageText(0)),
      row('Size shown', `About ${metres(size.height_m)} tall, crown ${metres((size.radius_m ?? 0) * 2)} wide (an assumption)`),
      ...helps(plan, tree.addresses).map(text => row('Helps', text))],
    note: 'Young trees give little shade at first. Siting needs a verge and utility check.' };
  }
  if (item.kind === 'shelter') {
    const shelter = (plan.shelters || []).find(entry => entry.id === id);
    if (!shelter) return null;
    return { title: `Bus stop shelter ${id.toUpperCase()}${shelter.stop_name ? ` · ${shelter.stop_name}` : ''}`, kind: 'New bus stop shelter',
      price: { rm: costLine(plan, `Bus stop shelter ${id} `) ?? UNIT.shelter_rm, basis: `Assumed ${money(UNIT.shelter_rm)} each (no council rate was available)` },
      facts: [row('Position', placeText(plan, shelter)), row('Roof', `${metres(SHELTER.length_m)} by ${metres(SHELTER.depth_m)}, ${metres(SHELTER.height_m)} high (an assumption)`),
        row('Stop', 'A mapped bus stop where OpenStreetMap shows no shelter')],
      note: 'A roof over the waiting area. It is not part of the walkway shade figure, and needs the bus operator\'s agreement and a utility check.' };
  }
  if (item.kind === 'walkway') {
    const walkway = (plan.walkways || []).find(entry => entry.id === id);
    if (!walkway) return null;
    const length = Math.abs(walkway.to_m - walkway.from_m);
    return { title: `Covered walkway ${id.toUpperCase()}`, kind: 'New covered walkway',
      price: { rm: costLine(plan, `Covered walkway ${id}:`) ?? Math.round(length * UNIT.walkway_rm_per_m), basis: `${money(UNIT.walkway_rm_per_m)} a metre, assumed (no council rate was available)` },
      facts: [row('Length', `${metres(length)}, from ${Math.round(walkway.from_m)} to ${Math.round(walkway.to_m)} m along the street`),
        row('Roof', `${metres(walkway.width_m || WALKWAY.width_m)} wide, ${metres(WALKWAY.height_m)} high (an assumption)`),
        row('Shade', 'The walkway under it counts as shaded whenever the sun is up'), ...helps(plan, walkway.addresses).map(text => row('Helps', text))],
      note: 'Underground services, drainage and land ownership need a survey first. A low sun can slant in under the eaves; that is not modelled.' };
  }
  if (item.kind === 'repair') {
    const repair = (plan.repairs || []).find(entry => entry.id === id);
    if (!repair) return null;
    const length = Math.abs(repair.to_m - repair.from_m);
    return { title: `Footpath repair ${id.toUpperCase()}`, kind: 'Footpath repair',
      price: { rm: costLine(plan, `Footpath repair ${id}`) ?? Math.round(length * (repair.width_m || 2) * UNIT.path_repair_rm_per_m2), basis: `${money(UNIT.path_repair_rm_per_m2)} per m², assumed (no council rate was available)` },
      facts: [row('Length', `${metres(length)} by ${metres(repair.width_m || 2)}, from ${Math.round(repair.from_m)} to ${Math.round(repair.to_m)} m along the street`),
        ...helps(plan, repair.addresses).map(text => row('Fixes', text))],
      note: 'The damaged slabs are replaced with a continuous, level surface. The damage comes from resident reports, not a survey.' };
  }
  return null;
}
export { money };
