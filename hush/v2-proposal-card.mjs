// The "AI draft for council review" card. The draft is saved as the street's shared proposal, and the card
// always shows the saved version: problems and fixes, what changes after, steps and KPIs, and an
// "Ask for changes" conversation. A change is a preview until it is accepted; only accepted changes
// become a new version, and only saved versions open in 3D.
import { StaffCodeNeeded, getOfficerName, setOfficerName, setStaffCode, staffRequest } from './v2-staff.mjs';
import { explainProblems, benefitsOf } from './v2-site.mjs';
import { STATUS_LABELS } from './v2-proposal.mjs';

const money = value => `RM${Math.round(Number(value)).toLocaleString('en-MY')}`;
const node = (tag, className, text) => {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
};
const button = (label, action, className = '') => {
  const element = node('button', className, label);
  element.type = 'button';
  element.addEventListener('click', action);
  return element;
};

export const CHANGE_EXAMPLES = [
  'Move the trees to the stretch with least shade',
  'Replace the shade sail with trees',
  'Add two trees near the crossing',
  'Keep within RM5,000 without removing the path repair',
  'Add a delivery constraint: work only outside school hours',
  'Why was this location chosen?',
];
export const viewerLink = (id, version) => `./map-3d.html?proposal=${encodeURIComponent(id)}&version=${version}`;
const encoded = id => encodeURIComponent(id);

// The street line sent with the proposal: inside the pilot area, at most 300 points.
export function proposalCorridor(road) {
  const inside = road.coordinates.filter(([lng, lat]) => lng >= 101.6775 && lng <= 101.6955 && lat >= 3.1215 && lat <= 3.1405);
  const step = Math.max(1, Math.ceil(inside.length / 300));
  return inside.filter((_, index) => index % step === 0 || index === inside.length - 1);
}

// People walking the street from 8:00 to 17:00: the sum of the planner's hourly walker estimate.
export function walkersDay(walkersAt) {
  let total = 0;
  for (let hour = 8; hour <= 17; hour++) total += Number(walkersAt(hour)) || 0;
  return Math.round(total);
}

const SECTION_KEYS = ['decision', 'location', 'works', 'delivery', 'implementation', 'impact'];
// Draft result → the proposal request. The selected plan (A, B or C) sets the items; positions are chosen by code.
// inputs (how Hush knows each input) come from the planner, not from the AI.
export function draftRequest(road, draft, budget, walkers, inputs) {
  const fitting = (draft.options || []).filter(option => option.fits_budget).sort((a, b) => b.cost_rm - a.cost_rm)[0];
  const optionId = ['a', 'b', 'c'].includes(draft.recommended_option) ? draft.recommended_option : fitting?.id ?? 'a';
  const base = { street: road.name, road_id: String(road.id), corridor: proposalCorridor(road), option_id: optionId, budget_rm: budget,
    walkers_day_estimate: walkers };
  if (draft.works) return { ...base, draft: { ...Object.fromEntries(SECTION_KEYS.map(key => [key, draft[key]])),
    ...(draft.warnings?.length ? { warnings: draft.warnings.slice(0, 5) } : {}),
    ...(inputs?.length ? { inputs: inputs.map(({ name, status }) => ({ name, status })) } : {}), recommended_option: optionId } };
  return {
    ...base,
    draft: { why: draft.why, recommendation: draft.recommendation, steps: draft.steps, kpis: draft.kpis,
      ...(draft.warnings?.length ? { warnings: draft.warnings.slice(0, 5) } : {}),
      options: (draft.options || []).map(option => ({ id: option.id, label: option.label, title: option.title, assessment: option.assessment })),
      recommended_option: optionId },
  };
}

export async function saveDraft(road, draft, budget, walkers, inputs) {
  return staffRequest('/api/proposals', { method: 'POST', body: draftRequest(road, draft, budget, walkers, inputs) });
}

// The street's proposal and its newest version, or null when there is none.
export async function loadStreetProposal(streetName) {
  const { proposals } = await staffRequest(`/api/proposals?street=${encodeURIComponent(streetName)}`);
  if (!proposals.length) return null;
  const latest = await staffRequest(`/api/proposals/${encoded(proposals[0].id)}?version=${proposals[0].current_version}`);
  return { proposal: latest.proposal, version: latest.selected };
}

