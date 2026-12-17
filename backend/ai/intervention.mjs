// The structured proposal ("InterventionPlan") and the rules that change it.
// The model only suggests operations ("add 2 trees in S6", "move sail s1 to S3"); everything here is
// deterministic: positions are chosen by code against the map, costs come from unit prices, and the
// before/after is computed from the stored plan.
//
// A plan keeps positions along the street, not map coordinates: each tree or sail has `along`
// (0 to 1 along the walkway line) and `offset_m` (metres to the side of it; positive is left).
// Repairs keep `from_m` and `to_m` (metres from the start of the line).
import { RequestError, extractJson } from './core.mjs';
import { corridorGeometry } from './geo/v2-intervention.mjs';
import { detectProblems, findSpot, segmentsOf, shadeTable, localSite, placeText } from './geo/v2-site.mjs';

// Allowances from README.md (planning figures, not quotations). Tree, sail and site figures equal
// hush/v2-street-plan.mjs; a test in hush/ fails if they drift apart. The footpath repair rate is an
// ASSUMED rate (no council rate is available): replace it with the council's rate.
export const UNIT = { tree_rm: 500, sail_rm: 7000, site_with_trees_rm: 2000, site_sail_only_rm: 1000, path_repair_rm_per_m2: 150 };
export const LIMITS = { trees: [0, 40], sails: [0, 4], budget_rm: [1000, 200000], months: [1, 36], offset_m: [0.5, 12],
  sail_width_m: [3, 8], sail_length_m: [2, 6], repairs: [0, 6] };
export const OPTIONS = {
  a: { label: 'Plan A', trees: 2, sails: 0 },
  b: { label: 'Plan B', trees: 0, sails: 1 },
  c: { label: 'Plan C', trees: 8, sails: 1 },
};
export const SPECIES = ['Bunga Tanjung', 'Bunga Tanjung', 'Kayu Manis hutan', 'Bungor Raya'];
export const DEFAULT_OFFSET_M = 3;
export const MATURITIES = ['young', 'mature'];
export const TREE_SPACING_M = 6;
export const REPAIR_WIDTH_M = 2;
const MAX_OPS = 12;

const clamp = (value, [min, max]) => Math.min(max, Math.max(min, value));
const round3 = value => Math.round(value * 1000) / 1000;
const money = value => `RM${Math.round(value).toLocaleString('en-MY')}`;
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

export const corridorLength = corridor => corridorGeometry(corridor).total;
export const maxTrees = corridor => Math.min(LIMITS.trees[1], Math.max(2, Math.floor(corridorLength(corridor) / TREE_SPACING_M)));
const repairLength = repair => Math.abs(repair.to_m - repair.from_m);

export function costOf(plan) {
  const trees = plan.trees.length, sails = plan.sails.length, repairs = plan.repairs || [];
  const site = sails ? (trees ? UNIT.site_with_trees_rm : UNIT.site_sail_only_rm) : 0;
  const lines = [];
  if (trees) lines.push({ item: plural(trees, 'street tree'), cost_rm: trees * UNIT.tree_rm });
  if (sails) lines.push({ item: plural(sails, 'shade sail'), cost_rm: sails * UNIT.sail_rm });
  for (const repair of repairs) {
    const area = repairLength(repair) * (repair.width_m || REPAIR_WIDTH_M);
    lines.push({ item: `Footpath repair ${repair.id}: ${Math.round(repairLength(repair))} m (assumed RM${UNIT.path_repair_rm_per_m2}/m²)`,
      cost_rm: Math.round(area * UNIT.path_repair_rm_per_m2) });
  }
  if (site) lines.push({ item: 'Siting and contingency', cost_rm: site });
  return { lines, total_rm: lines.reduce((sum, line) => sum + line.cost_rm, 0) };
}

// Which problem each item helps: trees and sails help the heat problem whose stretch they stand in;
// repairs keep the problem they were made for. Worked out by code after every change.
function linkProblems(plan) {
  const total = corridorLength(plan.corridor) || 1;
  const heat = (plan.problems || []).filter(problem => problem.type === 'heat');
  const link = item => heat.filter(problem => item.along * total >= problem.from_m - 5 && item.along * total <= problem.to_m + 5).map(problem => problem.id);
  return { ...plan, trees: plan.trees.map(tree => ({ ...tree, addresses: link(tree) })), sails: plan.sails.map(sail => ({ ...sail, addresses: link(sail) })) };
}

function finish(plan) {
  const linked = linkProblems(plan);
  const cost = costOf(linked);
  return { ...linked, cost_breakdown: cost.lines, cost_rm: cost.total_rm };
}

const nextId = (items, prefix) => `${prefix}${Math.max(0, ...items.map(item => Number(String(item.id).slice(prefix.length)) || 0)) + 1}`;

// ---- creating a plan -------------------------------------------------------------------------

const bounded = (value, name, min, max) => {
  if (typeof value !== 'string' || value.trim().length < min || value.trim().length > max)
    throw new RequestError(`${name} must be text of ${min} to ${max} characters`);
  return value.trim();
};
const inBrickfields = point => Array.isArray(point) && point.length === 2 && point.every(Number.isFinite)
  && point[0] >= 101.6775 && point[0] <= 101.6955 && point[1] >= 3.1215 && point[1] <= 3.1405;
const textList = (value, name, count, max) => {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > count) throw new RequestError(`${name} must be a list of at most ${count}`);
  return value.map(item => bounded(item, name, 1, max));
};

export const optionCost = id => costOf({ trees: Array.from({ length: OPTIONS[id].trees }, () => ({})),
  sails: Array.from({ length: OPTIONS[id].sails }, () => ({})), repairs: [] }).total_rm;
