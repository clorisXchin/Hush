// The "AI draft for council review" card. The draft is saved as the street's shared proposal, and the card
// always shows the saved version: problems and fixes, what changes after, steps and KPIs, and an
// "Ask for changes" conversation. A change is a preview until it is accepted; only accepted changes
// become a new version, and only saved versions open in 3D.
import { StaffCodeNeeded, setStaffCode, staffRequest } from './v2-staff.mjs';
import { explainProblems, benefitsOf, shadeTable, stretchShade } from './v2-site.mjs';
import { STATUS_LABELS } from './v2-proposal.mjs';
import { proposalCorridor } from './v2-plan-layout.mjs';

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
  'Plant four more trees on the sunniest stretch',
  'Add two trees near the crossing',
  'Keep within RM5,000 without removing the path repair',
  'Add a delivery constraint: work only outside school hours',
  'Why was this location chosen?',
];
export const viewerLink = (id, version) => `./map-3d.html?proposal=${encodeURIComponent(id)}&version=${version}`;
export const sheetLink = (id, version) => `./plan-sheet.html?proposal=${encodeURIComponent(id)}&version=${version}`;
const encoded = id => encodeURIComponent(id);

export { proposalCorridor };
// People walking the street from 8:00 to 17:00: the sum of the planner's hourly walker estimate.
export function walkersDay(walkersAt) {
  let total = 0;
  for (let hour = 8; hour <= 17; hour++) total += Number(walkersAt(hour)) || 0;
  return Math.round(total);
}

const SECTION_KEYS = ['decision', 'location', 'works', 'delivery', 'implementation', 'impact'];
// Draft result → the proposal request. The selected plan (A, B or C) sets the items; positions are chosen by code.
// inputs (how Hush knows each input) come from the planner, not from the AI.
export function draftRequest(road, draft, budget, walkers, inputs, builds) {
  const fitting = (draft.options || []).filter(option => option.fits_budget).sort((a, b) => b.cost_rm - a.cost_rm)[0];
  const optionId = ['a', 'b', 'c'].includes(draft.recommended_option) ? draft.recommended_option : fitting?.id ?? 'a';
  const base = { street: road.name, road_id: String(road.id), corridor: proposalCorridor(road), option_id: optionId, budget_rm: budget,
    walkers_day_estimate: walkers, ...(builds?.length ? { builds } : {}) };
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

export async function saveDraft(road, draft, budget, walkers, inputs, builds) {
  return staffRequest('/api/proposals', { method: 'POST', body: draftRequest(road, draft, budget, walkers, inputs, builds) });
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
    node('p', '', `AI draft for council review · printed ${new Date().toLocaleString('en-MY')}`));
  const copy = card.cloneNode(true);
  copy.querySelectorAll('.proposal-chat, .hc-chat, .pd-chat, .street-ai-footnote, button, a, .street-ai-draft-head').forEach(element => element.remove());
  doc.append(header, ...copy.childNodes);
  target.replaceChildren(doc);
  window.print();
}