// How a value from the change table is shown.
export function changeValue(field, value) {
  if (value === null || value === undefined || (Array.isArray(value) && !value.length)) return '—';
  if (field === 'budget_rm' || field === 'cost_rm') return money(value);
  if (Array.isArray(value)) return value.join('; ');
  return String(value);
}
const CHANGE_WORDS = { added: 'Added', removed: 'Removed', moved: 'Moved', changed: 'Changed' };
export const changeLabel = row => row.change && row.field.includes(':') && !row.field.startsWith('issue:') ? `${CHANGE_WORDS[row.change]}: ${row.label}` : row.label;

function problemTables(plan, site) {
  const wrap = node('div', 'proposal-problems');
  const tables = explainProblems(plan, site);
  if (!tables.length) { wrap.append(node('p', 'workspace-muted', 'No low-shade stretch or damaged footpath was found on this street.')); return wrap; }
  for (const item of tables) {
    const table = node('table', 'proposal-problem');
    table.append(Object.assign(node('caption', '', `${item.problem_id} · ${item.rows.problem}`)));
    for (const [key, label] of [['problem', 'Problem identified'], ['location', 'Location'], ['impact', 'Impact'], ['solution', 'Proposed solution'],
      ['how', 'How it fixes the problem'], ['outcome', 'Expected outcome']]) {
      const row = node('tr');
      row.append(node('th', '', label), node('td', '', item.rows[key]));
      table.append(row);
    }
    wrap.append(table);
  }
  return wrap;
}

function benefitList(plan, site) {
  const list = node('dl', 'proposal-benefits');
  for (const line of benefitsOf(plan, site, 12)) {
    const item = node('div');
    item.append(node('dt', '', line.label), node('dd', '', line.value), node('dd', 'proposal-basis', line.basis));
    list.append(item);
  }
  return list;
}

function changeTable(rows) {
  const table = node('table', 'proposal-diff');
  const head = node('tr');
  head.append(node('th', '', 'Change'), node('th', '', 'Now'), node('th', '', 'After'));
  table.append(head);
  for (const change of rows) {
    const row = node('tr', `is-changed is-${change.change || 'changed'}`);
    row.append(node('th', '', changeLabel(change)), node('td', '', changeValue(change.field, change.before)), node('td', '', changeValue(change.field, change.after)));
    table.append(row);
  }
  return table;
}

// One numbered section of the six-section council proposal.
function numbered(number, title, ...children) {
  const box = node('section', 'proposal-section');
  const head = node('h4');
  head.append(node('span', '', String(number)), document.createTextNode(title));
  box.append(head, ...children.filter(Boolean));
  return box;
}
const field = (label, value) => {
  if (!value) return null;
  const p = node('p');
  p.append(node('b', '', `${label}: `), document.createTextNode(value));
  return p;
};
const bullets = (items, title) => {
  if (!items?.length) return null;
  const wrap = node('div');
  if (title) wrap.append(node('h5', '', title));
  const list = node('ul');
  for (const item of items) list.append(node('li', '', item));
  wrap.append(list);
  return wrap;
};
function inputList(inputs) {
  if (!inputs?.length) return null;
  const wrap = node('div');
  wrap.append(node('h5', '', 'Inputs'));
  const list = node('ul', 'proposal-inputs');
  for (const input of inputs) {
    const item = node('li');
    item.append(node('span', '', input.name), node('span', `proposal-badge is-${input.status}`, STATUS_LABELS[input.status] || input.status));
    list.append(item);
  }
  wrap.append(list);
  return wrap;
}
function costList(plan) {
  const items = node('ul', 'proposal-costs');
  for (const line of plan.cost_breakdown || []) items.append(node('li', '', `${line.item}: ${money(line.cost_rm)}`));
  items.append(node('li', 'proposal-total', `Estimated cost ${money(plan.cost_rm)} against a budget of ${money(plan.budget_rm)}`));
  return items;
}