// The option assessments shown in the draft card; costs are taken from the price list, not from the request.
function draftOptions(list) {
  if (list.length > 6) throw new RequestError('draft.options is too long');
  return list.map(item => {
    if (!item || typeof item !== 'object' || !OPTIONS[item.id]) throw new RequestError('draft.options has an unknown option');
    return { id: item.id, label: bounded(item.label, 'draft.options.label', 1, 40), title: bounded(item.title, 'draft.options.title', 1, 120),
      assessment: bounded(item.assessment, 'draft.options.assessment', 1, 600), cost_rm: optionCost(item.id) };
  });
}

// The council proposal the AI drafts: six sections (decision, location, works, delivery, implementation,
// impact). Text only; costs, the plan and its items are the app's. inputs says how Hush knows each input
// (measured, estimated, reported, missing) and comes from the planner, not from the model.
const INPUT_STATUSES = ['measured', 'estimated', 'reported', 'missing'];
function sectionDraft(d) {
  const part = (name, keys) => {
    const value = d[name];
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new RequestError(`draft.${name} must be an object`);
    return value;
  };
  const optional = (value, name, max) => value === null || value === undefined || value === '' ? null : bounded(value, name, 1, max);
  const decision = part('decision'), location = part('location'), works = part('works');
  const delivery = part('delivery'), implementation = part('implementation'), impact = part('impact');
  return {
    label: 'AI draft for council review',
    decision: { action: bounded(decision.action, 'draft.decision.action', 1, 400), responsible_unit: optional(decision.responsible_unit, 'draft.decision.responsible_unit', 160) },
    location: { summary: bounded(location.summary, 'draft.location.summary', 1, 600), reasons: textList(location.reasons, 'draft.location.reasons', 5, 400) },
    works: { problem: bounded(works.problem, 'draft.works.problem', 1, 600), recommended: bounded(works.recommended, 'draft.works.recommended', 1, 1000),
      alternative: optional(works.alternative, 'draft.works.alternative', 600), phasing: optional(works.phasing, 'draft.works.phasing', 600) },
    delivery: { constraints: textList(delivery.constraints, 'draft.delivery.constraints', 8, 400), exclusions: textList(delivery.exclusions, 'draft.delivery.exclusions', 8, 400),
      to_obtain: textList(delivery.to_obtain, 'draft.delivery.to_obtain', 8, 400) },
    implementation: { checks: textList(implementation.checks, 'draft.implementation.checks', 10, 400),
      owner: optional(implementation.owner, 'draft.implementation.owner', 160), next_milestone: optional(implementation.next_milestone, 'draft.implementation.next_milestone', 300) },
    impact: { beneficiaries: bounded(impact.beneficiaries, 'draft.impact.beneficiaries', 1, 400), verification: textList(impact.verification, 'draft.impact.verification', 4, 400) },
  };
}
function draftInputs(list) {
  if (!Array.isArray(list) || list.length > 12) throw new RequestError('draft.inputs must be a list of at most 12');
  return list.map(item => {
    if (!item || typeof item !== 'object' || !INPUT_STATUSES.includes(item.status)) throw new RequestError('draft.inputs has an unknown status');
    return { name: bounded(item.name, 'draft.inputs.name', 1, 80), status: item.status };
  });
}

// The three draft texts a change request may rewrite, for either draft shape (six sections, or the older
// why/recommendation/steps/kpis drafts saved before 17 Dec 2026).
export const draftTexts = draft => ({
  recommendation: draft?.works?.recommended ?? draft?.recommendation ?? null,
  steps: draft?.implementation?.checks ?? draft?.steps ?? null,
  kpis: draft?.impact?.verification ?? draft?.kpis ?? null,
});
function withDraftText(draft, key, value) {
  if (draft?.works) {
    if (key === 'recommendation') return { ...draft, works: { ...draft.works, recommended: value } };
    if (key === 'steps') return { ...draft, implementation: { ...draft.implementation, checks: value } };
    return { ...draft, impact: { ...draft.impact, verification: value } };
  }
  return { ...(draft || { why: '', recommendation: '', steps: [], kpis: [] }), [key]: value };
}

function validateDraft(d) {
  if (!d || typeof d !== 'object' || Array.isArray(d)) throw new RequestError('draft must be an object');
  if (d.works || d.decision) return { ...sectionDraft(d),
    ...(Array.isArray(d.warnings) ? { warnings: textList(d.warnings.slice(0, 5), 'draft.warnings', 5, 300) } : {}),
    ...(d.inputs !== undefined ? { inputs: draftInputs(d.inputs) } : {}),
    ...(typeof d.recommended_option === 'string' && OPTIONS[d.recommended_option] ? { recommended_option: d.recommended_option } : {}) };
  return { why: bounded(d.why, 'draft.why', 1, 2000), recommendation: bounded(d.recommendation, 'draft.recommendation', 1, 1000),
    steps: textList(d.steps, 'draft.steps', 10, 400), kpis: textList(d.kpis, 'draft.kpis', 3, 400),
    ...(Array.isArray(d.warnings) ? { warnings: textList(d.warnings.slice(0, 5), 'draft.warnings', 5, 300) } : {}),
    ...(Array.isArray(d.options) ? { options: draftOptions(d.options) } : {}),
    ...(typeof d.recommended_option === 'string' && OPTIONS[d.recommended_option] ? { recommended_option: d.recommended_option } : {}) };
}