// ---- The six-section proposal as a page you can read at a glance ------------------------------------------------------
// A banner with the decision and four figures, then one short card for each section. The figures come from the saved plan
// and the shade estimate, never from the AI's text.
export function glanceFigures(plan, site) {
  const figures = [];
  const cost = Number(plan.cost_rm), budget = Number(plan.budget_rm);
  if (Number.isFinite(cost) && cost > 0) {
    figures.push({ value: money(cost), label: budget > 0 ? `Estimated cost, of ${money(budget)} budget` : 'Estimated cost',
      meter: budget > 0 ? Math.min(100, Math.round(cost / budget * 100)) : null, over: budget > 0 && cost > budget });
  }
  const trees = (plan.trees || []).length;
  if (trees) figures.push({ value: String(trees), label: trees === 1 ? 'New tree' : 'New trees' });
  const covered = Math.round((plan.walkways || []).reduce((sum, item) => sum + Math.abs(item.to_m - item.from_m), 0));
  if (covered) figures.push({ value: `${covered} m`, label: 'Covered walkway' });
  const shelters = (plan.shelters || []).length;
  if (shelters) figures.push({ value: String(shelters), label: shelters === 1 ? 'Bus stop shelter' : 'Bus stop shelters' });
  const repaired = Math.round((plan.repairs || []).reduce((sum, item) => sum + Math.abs(item.to_m - item.from_m), 0));
  if (repaired) figures.push({ value: `${repaired} m`, label: 'Footpath repaired' });
  if (site) {
    const table = shadeTable(plan, site, [9]);
    const before = stretchShade(table, 'existing', 0, 1, [9]), after = stretchShade(table, 'proposed', 0, 1, [9]);
    if (before !== null && after !== null) figures.push({ value: `${before}% → ${after}%`, label: 'Walkway in shade at 9:00, before and after' });
  }
  return figures;
}
// The first sentence of an AI paragraph, to read in bold, and the rest. A short text has no rest.
export function splitLead(text) {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim();
  const match = value.match(/^(.{20,}?[.!?])\s+(\S.*)$/);
  return match ? { lead: match[1], rest: match[2] } : { lead: value, rest: '' };
}
export const plainUnit = text => String(text ?? '').replace(/^pending:\s*/i, '').trim() || 'to be confirmed by council';

const pdCard = (number, title, className, ...children) => {
  const box = node('section', `pd-card${className ? ` ${className}` : ''}`);
  const head = node('h3');
  if (number) head.append(node('span', 'pd-num', String(number)));
  head.append(document.createTextNode(title));
  box.append(head, ...children.filter(Boolean));
  return box;
};
const pdList = (items, className = '') => {
  if (!items?.length) return null;
  const list = node('ul', `pd-list ${className}`.trim());
  for (const item of items) list.append(node('li', '', item));
  return list;
};
// A tagged line: "Problem", "Recommended" and so on. The recommended text starts in bold.
function pdRow(tag, label, text) {
  if (!text) return null;
  const row = node('div', 'pd-row');
  const body = node('p');
  if (tag === 'rec') {
    const { lead, rest } = splitLead(text);
    body.append(node('b', '', lead), document.createTextNode(rest ? ` ${rest}` : ''));
  } else body.textContent = text;
  row.append(node('span', `pd-tag is-${tag}`, label), body);
  return row;
}
const pdRows = rows => {
  const group = node('div', 'pd-rows');
  group.append(...rows.map(([tag, label, text]) => pdRow(tag, label, text)).filter(Boolean));
  return group;
};
const pdLead = text => {
  const { lead, rest } = splitLead(text);
  return [node('p', 'pd-lead', lead), rest ? node('p', 'pd-rest', rest) : null];
};
const pdSub = text => node('h4', 'pd-sub', text);