// The browser's print dialog, where the officer chooses "Save as PDF". Prints the saved version only:
// the conversation and buttons are left out.
function printCard(card, proposal, version) {
  const target = document.getElementById('proposal-print');
  if (!target) return;
  const doc = node('article', 'proposal-print-doc');
  const header = node('header');
  header.append(node('p', '', 'Hush · Brickfields street proposal'), node('h1', '', proposal.street),
    node('p', '', `AI draft for council review · version ${version.version} · printed ${new Date().toLocaleString('en-MY')}`));
  const copy = card.cloneNode(true);
  copy.querySelectorAll('.proposal-chat, button, a, .street-ai-draft-head').forEach(element => element.remove());
  doc.append(header, ...copy.childNodes);
  target.replaceChildren(doc);
  window.print();
}

// state: { proposal, version } from the server. chats keep the conversation per proposal while the page is open.
const chats = new Map();

export function renderProposalCard(container, { proposal, version, site, budget, onSaved }) {
  const plan = version.plan;
  const draft = plan.draft || {};
  const chat = chats.get(proposal.id) || { messages: [], preview: null, busy: false, needsCode: false, text: '' };
  chats.set(proposal.id, chat);
  // Redraws with whatever this card shows last, so a redraw after saving never brings back the old version.
  container.proposalCard = { proposal, version, site, budget, onSaved };
  const rerender = () => renderProposalCard(container, container.proposalCard);

  const card = node('article', 'street-ai-draft');
  card.setAttribute('aria-label', 'AI draft for council review');
  const head = node('header', 'street-ai-draft-head');
  const status = proposal.published_version === version.version ? 'Published' : proposal.published_version ? `Draft · version ${proposal.published_version} is published` : 'Draft, not yet published';
  head.append(node('strong', '', 'Proposal draft'), node('small', '', `Version ${version.version} · ${status}`));
  card.append(head);
  if (draft.warnings?.length) {
    const checks = node('details', 'street-ai-warning');
    checks.setAttribute('role', 'note');
    checks.append(node('summary', '', 'Some details need checking before use'));
    for (const warning of draft.warnings) checks.append(node('p', '', warning));
    card.append(checks);
  }
  const section = title => card.append(node('h4', '', title));
  const actions = node('div', 'proposal-card-actions');
  const view = node('a', 'workspace-secondary proposal-link', `Open version ${version.version} in 3D`);
  view.href = viewerLink(proposal.id, version.version);
  actions.append(button('Save as PDF', () => printCard(card, proposal, version), 'workspace-secondary'), view);
  card.append(actions);
  if (draft.works) {
    // The six-section council proposal. Section 4's costs and the problem tables come from the saved plan.
    card.append(numbered(1, 'Decision requested', node('p', '', draft.decision.action), field('Responsible unit', draft.decision.responsible_unit || 'to be confirmed by council')),
      numbered(2, 'Location and priority', node('p', '', draft.location.summary), bullets(draft.location.reasons), inputList(draft.inputs)),
      numbered(3, 'Recommended works and alternative', field('Problem', draft.works.problem), field('Recommended', draft.works.recommended),
        field('Alternative', draft.works.alternative), field('Phasing', draft.works.phasing)),
      numbered(4, 'Preliminary cost and delivery constraints', costList(plan),
        ...(version.concerns || []).map(concern => node('p', 'proposal-concern', concern)),
        node('p', 'proposal-small', 'Allowances are Hush planning figures, not contractor quotations. The footpath repair rate is assumed.'),
        bullets(draft.delivery.constraints, 'Delivery constraints'), bullets(draft.delivery.exclusions, 'Exclusions'),
        bullets(draft.delivery.to_obtain, 'To obtain before pricing')));
    section('Problems and fixes');
    card.append(problemTables(plan, site));
    section('What changes after');
    card.append(benefitList(plan, site));
    card.append(numbered(5, 'Implementation and handover', bullets(draft.implementation.checks, 'Remaining site checks'),
        field('Proposed owner', draft.implementation.owner || 'to be confirmed by council'), field('Next milestone', draft.implementation.next_milestone)),
      numbered(6, 'Expected impact and verification', node('p', '', draft.impact.beneficiaries), bullets(draft.impact.verification, 'What the council can check')));
    card.append(askForChanges({ proposal, version, chat, rerender, onSaved }));
    card.append(node('p', 'street-ai-footnote', `Saved as version ${version.version}. Changes are proposals until the council publishes them. AI can be wrong: check every section before use.`));
    container.replaceChildren(card);
    return;
  }
  if (draft.why) { section('Why this street'); card.append(node('p', '', draft.why)); }
  if (draft.options?.length) {
    section(`Options against ${money(plan.budget_rm)}`);
    const options = node('ul', 'street-ai-options');
    for (const option of draft.options) {
      const item = node('li', option.id === draft.recommended_option ? 'is-recommended' : '');
      const top = node('div', 'street-ai-option-head');
      const fits = option.cost_rm <= plan.budget_rm;
      top.append(node('strong', '', `${option.label}: ${option.title}`),
        node('span', fits ? 'fits' : 'over', fits ? `${money(option.cost_rm)} · fits` : `${money(option.cost_rm)} · over by ${money(option.cost_rm - plan.budget_rm)}`));
      item.append(top, node('p', '', option.assessment));
      options.append(item);
    }
    card.append(options);
  }
  if (draft.recommendation) { section('Recommendation'); card.append(node('p', '', draft.recommendation)); }

  section('In this version');
  card.append(costList(plan));
  for (const concern of version.concerns || []) card.append(node('p', 'proposal-concern', concern));

  section('Problems and fixes');
  card.append(problemTables(plan, site));
  section('What changes after');
  card.append(benefitList(plan, site));

  if (draft.steps?.length) {
    section('Implementation steps');
    const steps = node('ol');
    for (const step of draft.steps) steps.append(node('li', '', step));
    card.append(steps);
  }
  if (draft.kpis?.length) {
    section('KPIs');
    const kpis = node('ol');
    for (const kpi of draft.kpis) kpis.append(node('li', '', kpi));
    card.append(kpis);
  }
  card.append(askForChanges({ proposal, version, chat, rerender, onSaved }));
  card.append(node('p', 'street-ai-footnote', `Saved as version ${version.version}. Changes are proposals until the council publishes them.`));
  container.replaceChildren(card);
}