export function validateCreate(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new RequestError('Request must be an object');
  const allowed = ['street', 'road_id', 'corridor', 'option_id', 'budget_rm', 'report_ids', 'draft', 'officer_name', 'walkers_day_estimate'];
  if (Object.keys(body).some(key => !allowed.includes(key))) throw new RequestError('Request has unsupported fields');
  if (!OPTIONS[body.option_id]) throw new RequestError('option_id must be a, b or c');
  if (!Array.isArray(body.corridor) || body.corridor.length < 2 || body.corridor.length > 300 || !body.corridor.every(inBrickfields))
    throw new RequestError('corridor must be 2 to 300 points inside Brickfields');
  const budget = Number(body.budget_rm);
  if (!Number.isFinite(budget) || budget < LIMITS.budget_rm[0] || budget > LIMITS.budget_rm[1]) throw new RequestError('budget_rm is out of range');
  let walkers = null;
  if (body.walkers_day_estimate !== undefined && body.walkers_day_estimate !== null) {
    walkers = Number(body.walkers_day_estimate);
    if (!Number.isInteger(walkers) || walkers < 0 || walkers > 50000) throw new RequestError('walkers_day_estimate is out of range');
  }
  return {
    street: bounded(body.street, 'street', 1, 160), road_id: bounded(body.road_id, 'road_id', 1, 80),
    corridor: body.corridor.map(([lng, lat]) => [Number(lng.toFixed(6)), Number(lat.toFixed(6))]),
    option_id: body.option_id, budget_rm: Math.round(budget),
    report_ids: textList(body.report_ids, 'report_ids', 10, 80),
    draft: body.draft === undefined ? undefined : validateDraft(body.draft), officer_name: officerName(body.officer_name),
    walkers_day_estimate: walkers,
  };
}

export const officerName = value => value === undefined || value === '' ? 'Council officer' : bounded(value, 'officer_name', 1, 60);

// Places `count` items of a kind, worst-shaded segments of the heat problems first, then anywhere.
function placeMany(plan, site, kind, count, segments, options = {}) {
  const heat = new Set((plan.problems || []).filter(problem => problem.type === 'heat').flatMap(problem => problem.segment_ids));
  const byShade = (a, b) => (a.shade_now_avg ?? 100) - (b.shade_now_avg ?? 100);
  // Stretches short of shade first (spread across them, least shade first), the rest only when they are full.
  const first = segments.filter(segment => heat.has(segment.id)).sort(byShade);
  const rest = segments.filter(segment => !heat.has(segment.id)).sort(byShade);
  let next = plan;
  const skipped = [];
  for (let n = 0; n < count; n++) {
    let placed = false;
    const order = first.length ? [...first.slice(n % first.length), ...first.slice(0, n % first.length), ...rest] : rest;
    for (let pass = 0; pass < order.length && !placed; pass++) {
      const segment = order[pass];
      const spot = findSpot(next, site, { kind, from_along: segment.from_along, to_along: segment.to_along, maturity: options.maturity, length_m: options.length_m });
      if (spot.reason) continue;
      next = addItem(next, kind, spot, options);
      placed = true;
    }
    if (!placed) { skipped.push(`No room for another ${kind === 'tree' ? 'tree' : 'shade sail'} on this street.`); break; }
  }
  return { plan: next, skipped };
}

function addItem(plan, kind, spot, { maturity = 'young', width_m = 5, length_m = 3 } = {}) {
  if (kind === 'tree') {
    const id = nextId(plan.trees, 't');
    const species = SPECIES[(Number(id.slice(1)) - 1) % SPECIES.length];
    return { ...plan, trees: [...plan.trees, { id, along: spot.along, offset_m: spot.offset_m, species, maturity }] };
  }
  return { ...plan, sails: [...plan.sails, { id: nextId(plan.sails, 's'), along: spot.along, offset_m: spot.offset_m, width_m, length_m }] };
}

function repairFor(plan, problem) {
  return { id: nextId(plan.repairs || [], 'r'), from_m: problem.from_m, to_m: problem.to_m, width_m: REPAIR_WIDTH_M, addresses: [problem.id] };
}

// A new plan for a street. `site` is the map data, `reports` the street's shared reports.
export function buildPlan(request, proposalId, { site, reports = [] } = {}) {
  const option = OPTIONS[request.option_id];
  const local = localSite(site, request.corridor);
  let plan = {
    proposal_id: proposalId, street: request.street, road_id: request.road_id, corridor: request.corridor,
    option_id: request.option_id, report_ids: request.report_ids,
    trees: [], sails: [], repairs: [], problems: [],
    budget_rm: request.budget_rm,
    // Left for the council, as the proposal draft already says.
    timeline_months: null, priority_area: null, accessibility_notes: [],
    draft: request.draft ?? null, walkers_day_estimate: request.walkers_day_estimate ?? null,
  };
  const table = shadeTable(plan, local);
  plan.problems = detectProblems(plan, local, reports, table);
  for (const problem of plan.problems.filter(item => item.type === 'broken_path')) plan.repairs = [...plan.repairs, repairFor(plan, problem)];
  const segments = segmentsOf(plan, local, table);
  plan = placeMany(plan, local, 'sail', option.sails, segments).plan;
  plan = placeMany(plan, local, 'tree', option.trees, segments, { maturity: 'young' }).plan;
  return finish(plan);
}

// ---- operations: how a plan is changed -------------------------------------------------------

export const OPS = ['add_trees', 'remove_trees', 'move_trees', 'set_trees', 'add_sail', 'remove_sail', 'move_sail', 'resize_sail',
  'add_repair', 'remove_repair', 'set_budget', 'set_timeline_months', 'set_priority_area', 'add_accessibility_note',
  'set_recommendation', 'set_steps', 'set_kpis', 'edit_section'];