function pdGlance(draft, plan, site) {
  const box = node('section', 'pd-glance');
  box.setAttribute('aria-label', 'At a glance');
  box.append(node('p', 'pd-eyebrow', 'Decision requested'), node('p', 'pd-decision', draft.decision.action),
    node('span', 'pd-unit', `Responsible unit: ${plainUnit(draft.decision.responsible_unit)}`));
  const tiles = node('div', 'pd-tiles');
  for (const figure of glanceFigures(plan, site)) {
    const tile = node('div', 'pd-tile');
    tile.append(node('b', '', figure.value), node('span', '', figure.label));
    if (figure.meter !== null && figure.meter !== undefined) {
      const meter = node('div', `pd-meter${figure.over ? ' is-over' : ''}`);
      const fill = node('i');
      fill.style.width = `${figure.meter}%`;
      meter.append(fill);
      tile.append(meter);
    }
    tiles.append(tile);
  }
  box.append(tiles);
  if (draft.implementation?.next_milestone) {
    const next = node('div', 'pd-next');
    next.append(node('b', '', 'Next milestone'), node('span', '', draft.implementation.next_milestone));
    box.append(next);
  }
  return box;
}
function pdInputs(inputs) {
  if (!inputs?.length) return null;
  const wrap = node('div', 'pd-chips');
  wrap.setAttribute('aria-label', 'Inputs');
  for (const input of inputs) {
    const status = String(input.status).toLowerCase();
    const chip = node('span', `pd-input is-${status}`);
    chip.append(node('i'), document.createTextNode(`${input.name}: ${STATUS_LABELS[input.status] || STATUS_LABELS[status] || input.status}`));
    wrap.append(chip);
  }
  return wrap;
}
function pdCost(plan) {
  const table = node('table', 'pd-cost');
  for (const line of plan.cost_breakdown || []) {
    const row = node('tr');
    row.append(node('td', '', line.item), node('td', '', money(line.cost_rm)));
    table.append(row);
  }
  const total = node('tr');
  total.append(node('td', '', 'Estimated cost'), node('td', '', money(plan.cost_rm)));
  table.append(total);
  return table;
}
// The cards under the banner, in order. Section 4's costs and the problem tables come from the saved plan.
function pdCards(draft, plan, version, site) {
  const column = (title, ...children) => {
    const col = node('div', 'pd-col');
    col.append(node('h4', '', title), ...children.filter(Boolean));
    return col;
  };
  const cols = node('div', 'pd-cols');
  cols.append(column('Cost', pdCost(plan)));
  const { constraints, exclusions, to_obtain: toObtain } = draft.delivery;
  if (constraints?.length || exclusions?.length) {
    const col = column('Delivery constraints', pdList(constraints));
    if (exclusions?.length) col.append(pdSub('Exclusions'), pdList(exclusions));
    cols.append(col);
  }
  if (toObtain?.length) cols.append(column('To obtain before pricing', pdList(toObtain, 'is-checks')));
  const impact = draft.impact;
  return [
    pdCard(2, 'Location and priority', '', ...pdLead(draft.location.summary), pdList(draft.location.reasons), pdInputs(draft.inputs)),
    pdCard(3, 'Recommended works', '', pdRows([['problem', 'Problem', draft.works.problem], ['rec', 'Recommended', draft.works.recommended],
      ['alt', 'Alternative', draft.works.alternative], ['phase', 'Phasing', draft.works.phasing]])),
    pdCard(4, 'Preliminary cost and delivery', 'is-wide', cols, ...(version.concerns || []).map(concern => node('p', 'proposal-concern', concern)),
      node('p', 'pd-rest', 'Allowances are Hush planning figures, not contractor quotations. The footpath repair rate is assumed.')),
    pdCard(5, 'Implementation and handover', '', pdRows([['alt', 'Owner', plainUnit(draft.implementation.owner)], ['phase', 'Next', draft.implementation.next_milestone]]),
      draft.implementation.checks?.length ? pdSub('Remaining site checks') : null, pdList(draft.implementation.checks, 'is-checks')),
    pdCard(6, 'Expected impact and verification', '', ...pdLead(impact.beneficiaries),
      impact.verification?.length ? pdSub('What the council can check') : null, pdList(impact.verification, 'is-checks')),
    pdCard(null, 'Problems and fixes', 'is-wide', problemTables(plan, site)),
    pdCard(null, 'What changes after', 'is-wide', benefitList(plan, site)),
  ];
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
  const status = proposal.published_version === version.version ? 'Published' : proposal.published_version ? 'Changes not yet published' : 'Not yet published';
  head.append(node('strong', '', 'Proposal draft'), node('small', '', status));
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
  const view = node('a', 'workspace-secondary proposal-link', 'Open in 3D');
  view.href = viewerLink(proposal.id, version.version);
  const sheet = node('a', 'workspace-secondary proposal-link', 'Plan sheet');
  sheet.href = sheetLink(proposal.id, version.version);
  sheet.target = '_blank';
  sheet.rel = 'noopener';
  actions.append(button('Save as PDF', () => printCard(card, proposal, version), 'workspace-secondary'), view, sheet);
  if (!draft.works) card.append(actions);
  if (draft.works) {
    // The six-section council proposal, as a banner and one short card per section (see pdCards).
    card.classList.add('pd-root');
    head.classList.add('pd-bar');
    head.append(actions);
    card.append(pdGlance(draft, plan, site));
    const grid = node('div', 'pd-grid');
    grid.append(...pdCards(draft, plan, version, site));
    const chatBox = node('div', 'pd-chat');
    chatBox.append(askForChanges({ proposal, version, chat, rerender, onSaved }));
    card.append(grid, chatBox, node('p', 'street-ai-footnote', 'Saved. Changes are proposals until the council publishes them. AI can be wrong: check every section before use.'));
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

  section('In this proposal');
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
  card.append(node('p', 'street-ai-footnote', 'Saved. Changes are proposals until the council publishes them.'));
  container.replaceChildren(card);
}

// The chat under the saved proposal: a short conversation with the AI, the preview of a requested change, and the message box.
// Messages are plain bubbles (the avatar says who is speaking); the speaker's name is in the page for screen readers only.
const SEND_ICON = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false"><path d="M12 19V5M5.5 11.5 12 5l6.5 6.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
function askForChanges({ proposal, version, chat, rerender, onSaved }) {
  const box = node('section', 'hc-chat');
  box.setAttribute('aria-label', 'Ask about this proposal or request a change');
  const head = node('header', 'hc-head');
  const logo = node('img', 'hc-logo');
  logo.src = './assets/hush-ai-mascot.png';
  logo.alt = '';
  const title = node('div');
  title.append(node('strong', '', 'HUSH AI'), node('span', '', 'Ask about this proposal or request a change'));
  head.append(logo, title);
  box.append(head);
  const say = (role, text, extra = {}) => chat.messages.push({ role, text, ...extra });
  async function run(work) {
    chat.busy = true; rerender();
    try { await work(); }
    catch (error) {
      if (error instanceof StaffCodeNeeded) { chat.needsCode = true; say('note', 'Enter the staff access code to change proposals.'); }
      else say('note', error.message || 'Something went wrong. Please try again.');
    }
    chat.busy = false; chat.focusInput = true; rerender();
  }

  const message = (role, content) => {
    const item = node('li', `hc-msg is-${role}`);
    if (role === 'assistant') {
      const avatar = node('img', 'hc-avatar');
      avatar.src = './assets/hush-ai-mascot.png';
      avatar.alt = '';
      item.append(avatar);
    }
    const bubble = node('div', 'hc-bubble');
    bubble.append(node('span', 'hc-sr', role === 'you' ? 'You: ' : 'HUSH AI: '), content);
    item.append(bubble);
    return item;
  };
  const log = node('ol', 'hc-log');
  log.setAttribute('aria-live', 'polite');
  for (const entry of chat.messages.slice(-12)) {
    if (entry.role === 'you') log.append(message('you', node('p', '', entry.text)));
    else if (entry.role === 'reply') log.append(message('assistant', node('p', '', entry.text)));
    else log.append(node('li', 'hc-note', entry.text));
  }
  if (chat.busy) {
    const wait = node('div');
    const dots = node('span', 'hc-typing');
    dots.setAttribute('aria-hidden', 'true');
    dots.append(node('i'), node('i'), node('i'));
    wait.append(dots, node('span', 'hc-sr', 'Reviewing your request…'));
    log.append(message('assistant', wait));
  }
  if (log.childNodes.length) {
    box.append(log);
    // Show the newest message once the chat is on the page.
    requestAnimationFrame(() => { log.scrollTop = log.scrollHeight; });
  }

  if (chat.preview) {
    const preview = chat.preview;
    const card = node('section', 'hc-preview');
    card.append(node('p', 'hc-preview-title', 'Preview, not saved'));
    if (preview.explanation) card.append(node('p', 'hc-preview-text', preview.explanation));
    card.append(changeTable(preview.changed_fields));
    for (const concern of preview.concerns || []) card.append(node('p', 'proposal-concern', concern));
    if (preview.ignored?.length) card.append(node('p', 'workspace-muted', 'Some parts of the request could not be applied and were left out.'));
    const actions = node('div', 'hc-actions');
    const accept = button('Accept and save', () => run(async () => {
      const saved = await staffRequest(`/api/proposals/${encoded(proposal.id)}/versions`, { method: 'POST', body: {
        base_version: preview.base_version, patch: preview.patch, instruction: preview.instruction, explanation: preview.explanation } });
      chat.preview = null;
      say('note', 'Changes saved.');
      await onSaved(saved.version.version);
    }), 'hc-btn is-primary');
    const reject = button('Reject', () => { chat.preview = null; say('note', 'Preview discarded. Nothing was saved.'); rerender(); }, 'hc-btn');
    accept.disabled = reject.disabled = chat.busy;
    actions.append(accept, reject);
    card.append(actions, node('p', 'hc-hint', 'Type another request below to adjust this preview before saving.'));
    box.append(card);
  }

  if (chat.needsCode) {
    const gate = node('div', 'hc-code');
    const label = node('label', 'workspace-label', 'Staff access code');
    const input = node('input', 'workspace-field');
    input.type = 'password'; input.autocomplete = 'off';
    label.append(input);
    gate.append(label, button('Continue', () => {
      if (!input.value.trim()) return;
      setStaffCode(input.value.trim()); chat.needsCode = false; rerender();
    }, 'hc-btn is-primary'));
    box.append(gate);
    return box;
  }

  const form = node('form', 'hc-composer');
  form.noValidate = true;
  const text = node('textarea', 'hc-input');
  text.id = `proposal-change-${proposal.id}`;
  text.rows = 1; text.maxLength = 500; text.value = chat.text;
  text.placeholder = chat.preview ? 'Adjust the preview, for example: keep the footpath repair' : 'Ask a question or describe a change';
  const label = node('label', 'hc-sr', chat.preview ? 'Adjust the preview' : 'Message to the AI');
  label.htmlFor = text.id;
  const send = node('button', 'hc-send');
  send.type = 'submit';
  send.setAttribute('aria-label', 'Send message');
  send.innerHTML = SEND_ICON;
  const fit = () => { text.style.height = 'auto'; text.style.height = `${Math.min(120, text.scrollHeight)}px`; };
  const ready = () => { send.disabled = chat.busy || text.value.trim().length < 3; };
  // Example requests: a short list while the chat is empty, then a single row to scroll along above the message box.
  const chips = node('div', log.childNodes.length ? 'hc-chips is-row' : 'hc-chips');
  chips.setAttribute('role', 'group');
  chips.setAttribute('aria-label', 'Example requests');
  for (const example of CHANGE_EXAMPLES) chips.append(button(example, () => { chat.text = example; text.value = example; fit(); ready(); text.focus(); }, 'hc-chip'));
  if (!log.childNodes.length) {
    const welcome = node('div', 'hc-welcome');
    welcome.append(node('p', '', 'Ask why a street was chosen, or describe a change in plain words. The AI proposes it first and nothing is saved until you accept.'), chips);
    box.append(welcome);
  } else box.append(chips);

  text.addEventListener('input', () => { chat.text = text.value; fit(); ready(); });
  text.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); if (!send.disabled) form.requestSubmit(); }
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    const instruction = text.value.trim();
    if (instruction.length < 3 || chat.busy) { text.focus(); return; }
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
  text.disabled = chat.busy;
  if (chat.busy) send.setAttribute('aria-busy', 'true');
  ready();
  const field = node('div', 'hc-field');
  field.append(text, send);
  form.append(label, field);
  box.append(form, node('p', 'hc-foot',
    'The AI can change wording, trees and repairs. Costs, positions and shade are recalculated by the system, and nothing is saved until you accept the preview.'));
  requestAnimationFrame(() => {
    fit();
    if (chat.focusInput && !chat.busy) { chat.focusInput = false; text.focus(); }
  });
  return box;
}

