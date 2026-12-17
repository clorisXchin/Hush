// Council list of shared proposals: the current version, version history with restore, publish, and a
// link to the 3D view of the exact version. Changes are asked for in the street's proposal card
// ("Ask for changes" opens it), so there is one place to change a proposal.
import { StaffCodeNeeded, getOfficerName, setStaffCode, staffRequest } from './v2-staff.mjs';
import { changeLabel, changeValue, viewerLink, sheetLink } from './v2-proposal-card.mjs';

const money = value => `RM${Number(value).toLocaleString('en-MY')}`;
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

const link = (label, href, className = '') => Object.assign(node('a', className, label), { href });
// Draft or published, as a small status chip. A newer draft says which version is the published one.
function statusChip(current, published, long = false) {
  if (!published) return node('span', 'pv-chip is-draft', 'Draft, not yet published');
  if (published === current) return node('span', 'pv-chip is-published', 'Published');
  return node('span', 'pv-chip is-draft', long ? `Draft · version ${published} published` : 'Newer draft');
}

const SOURCES = { ai_generated: 'Created with AI draft', plan: 'Created from street plan', ai_refined: 'Changed with AI', restored: 'Restored' };

const when = iso => new Date(iso).toLocaleString('en-MY', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

// A long AI sentence cut at a sentence end, or a word, so the summary stays a summary. The whole text
// is in the street's proposal card ("Ask for changes") and in Save as PDF.
export function brief(text, max = 130) {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (value.length <= max) return value;
  const cut = value.slice(0, max);
  const sentence = cut.lastIndexOf('. ');
  if (sentence > max * 0.5) return cut.slice(0, sentence + 1);
  return `${cut.slice(0, cut.lastIndexOf(' ') > 0 ? cut.lastIndexOf(' ') : max).replace(/[,;:]$/, '')}…`;
}

const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// The saved proposal as a short report: one or two short lines for each of the six sections.
// Older drafts (why, recommendation, steps, KPIs) still read.
export function proposalSummary(draft) {
  if (!draft) return [];
  const some = list => list.filter(Boolean);
  if (draft.works) {
    const inputs = draft.inputs || [];
    const by = status => inputs.filter(input => String(input.status).toLowerCase() === status).length;
    const known = by('measured') + by('reported'), estimated = by('estimated'), missing = by('missing');
    const inputLine = inputs.length ? `Inputs: ${known} measured or reported, ${estimated} estimated, ${missing} missing` : '';
    const delivery = draft.delivery || {};
    const deliveryLine = some([delivery.constraints?.length && count(delivery.constraints.length, 'constraint'),
      delivery.to_obtain?.length && `${delivery.to_obtain.length} to obtain`, delivery.exclusions?.length && count(delivery.exclusions.length, 'exclusion')]).join(' · ');
    return [
      { title: '1. Decision', lines: some([brief(draft.decision?.action, 150)]) },
      { title: '2. Location', lines: some([brief(draft.location?.summary, 120), inputLine]) },
      { title: '3. Works', lines: some([brief(draft.works.recommended, 150), draft.works.alternative && `Alternative: ${brief(draft.works.alternative, 90)}`]) },
      { title: '4. Delivery', lines: some([brief(delivery.constraints?.[0], 110), deliveryLine]) },
      { title: '5. Handover', lines: some([draft.implementation?.next_milestone && `Next: ${brief(draft.implementation.next_milestone, 100)}`,
        draft.implementation?.checks?.length && count(draft.implementation.checks.length, 'site check')]) },
      { title: '6. Impact', lines: some([brief(draft.impact?.beneficiaries, 130)]) },
    ].filter(section => section.lines.length);
  }
  return [
    { title: 'Why this street', lines: some([brief(draft.why, 150)]) },
    { title: 'Recommendation', lines: some([brief(draft.recommendation, 150)]) },
    { title: 'Site checks', lines: (draft.steps || []).slice(0, 3).map(item => brief(item, 100)) },
    { title: 'What the council can check', lines: (draft.kpis || []).slice(0, 3).map(item => brief(item, 100)) },
  ].filter(section => section.lines.length);
}

// One line for a version: which parts changed. Costs show before and after; text is not repeated.
export function changeSummary(rows, limit = 4) {
  const names = [...new Set(rows.map(row => changeLabel(row).replace(/^(Added|Removed|Moved|Changed): /, '')))];
  const shown = names.slice(0, limit).join(', ');
  return names.length > limit ? `${shown} and ${names.length - limit} more` : shown;
}

export function createProposalReview({ rerender, message, openStreet }) {
  const state = { list: null, error: '', loading: false, openId: null, detail: null, busy: false, needsCode: false };

  async function load() {
    state.loading = true; state.error = '';
    try { state.list = (await staffRequest('/api/proposals')).proposals; }
    catch (error) { state.error = error.message; }
    state.loading = false;
    rerender();
  }
  async function open(id) {
    state.openId = id; state.detail = null; state.error = '';
    rerender();
    try {
      // The newest version is what the council edits; the 3D view defaults to the published one.
      const first = await staffRequest(`/api/proposals/${encodeURIComponent(id)}`);
      const latest = first.selected.version === first.proposal.current_version ? first
        : await staffRequest(`/api/proposals/${encodeURIComponent(id)}?version=${first.proposal.current_version}`);
      state.detail = latest;
    } catch (error) { state.error = error.message; }
    rerender();
  }
  async function act(run, success) {
    state.busy = true; rerender();
    let note = success ? [success, false] : null;
    try { await run(); }
    catch (error) {
      if (error instanceof StaffCodeNeeded) state.needsCode = true;
      note = [error instanceof StaffCodeNeeded ? 'Enter the staff access code to make changes.' : error.message, true];
    }
    state.busy = false; rerender();
    if (note) message(...note);
  }

  function codeForm(container) {
    const label = node('label', 'workspace-label', 'Staff access code');
    const input = node('input', 'workspace-field');
    input.type = 'password'; input.autocomplete = 'off';
    label.append(input);
    container.append(label, button('Continue', () => {
      if (!input.value.trim()) return;
      setStaffCode(input.value.trim()); state.needsCode = false; rerender();
    }, 'workspace-primary'));
  }

  function renderList(content) {
    content.append(node('p', 'pv-intro', 'Proposals saved here are shared with the council and the implementation team.'));
    if (state.list === null && !state.loading && !state.error) { load(); }
    if (state.loading || state.list === null && !state.error) { content.append(node('p', 'workspace-empty', 'Loading proposals…')); return; }
    if (state.error) {
      content.append(node('p', 'workspace-error', 'Something went wrong. Please try again.'), button('Try again', load, 'workspace-secondary'));
      return;
    }
    if (!state.list.length) {
      content.append(node('p', 'workspace-empty', 'No proposals available yet. Select a street, choose a plan and save it.'));
      return;
    }
    const list = node('div', 'pv-list');
    for (const item of state.list) {
      const card = node('article', 'pv-card');
      const top = node('div', 'pv-card-top');
      top.append(node('h3', 'pv-card-title', item.street), statusChip(item.current_version, item.published_version));
      card.append(top);
      card.append(node('p', 'pv-card-meta', [`Version ${item.current_version}`, item.updated_at && `updated ${when(item.updated_at)}`].filter(Boolean).join(' · ')));
      const row = node('div', 'pv-row');
      row.append(button('Review proposal', () => open(item.id), 'pv-btn is-primary'));
      row.append(link('Open in 3D', viewerLink(item.id, item.published_version ?? item.current_version), 'pv-btn'));
      card.append(row);
      list.append(card);
    }
    content.append(list);
  }

  function renderDetail(content) {
    content.append(button('← All proposals', () => { state.openId = null; state.detail = null; load(); }, 'pv-back'));
    if (state.error) { content.append(node('p', 'workspace-error', 'Something went wrong. Please try again.'), button('Try again', () => open(state.openId), 'pv-btn')); return; }
    if (!state.detail) { content.append(node('p', 'workspace-empty', 'Loading proposal…')); return; }
    const { proposal, versions, selected } = state.detail;
    const plan = selected.plan;
    const view = node('div', 'pv');

    const head = node('header', 'pv-head');
    head.append(node('p', 'pv-kicker', 'Street proposal'), node('h3', 'pv-title', proposal.street));
    const chips = node('div', 'pv-chips');
    chips.append(node('span', 'pv-chip', `Version ${proposal.current_version}`), statusChip(proposal.current_version, proposal.published_version, true));
    head.append(chips);
    view.append(head);

    const stats = node('dl', 'pv-stats');
    for (const [value, label] of [[plan.trees.length, plan.trees.length === 1 ? 'New tree' : 'New trees'],
      [(plan.repairs || []).length, (plan.repairs || []).length === 1 ? 'Footpath repair' : 'Footpath repairs']]) {
      const tile = node('div', 'pv-stat');
      tile.append(node('dd', '', String(value)), node('dt', '', label));
      stats.append(tile);
    }
    view.append(stats);

    const cost = Number(plan.cost_rm), budget = Number(plan.budget_rm);
    const used = budget > 0 ? Math.round(cost / budget * 100) : 0;
    const money_ = node('section', 'pv-money');
    const figures = node('div', 'pv-money-figures');
    figures.append(node('strong', '', money(cost)), node('span', '', `of ${money(budget)} budget`));
    const bar = node('div', 'pv-bar');
    bar.setAttribute('role', 'img');
    bar.setAttribute('aria-label', `Estimated cost is ${used}% of the budget`);
    const fill = node('span', cost > budget ? 'is-over' : '');
    fill.style.width = `${Math.min(100, used)}%`;
    bar.append(fill);
    money_.append(figures, bar);
    const table = node('table', 'pv-costs');
    for (const line of plan.cost_breakdown || []) {
      const row = node('tr');
      row.append(node('td', '', line.item), node('td', '', money(line.cost_rm)));
      table.append(row);
    }
    money_.append(table);
    view.append(money_);

    for (const concern of selected.concerns || []) view.append(node('p', 'pv-note', concern));

    const sections = proposalSummary(plan.draft);
    if (sections.length) {
      const summary = node('details', 'pv-summary');
      summary.open = true;
      summary.append(node('summary', '', 'Proposal summary'));
      for (const section of sections) {
        const part = node('div', 'pv-part');
        part.append(node('h5', '', section.title.replace(/^\d+\.\s*/, '')));
        const lines = node('div', 'pv-part-lines');
        for (const line of section.lines) lines.append(node('p', '', line));
        part.append(lines);
        summary.append(part);
      }
      view.append(summary);
    }

    const actions = node('div', 'pv-actions');
    if (proposal.published_version !== proposal.current_version) actions.append(button(`Publish version ${proposal.current_version}`, () => act(async () => {
      await staffRequest(`/api/proposals/${encodeURIComponent(proposal.id)}/publish`, { method: 'POST', body: { version: proposal.current_version } });
      await open(proposal.id);
    }, 'Published. The implementation team now sees this version.'), 'pv-btn is-primary is-wide'));
    if (openStreet && proposal.road_id) actions.append(button('Ask for changes', () => openStreet(proposal.road_id), 'pv-btn'));
    actions.append(link('Open in 3D', viewerLink(proposal.id, proposal.current_version), 'pv-btn'), Object.assign(link('Plan sheet', sheetLink(proposal.id, proposal.current_version), 'pv-btn'), { target: '_blank', rel: 'noopener' }));
    view.append(actions);

    if (state.needsCode) { const ask = node('section', 'proposal-ask'); codeForm(ask); view.append(ask); }

    const history = node('section', 'pv-history');
    history.append(node('h4', '', 'Version history'));
    const timeline = node('ol', 'pv-timeline');
    for (const version of [...versions].reverse()) {
      const item = node('li', version.version === proposal.current_version ? 'pv-version is-current' : 'pv-version');
      const title = node('div', 'pv-version-head');
      title.append(node('strong', '', `Version ${version.version}`));
      if (version.version === proposal.published_version) title.append(node('span', 'pv-chip is-published', 'Published'));
      item.append(title);
      item.append(node('p', 'pv-version-meta', [SOURCES[version.source] || version.source, version.officer_name, when(version.created_at)].filter(Boolean).join(' · ')));
      if (version.instruction) item.append(node('p', 'pv-version-ask', `“${version.instruction}”`));
      if (version.changed_fields.length) item.append(node('p', 'pv-version-changes', `Changed: ${changeSummary(version.changed_fields)}`));
      const row = node('div', 'pv-version-actions');
      row.append(link('View in 3D', viewerLink(proposal.id, version.version), 'pv-text'), Object.assign(link('Plan sheet', sheetLink(proposal.id, version.version), 'pv-text'), { target: '_blank', rel: 'noopener' }));
      if (version.version !== proposal.current_version) row.append(button('Restore', () => act(async () => {
        await staffRequest(`/api/proposals/${encodeURIComponent(proposal.id)}/restore`, { method: 'POST',
          body: { version: version.version, officer_name: getOfficerName() || undefined } });
        await open(proposal.id);
      }, `Version ${version.version} restored as a new version.`), 'pv-text'));
      item.append(row);
      timeline.append(item);
    }
    history.append(timeline);
    view.append(history);
    content.append(view);
  }

  return {
    render(content) {
      state.openId ? renderDetail(content) : renderList(content);
    },
    refresh: load,
    openProposal: open,
  };
}