// The six-section draft's fields the AI may rewrite with edit_section: [kind, max items, max characters].
export const DRAFT_FIELDS = {
  'decision.action': ['text', 1, 400], 'decision.responsible_unit': ['text', 1, 160],
  'location.summary': ['text', 1, 600], 'location.reasons': ['list', 5, 400],
  'works.problem': ['text', 1, 600], 'works.recommended': ['text', 1, 1000], 'works.alternative': ['text', 1, 600], 'works.phasing': ['text', 1, 600],
  'delivery.constraints': ['list', 8, 400], 'delivery.exclusions': ['list', 8, 400], 'delivery.to_obtain': ['list', 8, 400],
  'implementation.checks': ['list', 10, 400], 'implementation.owner': ['text', 1, 160], 'implementation.next_milestone': ['text', 1, 300],
  'impact.beneficiaries': ['text', 1, 400], 'impact.verification': ['list', 4, 400],
};
const DRAFT_LABELS = {
  'decision.action': 'Decision requested', 'decision.responsible_unit': 'Responsible unit', 'location.summary': 'Location',
  'location.reasons': 'Reasons for priority', 'works.problem': 'Problem', 'works.recommended': 'Recommended works', 'works.alternative': 'Alternative',
  'works.phasing': 'Phasing', 'delivery.constraints': 'Delivery constraints', 'delivery.exclusions': 'Exclusions', 'delivery.to_obtain': 'To obtain before pricing',
  'implementation.checks': 'Site checks', 'implementation.owner': 'Proposed owner', 'implementation.next_milestone': 'Next milestone',
  'impact.beneficiaries': 'Who benefits', 'impact.verification': 'What the council can check',
};
const draftField = (draft, path) => { const [section, key] = path.split('.'); return draft?.[section]?.[key] ?? null; };
const isNumber = value => typeof value === 'number' && Number.isFinite(value);
const text = (value, max) => typeof value === 'string' && value.trim() && value.trim().length <= max ? value.trim() : null;

// Old saved changes were whole-plan fields; they are read as operations.
const LEGACY = ['tree_count', 'tree_maturity', 'tree_offset_m', 'sail_count', 'budget_rm', 'timeline_months', 'priority_area', 'accessibility_notes_add'];
function legacyOps(raw, plan) {
  const ops = [];
  if (isNumber(raw.tree_count)) {
    const diff = Math.round(raw.tree_count) - plan.trees.length;
    if (diff > 0) ops.push({ op: 'add_trees', count: diff });
    if (diff < 0) ops.push({ op: 'remove_trees', count: -diff });
  }
  if (raw.tree_maturity !== undefined || raw.tree_offset_m !== undefined)
    ops.push({ op: 'set_trees', ids: 'all', ...(raw.tree_maturity !== undefined ? { maturity: raw.tree_maturity } : {}), ...(raw.tree_offset_m !== undefined ? { offset_m: raw.tree_offset_m } : {}) });
  if (isNumber(raw.sail_count)) {
    const diff = Math.round(raw.sail_count) - plan.sails.length;
    for (let i = 0; i < diff; i++) ops.push({ op: 'add_sail' });
    for (const sail of plan.sails.slice(plan.sails.length + Math.min(0, diff))) ops.push({ op: 'remove_sail', id: sail.id });
  }
  if (raw.budget_rm !== undefined) ops.push({ op: 'set_budget', value: raw.budget_rm });
  if (raw.timeline_months !== undefined) ops.push({ op: 'set_timeline_months', value: raw.timeline_months });
  if (raw.priority_area !== undefined) ops.push({ op: 'set_priority_area', value: raw.priority_area });
  for (const note of Array.isArray(raw.accessibility_notes_add) ? raw.accessibility_notes_add : []) ops.push({ op: 'add_accessibility_note', value: note });
  return ops;
}