function askForChanges({ proposal, version, chat, rerender, onSaved }) {
  // The chat layout from the six-section proposal: conversation, preview, then the message box.
  const box = node('section', 'proposal-chat');
  box.setAttribute('aria-label', 'Ask about this proposal or request a change');
  const brand = node('div', 'proposal-chat-brand');
  const mascot = node('img', 'proposal-chat-mascot');
  mascot.src = './assets/hush-ai-mascot.svg';
  mascot.alt = 'HUSH AI mascot';
  brand.append(mascot);
  const brandCopy = node('div', 'proposal-chat-brand-copy');
  brandCopy.append(node('strong', '', 'HUSH AI'), node('h4', '', 'Ask about this proposal or request a change'));
  brand.append(brandCopy);
  box.append(brand);
  const say = (role, text, extra = {}) => chat.messages.push({ role, text, ...extra });
  async function run(work) {
    chat.busy = true; rerender();
    try { await work(); }
    catch (error) {
      if (error instanceof StaffCodeNeeded) { chat.needsCode = true; say('note', 'Enter the staff access code to change proposals.'); }
      else say('note', error.message || 'Something went wrong. Please try again.');
    }
    chat.busy = false; rerender();
  }

  const log = node('ol', 'proposal-turns');
  log.setAttribute('aria-live', 'polite');
  const turn = (className, who, text) => {
    const item = node('li', `proposal-turn ${className}`);
    const content = node('div', 'proposal-turn-content');
    if (className.includes('is-assistant')) {
      const avatar = node('img', 'proposal-turn-mascot');
      avatar.src = './assets/hush-ai-mascot.svg';
      avatar.alt = '';
      item.append(avatar);
    }
    if (who) content.append(node('span', 'proposal-who', who));
    content.append(node('p', '', text));
    item.append(content);
    return item;
  };
  for (const message of chat.messages.slice(-8)) log.append(message.role === 'you' ? turn('is-officer', 'You', message.text)
    : message.role === 'reply' ? turn('is-assistant', 'HUSH AI', message.text) : turn('is-note', '', message.text));
  if (chat.busy) log.append(turn('is-assistant', 'HUSH AI', 'Reviewing your requested changes…'));
  if (log.childNodes.length) box.append(log);

  if (chat.preview) {
    const preview = chat.preview;
    const card = node('section', 'proposal-preview');
    card.append(node('p', 'proposal-preview-title', 'Preview, not saved'));
    if (preview.explanation) card.append(node('p', '', preview.explanation));
    card.append(changeTable(preview.changed_fields));
    for (const concern of preview.concerns || []) card.append(node('p', 'proposal-concern', concern));
    if (preview.ignored?.length) card.append(node('p', 'workspace-muted', 'Some parts of the request could not be applied and were left out.'));
    const actions = node('div', 'proposal-actions');
    actions.append(button(`Accept and save as version ${version.version + 1}`, () => run(async () => {
      const saved = await staffRequest(`/api/proposals/${encoded(proposal.id)}/versions`, { method: 'POST', body: {
        base_version: preview.base_version, patch: preview.patch, instruction: preview.instruction,
        explanation: preview.explanation, officer_name: getOfficerName() || undefined } });
      chat.preview = null;
      say('note', 'Changes saved successfully.');
      await onSaved(saved.version.version);
    }), 'workspace-primary'));
    actions.append(button('Reject', () => { chat.preview = null; say('note', 'Preview discarded. Nothing was saved.'); rerender(); }, 'workspace-secondary'));
    card.append(actions);
    card.append(node('p', 'workspace-muted', 'Type another request below to adjust this preview before saving.'));
    box.append(card);
  }

  if (chat.needsCode) {
    const label = node('label', 'workspace-label', 'Staff access code');
    const input = node('input', 'workspace-field');
    input.type = 'password'; input.autocomplete = 'off';
    label.append(input);
    box.append(label, button('Continue', () => {
      if (!input.value.trim()) return;
      setStaffCode(input.value.trim()); chat.needsCode = false; rerender();
    }, 'workspace-primary'));
    return box;
  }

  const form = node('form', 'proposal-chat-form');
  form.noValidate = true;
  const label = node('label', 'proposal-sr', chat.preview ? 'Adjust the preview' : 'Message to the AI');
  const text = node('textarea');
  text.id = `proposal-change-${proposal.id}`;
  label.htmlFor = text.id;
  text.rows = 2; text.maxLength = 500; text.value = chat.text;
  text.placeholder = chat.preview ? 'Adjust the preview, for example: keep the shade sail'
    : 'For example: move the trees to the stretch with least shade, shorten the site checks, or why this street?';
  text.addEventListener('input', () => { chat.text = text.value; });
  const chips = node('div', 'proposal-examples');
  for (const example of CHANGE_EXAMPLES) chips.append(button(example, () => { chat.text = example; text.value = example; text.focus(); }, 'proposal-example'));
  const go = node('button', 'proposal-button', 'Send');
  go.type = 'submit';
  form.addEventListener('submit', event => {
    event.preventDefault();
    const instruction = text.value.trim();
    if (instruction.length < 3) { text.focus(); return; }
    run(async () => {
      say('you', instruction);
      chat.text = '';
      const result = await staffRequest(`/api/proposals/${encoded(proposal.id)}/refine`, { method: 'POST',
        body: { instruction, base_version: version.version, ...(chat.preview ? { pending: { ops: chat.preview.patch.ops } } : {}) } });
      if (result.needs_clarification) say('reply', result.needs_clarification);
      else if (result.answer && !result.preview) say('reply', result.answer);
      else if (result.preview) {
        chat.preview = { ...result.preview, instruction: chat.preview ? `${chat.preview.instruction}; ${instruction}` : instruction };
        if (result.preview.answer) say('reply', result.preview.answer);
        if (!result.preview.changed_fields.length) { chat.preview = null; say('reply', 'This request does not change the proposal.'); }
      }
    });
  });
  go.disabled = chat.busy; text.disabled = chat.busy;
  if (chat.busy) go.setAttribute('aria-busy', 'true');
  const nameLabel = node('label', 'workspace-label proposal-name', 'Your name (shown in the history)');
  const name = node('input', 'workspace-field');
  name.maxLength = 60; name.value = getOfficerName();
  name.addEventListener('change', () => setOfficerName(name.value.trim()));
  nameLabel.append(name);
  form.append(label, text, go);
  box.append(chips, form, node('p', 'proposal-small',
    'Messages go to the AI with the street data. It can change the wording of any section and the trees, shade sails and repairs. '
    + 'Costs, positions and shade are recalculated by the system, and nothing is saved until you accept the preview.'), nameLabel);
  return box;
}
