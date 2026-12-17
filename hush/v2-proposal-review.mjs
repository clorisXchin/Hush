// Council list of shared proposals: the current version, version history with restore, publish, and a
// link to the 3D view of the exact version. Changes are asked for in the street's proposal card
// ("Ask for changes" opens it), so there is one place to change a proposal.
import { StaffCodeNeeded, getOfficerName, setStaffCode, staffRequest } from './v2-staff.mjs';
import { changeLabel, changeValue, viewerLink } from './v2-proposal-card.mjs';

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

const SOURCES = { ai_generated: 'Created with AI draft', plan: 'Created from street plan', ai_refined: 'Changed with AI', restored: 'Restored' };

const when = iso => new Date(iso).toLocaleString('en-MY', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

// The saved proposal as a short report: one entry per section, in the order the council reads it.
// Six-section drafts give six entries; an older draft (why, recommendation, steps, KPIs) still reads.
export function proposalSummary(draft) {
  if (!draft) return [];
  const some = list => list.filter(Boolean);
  if (draft.works) {
    const costs = draft.inputs?.length ? [`Inputs: ${draft.inputs.map(input => `${input.name} (${String(input.status).toLowerCase()})`).join('; ')}`] : [];
    return [
      { title: '1. Decision requested', lines: some([draft.decision?.action, draft.decision?.responsible_unit && `Responsible unit: ${draft.decision.responsible_unit}`]) },
      { title: '2. Location and priority', lines: some([draft.location?.summary, ...(draft.location?.reasons || []), ...costs]) },
      { title: '3. Recommended works', lines: some([draft.works.problem && `Problem: ${draft.works.problem}`, draft.works.recommended && `Recommended: ${draft.works.recommended}`,
        draft.works.alternative && `Alternative: ${draft.works.alternative}`, draft.works.phasing && `Phasing: ${draft.works.phasing}`]) },
      { title: '4. Delivery constraints', lines: some([...(draft.delivery?.constraints || []), ...(draft.delivery?.to_obtain || []).map(item => `To obtain: ${item}`),
        ...(draft.delivery?.exclusions || []).map(item => `Excluded: ${item}`)]) },
      { title: '5. Implementation and handover', lines: some([...(draft.implementation?.checks || []), draft.implementation?.owner && `Proposed owner: ${draft.implementation.owner}`,
        draft.implementation?.next_milestone && `Next milestone: ${draft.implementation.next_milestone}`]) },
      { title: '6. Expected impact', lines: some([draft.impact?.beneficiaries, ...(draft.impact?.verification || []).map(item => `Check: ${item}`)]) },
    ].filter(section => section.lines.length);
  }
  return [
    { title: 'Why this street', lines: some([draft.why]) },
    { title: 'Recommendation', lines: some([draft.recommendation]) },
    { title: 'Site checks', lines: draft.steps || [] },
    { title: 'What the council can check', lines: draft.kpis || [] },
  ].filter(section => section.lines.length);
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
    content.append(node('p', 'workspace-muted', 'Proposals saved here are shared with the council and the implementation team.'));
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
    for (const item of state.list) {
      const card = node('section', 'workspace-plan proposal-card');
      card.append(node('h3', '', item.street));
      card.append(node('p', 'workspace-muted', `Version ${item.current_version} · ${item.published_version
        ? `Published version ${item.published_version}` : 'Draft, not yet published'}`));
      card.append(button('Review proposal', () => open(item.id), 'workspace-primary'));
      const view = node('a', 'workspace-secondary proposal-link', 'Open 3D view');
      view.href = viewerLink(item.id, item.published_version ?? item.current_version);
      card.append(view);
      content.append(card);
    }
  }

  function renderDetail(content) {
    content.append(button('← All proposals', () => { state.openId = null; state.detail = null; load(); }, 'workspace-back'));
    if (state.error) { content.append(node('p', 'workspace-error', 'Something went wrong. Please try again.'), button('Try again', () => open(state.openId), 'workspace-secondary')); return; }
    if (!state.detail) { content.append(node('p', 'workspace-empty', 'Loading proposal…')); return; }
    const { proposal, versions, selected } = state.detail;
    const plan = selected.plan;
    content.append(node('h3', 'proposal-title', proposal.street));
    content.append(node('p', 'workspace-muted', `Version ${proposal.current_version} · ${proposal.published_version
      ? `Published version ${proposal.published_version}` : 'Draft, not yet published'}`));
    const summary = node('p', 'workspace-muted', `${plan.trees.length} new trees, ${plan.sails.length} shade sails, ${(plan.repairs || []).length} footpath repairs · estimated ${money(plan.cost_rm)} against ${money(plan.budget_rm)}`);
    content.append(summary);
    const costs = node('ul', 'proposal-costs');
    for (const line of plan.cost_breakdown) costs.append(node('li', '', `${line.item}: ${money(line.cost_rm)}`));
    content.append(costs);
    for (const concern of selected.concerns || []) content.append(node('p', 'proposal-concern', concern));
    const sections = proposalSummary(plan.draft);
    if (sections.length) {
      const summary = node('details', 'proposal-summary');
      summary.open = true;
      summary.append(node('summary', '', 'Proposal summary'));
      for (const section of sections) {
        const part = node('section', 'proposal-summary-part');
        part.append(node('h5', '', section.title));
        const list = node('ul');
        for (const line of section.lines) list.append(node('li', '', line));
        part.append(list);
        summary.append(part);
      }
      content.append(summary);
    }
    const view = node('a', 'workspace-secondary proposal-link', `Open version ${proposal.current_version} in 3D`);
    view.href = viewerLink(proposal.id, proposal.current_version);
    content.append(view);
    if (proposal.published_version !== proposal.current_version) content.append(button(`Publish version ${proposal.current_version}`, () => act(async () => {
      await staffRequest(`/api/proposals/${encodeURIComponent(proposal.id)}/publish`, { method: 'POST', body: { version: proposal.current_version } });
      await open(proposal.id);
    }, 'Published. The implementation team now sees this version.'), 'workspace-primary'));

    if (state.needsCode) { const ask = node('section', 'proposal-ask'); codeForm(ask); content.append(ask); }
    if (openStreet && proposal.road_id) content.append(button('Ask for changes', () => openStreet(proposal.road_id), 'workspace-secondary'));

    const history = node('section', 'proposal-history');
    history.append(node('h4', '', 'Version history'));
    for (const version of [...versions].reverse()) {
      const item = node('div', 'proposal-version');
      const tags = [`Version ${version.version}`, SOURCES[version.source] || version.source, version.officer_name, when(version.created_at)];
      if (version.version === proposal.published_version) tags.push('Published');
      item.append(node('strong', '', tags.filter(Boolean).join(' · ')));
      if (version.instruction) item.append(node('p', 'proposal-instruction', `“${version.instruction}”`));
      if (version.changed_fields.length) item.append(node('p', 'workspace-muted', version.changed_fields
        .map(change => `${changeLabel(change)}: ${changeValue(change.field, change.before)} → ${changeValue(change.field, change.after)}`).join(' · ')));
      const row = node('div', 'proposal-actions');
      const link = node('a', 'workspace-secondary proposal-link', 'View in 3D');
      link.href = viewerLink(proposal.id, version.version);
      row.append(link);
      if (version.version !== proposal.current_version) row.append(button('Restore', () => act(async () => {
        await staffRequest(`/api/proposals/${encodeURIComponent(proposal.id)}/restore`, { method: 'POST',
          body: { version: version.version, officer_name: getOfficerName() || undefined } });
        await open(proposal.id);
      }, `Version ${version.version} restored as a new version.`), 'workspace-secondary'));
      item.append(row);
      history.append(item);
    }
    content.append(history);
  }

  return {
    render(content) {
      state.openId ? renderDetail(content) : renderList(content);
    },
    refresh: load,
    openProposal: open,
  };
}