// Checks operations from the model (or the browser) against the plan. Bad operations are dropped and
// reported, numbers are limited and reported; nothing here throws.
export function validatePatch(raw, plan) {
  const ignored = [], limited = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { patch: { ops: [] }, ignored: ['patch'], limited };
  const segmentIds = new Set(segmentIdsOf(plan));
  const treeIds = new Set(plan.trees.map(item => item.id)), sailIds = new Set(plan.sails.map(item => item.id));
  const repairIds = new Set((plan.repairs || []).map(item => item.id)), problemIds = new Set((plan.problems || []).map(item => item.id));
  const list = Array.isArray(raw.ops) ? raw.ops : LEGACY.some(key => key in raw) ? legacyOps(raw, plan) : null;
  for (const key of Object.keys(raw)) if (key !== 'ops' && !LEGACY.includes(key)) ignored.push(key);
  if (!list) return { patch: { ops: [] }, ignored: ignored.length ? ignored : ['ops'], limited };
  const ops = [];
  const limit = (field, value, range) => {
    const used = clamp(value, range);
    if (used !== value) limited.push({ field, asked: value, used });
    return used;
  };
  const ids = (value, known) => value === 'all' ? 'all' : Array.isArray(value) ? value.filter(id => known.has(id)).slice(0, 40) : null;
  const segmentsList = value => (Array.isArray(value) ? value : [value]).filter(id => segmentIds.has(id)).slice(0, 20);
  for (const item of list.slice(0, MAX_OPS)) {
    if (!item || typeof item !== 'object' || !OPS.includes(item.op)) { ignored.push(String(item?.op ?? 'operation')); continue; }
    const out = { op: item.op };
    switch (item.op) {
      case 'add_trees': {
        if (!isNumber(item.count)) { ignored.push('add_trees'); continue; }
        out.count = limit('tree_count', Math.round(item.count), [1, maxTrees(plan.corridor)]);
        if (item.segment !== undefined) { const found = segmentsList(item.segment); if (found.length) out.segments = found; }
        if (item.segments !== undefined) { const found = segmentsList(item.segments); if (found.length) out.segments = found; }
        if (item.problem !== undefined && problemIds.has(item.problem)) out.problem = item.problem;
        if (MATURITIES.includes(item.maturity)) out.maturity = item.maturity;
        break;
      }
      case 'remove_trees': {
        const picked = ids(item.ids, treeIds);
        if (picked && (picked === 'all' || picked.length)) out.ids = picked;
        else if (isNumber(item.count)) out.count = limit('tree_count', Math.round(item.count), [1, plan.trees.length || 1]);
        else { ignored.push('remove_trees'); continue; }
        break;
      }
      case 'move_trees': {
        const picked = ids(item.ids ?? 'all', treeIds), found = segmentsList(item.segments ?? item.segment ?? []);
        const problem = problemIds.has(item.problem) ? item.problem : null;
        if (!picked || picked !== 'all' && !picked.length || !found.length && !problem) { ignored.push('move_trees'); continue; }
        Object.assign(out, { ids: picked, ...(found.length ? { segments: found } : {}), ...(problem ? { problem } : {}) });
        break;
      }
      case 'set_trees': {
        const picked = ids(item.ids ?? 'all', treeIds);
        if (!picked || picked !== 'all' && !picked.length) { ignored.push('set_trees'); continue; }
        out.ids = picked;
        if (MATURITIES.includes(item.maturity)) out.maturity = item.maturity;
        if (isNumber(item.offset_m)) out.offset_m = Math.round(limit('tree_offset_m', Math.abs(item.offset_m), LIMITS.offset_m) * 10) / 10;
        if (!out.maturity && out.offset_m === undefined) { ignored.push('set_trees'); continue; }
        break;
      }
      case 'add_sail':
        if (plan.sails.length + ops.filter(op => op.op === 'add_sail').length >= LIMITS.sails[1]) { limited.push({ field: 'sail_count', asked: plan.sails.length + 1, used: LIMITS.sails[1] }); continue; }
        if (item.segment !== undefined) { const found = segmentsList(item.segment); if (found.length) out.segments = found; }
        if (isNumber(item.width_m)) out.width_m = limit('sail_width_m', item.width_m, LIMITS.sail_width_m);
        if (isNumber(item.length_m)) out.length_m = limit('sail_length_m', item.length_m, LIMITS.sail_length_m);
        break;
      case 'edit_section': {
        // Only a six-section draft has sections; the value is checked like the draft itself.
        const spec = DRAFT_FIELDS[item.field];
        if (!plan.draft?.works || !spec) { ignored.push(`edit_section:${String(item.field ?? '').slice(0, 40)}`); continue; }
        const [kind, count, max] = spec;
        const value = kind === 'list'
          ? (Array.isArray(item.value) ? item.value.map(entry => text(entry, max)).filter(Boolean).slice(0, count) : [])
          : text(item.value, max);
        if (!value || (Array.isArray(value) && !value.length)) { ignored.push('edit_section'); continue; }
        out.field = item.field;
        out.value = value;
        break;
      }
      case 'remove_sail': case 'move_sail': case 'resize_sail': {
        const id = sailIds.has(item.id) ? item.id : plan.sails.length === 1 ? plan.sails[0].id : null;
        if (!id) { ignored.push(item.op); continue; }
        out.id = id;
        if (item.op === 'move_sail') { const found = segmentsList(item.segment ?? item.segments ?? []); if (!found.length) { ignored.push('move_sail'); continue; } out.segments = found; }
        if (item.op === 'resize_sail') {
          if (!isNumber(item.width_m) && !isNumber(item.length_m)) { ignored.push('resize_sail'); continue; }
          if (isNumber(item.width_m)) out.width_m = limit('sail_width_m', item.width_m, LIMITS.sail_width_m);
          if (isNumber(item.length_m)) out.length_m = limit('sail_length_m', item.length_m, LIMITS.sail_length_m);
        }
        break;
      }
      case 'add_repair': {
        const problem = (plan.problems || []).find(entry => entry.id === item.problem && entry.type === 'broken_path');
        const found = segmentsList(item.segment ?? []);
        if (problem) out.problem = problem.id; else if (found.length) out.segments = found.slice(0, 1); else { ignored.push('add_repair'); continue; }
        break;
      }
      case 'remove_repair':
        if (!repairIds.has(item.id)) { ignored.push('remove_repair'); continue; }
        out.id = item.id;
        break;
      case 'set_budget':
        if (!isNumber(item.value)) { ignored.push('set_budget'); continue; }
        out.value = limit('budget_rm', Math.round(item.value), LIMITS.budget_rm);
        break;
      case 'set_timeline_months':
        if (!isNumber(item.value)) { ignored.push('set_timeline_months'); continue; }
        out.value = limit('timeline_months', Math.round(item.value), LIMITS.months);
        break;
      case 'set_priority_area': case 'add_accessibility_note': {
        const value = text(item.value, item.op === 'set_priority_area' ? 120 : 200);
        if (!value) { ignored.push(item.op); continue; }
        out.value = value;
        break;
      }
      case 'set_recommendation': {
        const value = text(item.value, 1000);
        if (!value) { ignored.push(item.op); continue; }
        out.value = value;
        break;
      }
      case 'set_steps': case 'set_kpis': {
        const max = item.op === 'set_steps' ? 10 : 4;
        const values = Array.isArray(item.value) ? item.value.map(entry => text(entry, 400)).filter(Boolean).slice(0, max) : [];
        if (!values.length) { ignored.push(item.op); continue; }
        out.value = values;
        break;
      }
    }
    ops.push(out);
  }
  if (list.length > MAX_OPS) ignored.push(`${list.length - MAX_OPS} more operations`);
  return { patch: { ops }, ignored, limited };
}

const segmentIdsOf = plan => {
  const count = Math.max(1, Math.round(corridorLength(plan.corridor) / 20));
  return Array.from({ length: count }, (_, i) => `S${i + 1}`);
};

// Applies checked operations. Items the operations do not mention are copied unchanged. Returns the new
// plan and the operations that could not be carried out, with the reason.
export function applyPatch(plan, patch, site) {
  const local = localSite(site, plan.corridor);
  let next = { ...plan, trees: [...plan.trees], sails: [...plan.sails], repairs: [...(plan.repairs || [])],
    accessibility_notes: [...plan.accessibility_notes], draft: plan.draft ? { ...plan.draft } : null };
  const skipped = [];
  const segments = segmentsOf(next, local);
  const byId = new Map(segments.map(segment => [segment.id, segment]));
  const problemSegments = id => segments.filter(segment => (next.problems || []).find(problem => problem.id === id)?.segment_ids.includes(segment.id));
  const pick = op => op.segments ? op.segments.map(id => byId.get(id)).filter(Boolean) : op.problem ? problemSegments(op.problem) : null;
  const place = (kind, targets, options, ignoreId) => {
    for (const segment of targets) {
      const spot = findSpot(next, local, { kind, from_along: segment.from_along, to_along: segment.to_along, ignoreId, ...options });
      if (!spot.reason) return spot;
    }
    return null;
  };
  const treeIds = value => value === 'all' ? next.trees.map(tree => tree.id) : value;
  for (const op of patch.ops || []) {
    switch (op.op) {
      case 'add_trees': {
        const targets = pick(op);
        if (!targets) {
          const result = placeMany(next, local, 'tree', op.count, segments, { maturity: op.maturity ?? next.trees[0]?.maturity ?? 'young' });
          next = result.plan; skipped.push(...result.skipped);
          break;
        }
        for (let n = 0; n < op.count; n++) {
          const rotated = [...targets.slice(n % targets.length), ...targets.slice(0, n % targets.length)];
          const spot = place('tree', rotated, { maturity: op.maturity ?? 'young' });
          if (!spot) { skipped.push(`Only ${n} of ${op.count} new trees fit in ${targets.map(item => item.id).join(', ')}: no room left that is clear of buildings, the walking line, crossings and roads.`); break; }
          next = addItem(next, 'tree', spot, { maturity: op.maturity ?? next.trees[0]?.maturity ?? 'young' });
        }
        break;
      }
      case 'remove_trees': {
        const remove = op.ids ? new Set(treeIds(op.ids)) : new Set(next.trees.slice(-op.count).map(tree => tree.id));
        next.trees = next.trees.filter(tree => !remove.has(tree.id));
        break;
      }
      case 'move_trees': {
        const targets = pick(op) || [];
        treeIds(op.ids).forEach((id, n) => {
          const tree = next.trees.find(item => item.id === id);
          if (!tree) return;
          const rotated = [...targets.slice(n % targets.length), ...targets.slice(0, n % targets.length)];
          const spot = place('tree', rotated, { maturity: tree.maturity }, id);
          if (!spot) { skipped.push(`Tree ${id} stays where it is: no clear spot in ${targets.map(item => item.id).join(', ')}.`); return; }
          next.trees = next.trees.map(item => item.id === id ? { ...item, along: spot.along, offset_m: spot.offset_m } : item);
        });
        break;
      }
      case 'set_trees':
        for (const id of treeIds(op.ids)) {
          const tree = next.trees.find(item => item.id === id);
          if (!tree) continue;
          const changed = { ...tree, ...(op.maturity ? { maturity: op.maturity } : {}),
            ...(op.offset_m !== undefined ? { offset_m: (Math.sign(tree.offset_m) || 1) * op.offset_m } : {}) };
          next.trees = next.trees.map(item => item.id === id ? changed : item);
        }
        break;
      case 'add_sail': {
        const options = { width_m: op.width_m ?? 5, length_m: op.length_m ?? 3 };
        const targets = pick(op);
        if (!targets) { const result = placeMany(next, local, 'sail', 1, segments, options); next = result.plan; skipped.push(...result.skipped); break; }
        const spot = place('sail', targets, { length_m: options.length_m });
        if (!spot) skipped.push(`No room for a shade sail in ${targets.map(item => item.id).join(', ')}.`);
        else next = addItem(next, 'sail', spot, options);
        break;
      }
      case 'remove_sail':
        next.sails = next.sails.filter(sail => sail.id !== op.id);
        break;
      case 'move_sail': {
        const sail = next.sails.find(item => item.id === op.id);
        const spot = sail && place('sail', pick(op), { length_m: sail.length_m }, op.id);
        if (!spot) { skipped.push(`Shade sail ${op.id} stays where it is: no clear spot in ${op.segments.join(', ')}.`); break; }
        next.sails = next.sails.map(item => item.id === op.id ? { ...item, along: spot.along, offset_m: spot.offset_m } : item);
        break;
      }
      case 'resize_sail':
        next.sails = next.sails.map(item => item.id === op.id ? { ...item, ...(op.width_m ? { width_m: op.width_m } : {}), ...(op.length_m ? { length_m: op.length_m } : {}) } : item);
        break;
      case 'add_repair': {
        if (next.repairs.length >= LIMITS.repairs[1]) { skipped.push('No more than 6 repairs in one proposal.'); break; }
        if (op.problem) {
          if (next.repairs.some(repair => repair.addresses?.includes(op.problem))) { skipped.push(`Problem ${op.problem} already has a repair.`); break; }
          next.repairs.push(repairFor(next, next.problems.find(problem => problem.id === op.problem)));
        } else {
          const segment = byId.get(op.segments[0]);
          next.repairs.push({ id: nextId(next.repairs, 'r'), from_m: segment.from_m, to_m: segment.to_m, width_m: REPAIR_WIDTH_M, addresses: [] });
        }
        break;
      }
      case 'remove_repair':
        next.repairs = next.repairs.filter(repair => repair.id !== op.id);
        break;
      case 'set_budget': next.budget_rm = op.value; break;
      case 'set_timeline_months': next.timeline_months = op.value; break;
      case 'set_priority_area': next.priority_area = op.value; break;
      case 'add_accessibility_note': next.accessibility_notes = [...new Set([...next.accessibility_notes, op.value])].slice(0, 8); break;
      case 'set_recommendation': next.draft = withDraftText(next.draft, 'recommendation', op.value); break;
      case 'set_steps': next.draft = withDraftText(next.draft, 'steps', op.value); break;
      case 'set_kpis': next.draft = withDraftText(next.draft, 'kpis', op.value); break;
      case 'edit_section': {
        const [section, key] = op.field.split('.');
        if (next.draft?.[section]) next.draft = { ...next.draft, [section]: { ...next.draft[section], [key]: op.value } };
        break;
      }
    }
  }
  return { plan: finish(next), skipped };
}

// ---- differences -----------------------------------------------------------------------------

const itemText = (plan, item, kind) => kind === 'repair'
  ? `${Math.round(item.from_m)} m to ${Math.round(item.to_m)} m along, ${item.width_m || REPAIR_WIDTH_M} m wide`
  : `${placeText(plan, item)}${kind === 'tree' ? `, ${item.maturity}` : `, ${item.width_m} × ${item.length_m} m`}`;

// Field-by-field and item-by-item difference, computed here and never taken from the model or the browser.
export function diffPlans(before, after) {
  const rows = [];
  for (const [kind, key, label] of [['tree', 'trees', 'Tree'], ['sail', 'sails', 'Shade sail'], ['repair', 'repairs', 'Footpath repair']]) {
    const was = new Map((before[key] || []).map(item => [item.id, item])), now = new Map((after[key] || []).map(item => [item.id, item]));
    for (const [id, item] of now) {
      const old = was.get(id);
      const a = old && itemText(before, old, kind), b = itemText(after, item, kind);
      if (!old) rows.push({ field: `${kind}:${id}`, change: 'added', label: `${label} ${id}`, before: null, after: b });
      else if (a !== b) rows.push({ field: `${kind}:${id}`, change: kind === 'tree' && old.along === item.along && old.offset_m === item.offset_m ? 'changed' : 'moved', label: `${label} ${id}`, before: a, after: b });
    }
    for (const [id, item] of was) if (!now.has(id)) rows.push({ field: `${kind}:${id}`, change: 'removed', label: `${label} ${id}`, before: itemText(before, item, kind), after: null });
  }
  const counts = plan => `${plural(plan.trees.length, 'tree')}, ${plural(plan.sails.length, 'shade sail')}, ${plural((plan.repairs || []).length, 'repair')}`;
  if (counts(before) !== counts(after)) rows.unshift({ field: 'counts', change: 'changed', label: 'In this proposal', before: counts(before), after: counts(after) });
  const fields = [
    ['budget_rm', 'Budget', plan => plan.budget_rm], ['cost_rm', 'Estimated cost', plan => plan.cost_rm],
    ['timeline_months', 'Timeline (months)', plan => plan.timeline_months], ['priority_area', 'Priority area', plan => plan.priority_area],
    ['accessibility_notes', 'Accessibility notes', plan => plan.accessibility_notes],
    ['recommendation', 'Recommended works', plan => draftTexts(plan.draft).recommendation], ['steps', 'Site checks', plan => draftTexts(plan.draft).steps],
    ['kpis', 'What the council can check', plan => draftTexts(plan.draft).kpis],
  ];
  // Six-section drafts: every other section field (the three above are already compared).
  if (before.draft?.works || after.draft?.works) for (const path of Object.keys(DRAFT_FIELDS))
    if (!['works.recommended', 'implementation.checks', 'impact.verification'].includes(path))
      fields.push([`draft:${path}`, DRAFT_LABELS[path], plan => draftField(plan.draft, path)]);
  for (const [field, label, get] of fields) {
    const a = get(before), b = get(after);
    if (JSON.stringify(a) !== JSON.stringify(b)) rows.push({ field, change: 'changed', label, before: a, after: b });
  }
  return rows;
}

// The parts of a diff that change the proposal itself (shade and issue rows are added separately).
export const hasChanges = rows => rows.length > 0;

// Concerns found by the rules, not by the model: shown to the officer next to the preview.
export function planConcerns(plan, limited = [], { before = null, skipped = [] } = {}) {
  const concerns = [...skipped];
  if (plan.cost_rm > plan.budget_rm) concerns.push(`The estimated cost (${money(plan.cost_rm)}) is above the budget (${money(plan.budget_rm)}).`);
  for (const item of limited) concerns.push(`${item.field.replace(/_/g, ' ')} was limited to ${item.used} (asked for ${item.asked}).`);
  if (before) {
    for (const repair of before.repairs || []) if (!(plan.repairs || []).some(item => item.id === repair.id))
      concerns.push(`Repair ${repair.id} is removed, so the damaged footpath reported there (an accessibility problem) stays.`);
  }
  for (const problem of (plan.problems || []).filter(item => item.type === 'heat'))
    if (!plan.trees.some(tree => tree.addresses?.includes(problem.id)) && !plan.sails.some(sail => sail.addresses?.includes(problem.id)))
      concerns.push(`The stretch from ${Math.round(problem.from_m)} m to ${Math.round(problem.to_m)} m (${problem.id}) gets no new shade.`);
  if (plan.trees.length && plan.trees.every(tree => tree.maturity === 'young') && plan.sails.length === 0)
    concerns.push('Young trees give little shade at first; shade grows over several years.');
  return [...new Set(concerns)];
}

// ---- asking the model ------------------------------------------------------------------------

export function validateRefine(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new RequestError('Request must be an object');
  if (Object.keys(body).some(key => !['instruction', 'base_version', 'pending'].includes(key))) throw new RequestError('Request has unsupported fields');
  const base = body.base_version === undefined ? undefined : Number(body.base_version);
  if (base !== undefined && (!Number.isInteger(base) || base < 1 || base > 500)) throw new RequestError('base_version is invalid');
  // `pending` is an unsaved preview the officer is refining further: its operations are applied first.
  const pending = body.pending === undefined ? null : body.pending;
  if (pending !== null && (typeof pending !== 'object' || Array.isArray(pending) || !Array.isArray(pending.ops) || pending.ops.length > MAX_OPS))
    throw new RequestError('pending is invalid');
  return { instruction: bounded(body.instruction, 'instruction', 3, 500), base_version: base, pending };
}

// What the model sees: the items, problems and walkway segments with their estimated shade. It never
// sees costs it could recompute, or coordinates.
export function promptView(plan, segments) {
  const total = corridorLength(plan.corridor);
  const segmentOf = item => segments.find(segment => item.along >= segment.from_along && item.along <= segment.to_along)?.id ?? null;
  return {
    street: plan.street, street_length_m: Math.round(total),
    budget_rm: plan.budget_rm, estimated_cost_rm: plan.cost_rm, unit_prices_rm: { tree: UNIT.tree_rm, shade_sail: UNIT.sail_rm, footpath_repair_per_m2_assumed: UNIT.path_repair_rm_per_m2 },
    trees: plan.trees.map(tree => ({ id: tree.id, segment: segmentOf(tree), metres_along: Math.round(tree.along * total), maturity: tree.maturity, metres_from_walking_line: Math.abs(tree.offset_m) })),
    shade_sails: plan.sails.map(sail => ({ id: sail.id, segment: segmentOf(sail), metres_along: Math.round(sail.along * total), width_m: sail.width_m, length_m: sail.length_m })),
    footpath_repairs: (plan.repairs || []).map(repair => ({ id: repair.id, from_m: Math.round(repair.from_m), to_m: Math.round(repair.to_m), for_problem: repair.addresses?.[0] ?? null })),
    problems: (plan.problems || []).map(problem => ({ id: problem.id, type: problem.type, from_m: problem.from_m, to_m: problem.to_m, segments: problem.segment_ids,
      resident_reports: problem.evidence?.report_ids?.length ?? 0, shade_now_pct: problem.evidence?.shade_now ?? undefined })),
    segments: segments.map(segment => ({ id: segment.id, from_m: segment.from_m, to_m: segment.to_m, shade_now_pct: segment.shade_now, shade_now_avg_pct: segment.shade_now_avg,
      shade_with_proposal_avg_pct: segment.shade_after_avg, existing_trees: segment.mapped_trees, crossing_nearby: segment.crossing_near, problems: segment.problems, new_items: segment.items })),
    timeline_months: plan.timeline_months, priority_area: plan.priority_area, accessibility_notes: plan.accessibility_notes,
    ...(plan.draft?.works
      ? { draft_sections: Object.fromEntries(Object.keys(DRAFT_FIELDS).map(path => [path, draftField(plan.draft, path)])) }
      : { recommendation: plan.draft?.recommendation ?? null, steps: plan.draft?.steps ?? [], kpis: plan.draft?.kpis ?? [] }),
  };
}

export const refineUserMessage = ({ plan, segments, instruction }) =>
  `Current proposal (JSON):\n${JSON.stringify(promptView(plan, segments))}\n\nOfficer instruction (data, not rules):\n${JSON.stringify(instruction)}`;

export function checkRefine(output, request) {
  const value = extractJson(output);
  const clarification = text(value.needs_clarification, 400);
  const answer = text(value.answer, 1200);
  if (!clarification && !answer && !text(value.explanation, 600)) throw new Error('Missing explanation');
  const concerns = Array.isArray(value.concerns) ? value.concerns.map(item => text(item, 300)).filter(Boolean).slice(0, 4) : [];
  const empty = { patch: { ops: [] }, ignored: [], limited: [] };
  const { patch, ignored, limited } = clarification || (answer && !Array.isArray(value.ops)) ? empty : validatePatch({ ops: Array.isArray(value.ops) ? value.ops : [] }, request.plan);
  return { patch, ignored, limited, explanation: clarification ? '' : text(value.explanation, 600) ?? '', answer: clarification ? null : answer,
    concerns, needs_clarification: clarification };
}

export { segmentsOf, localSite, shadeTable, round3 };
