// AI features in the planner's Reports panel:
// 1. AI sort: each report's keywords and urgency (low, medium, high), from the report triage, so staff
//    can sort by urgency and filter by keyword. Reports saved without them can be sorted once.
// 2. Report digest: an AI summary of the newest shared reports, grouped into patterns that cite
//    their source reports. It is read-only and never changes a report.
import { aiAvailable, callAi, formatGeneratedAt } from './ai-client.mjs';

export const URGENCY_LEVELS = ['high', 'medium', 'low'];
const URGENCY_RANK = { high: 0, medium: 1, low: 2 };
export const urgencyLabel = urgency => URGENCY_RANK[urgency] === undefined ? '' : `${urgency[0].toUpperCase()}${urgency.slice(1)} urgency`;
export const isSorted = report => URGENCY_RANK[report?.triage?.urgency] !== undefined;
export const canSort = report => !isSorted(report) && String(report?.note || '').trim().length >= 3;
export const reportKeywords = report => Array.isArray(report?.triage?.keywords) ? report.triage.keywords : [];

// Keywords across the reports, most used first, then alphabetical.
export function keywordCounts(reports) {
  const counts = new Map();
  for (const report of reports) for (const word of new Set(reportKeywords(report))) counts.set(word, (counts.get(word) || 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

// sort: 'newest' keeps the loaded order (newest first); 'urgency' puts high first and unsorted last.
export function arrangeReports(reports, { sort = 'newest', keyword = 'All' } = {}) {
  const kept = reports.map((report, index) => ({ report, index }))
    .filter(({ report }) => keyword === 'All' || reportKeywords(report).includes(keyword));
  if (sort === 'urgency') kept.sort((a, b) => (URGENCY_RANK[a.report.triage?.urgency] ?? 3)
    - (URGENCY_RANK[b.report.triage?.urgency] ?? 3) || a.index - b.index);
  return kept.map(({ report }) => report);
}

// "2 high · 1 medium" for the reports a digest pattern cites, from their saved AI sort.
export function urgencyMix(ids, reports) {
  const byId = new Map(reports.map(report => [report.id, report]));
  const counts = { high: 0, medium: 0, low: 0 };
  for (const id of ids) {
    const urgency = byId.get(id)?.triage?.urgency;
    if (urgency in counts) counts[urgency]++;
  }
  return URGENCY_LEVELS.filter(level => counts[level]).map(level => `${counts[level]} ${level}`).join(' · ');
}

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
const select = (label, value, options, onChange) => {
  const wrap = node('label', 'workspace-ai-select', label);
  const field = node('select', 'workspace-field');
  for (const [optionValue, text] of options) {
    const option = node('option', '', text);
    option.value = optionValue;
    field.append(option);
  }
  field.value = value;
  field.addEventListener('change', () => onChange(field.value));
  wrap.append(field);
  return wrap;
};

// Urgency badge and up to `max` keyword chips, for a report card or the report detail.
export function aiTags(report, max = 3) {
  const row = node('span', 'workspace-ai-tags');
  if (isSorted(report)) {
    row.append(node('span', `workspace-urgency urgency-${report.triage.urgency}`, urgencyLabel(report.triage.urgency)));
    for (const word of reportKeywords(report).slice(0, max)) row.append(node('span', 'workspace-keyword', word));
  } else {
    row.append(node('span', 'workspace-ai-unsorted', canSort(report) ? 'Not sorted by AI yet' : 'No note for the AI to sort'));
  }
  return row;
}

// Sorts reports that have no AI sort yet, one at a time. Each is sorted once and saved for everyone.
export async function sortReportWithAi(id) {
  const response = await fetch(`/api/reports/${encodeURIComponent(id)}/triage`, { method: 'POST',
    headers: { 'Content-Type': 'application/json' }, body: '{}' });
  const body = await response.json().catch(() => ({}));
  if (response.status === 429) throw new Error('Too many AI requests. Wait a moment and try again.');
  if (!response.ok || !body.report) throw new Error(body.error || 'The AI could not sort this report.');
  return body.report;
}

// Sort and keyword controls, plus the button that sorts older reports. `view` is { sort, keyword }.
export function renderSortControls(container, { reports, shared, view, setView, sorting, startSorting }) {
  const section = node('section', 'workspace-ai-sort');
  section.setAttribute('aria-label', 'AI sort');
  const sortedCount = reports.filter(isSorted).length;
  const keywords = keywordCounts(reports);
  if (sortedCount) {
    const row = node('div', 'workspace-ai-controls');
    row.append(select('Sort', view.sort, [['newest', 'Newest first'], ['urgency', 'Most urgent first']],
      value => setView({ sort: value })));
    row.append(select('Keyword', keywords.some(([word]) => word === view.keyword) ? view.keyword : 'All',
      [['All', 'All keywords'], ...keywords.map(([word, count]) => [word, `${word} (${count})`])],
      value => setView({ keyword: value })));
    section.append(row);
  }
  const waiting = reports.filter(canSort);
  if (shared && aiAvailable()) {
    if (sorting.running) {
      section.append(node('p', 'workspace-muted', `Sorting with AI… ${sorting.done} of ${sorting.total}`));
    } else if (waiting.length) {
      section.append(button(`Sort ${waiting.length} report${waiting.length === 1 ? '' : 's'} with AI`,
        () => startSorting(waiting.map(report => report.id)), 'workspace-secondary'));
    }
    if (sorting.error) section.append(node('p', 'workspace-error', sorting.error));
    section.append(node('p', 'workspace-muted', `${sortedCount} of ${reports.length} reports sorted by AI. Urgency and keywords are suggested from each note.`));
  } else if (!sortedCount) {
    section.append(node('p', 'workspace-muted', 'AI sorting by keyword and urgency runs on the deployed site.'));
  }
  container.append(section);
}

// Digest section. `state` is { status: idle | loading | ok | error, data?, error? }.
export function renderDigest(container, { reports, shared, state, setState, openReport }) {
  const section = node('section', 'workspace-digest');
  section.setAttribute('aria-labelledby', 'workspace-digest-title');
  const heading = node('h3', '', 'Report digest');
  heading.id = 'workspace-digest-title';
  section.append(heading);
  if (!shared || !aiAvailable()) {
    section.append(node('p', 'workspace-muted', 'The AI report digest runs on the deployed site, over the shared reports.'));
    container.append(section);
    return;
  }
  const count = Math.min(reports.length, 50);
  section.append(node('p', 'workspace-muted', `Groups the newest ${count} shared reports into patterns, each citing its source reports.`));
  const action = button(state.status === 'loading' ? 'Generating digest…' : `Generate report digest (${count})`, async () => {
    setState({ status: 'loading' });
    try { setState({ status: 'ok', data: await callAi('report-digest', {}) }); }
    catch (error) { setState({ status: 'error', error: error.message }); }
  }, 'workspace-primary');
  action.disabled = state.status === 'loading' || !count;
  const row = node('div', 'workspace-digest-actions');
  row.append(action);
  section.append(row);
  section.append(node('p', 'workspace-digest-disclosure', 'Report notes, street names, problem types, dates and support counts are sent to '
    + 'Amazon Bedrock (Claude) to write the digest. Photos, names, replies and locations are not sent, and emails, phone and IC numbers are removed first.'));
  if (state.status === 'loading') section.append(node('p', 'workspace-muted', 'Asking the AI. This takes up to 25 seconds.'));
  if (state.status === 'error') section.append(node('p', 'workspace-error', state.error));
  if (state.status === 'ok') section.append(digestResult(state.data, { reports, openReport, clear: () => setState({ status: 'idle' }) }));
  container.append(section);
}

function digestResult(data, { reports, openReport, clear }) {
  const { result } = data;
  const known = new Set(reports.map(report => report.id));
  const box = node('div', 'workspace-digest-result');
  box.setAttribute('role', 'region');
  box.setAttribute('aria-label', 'AI-generated report digest');
  const count = data.reports_included;
  box.append(node('p', 'workspace-digest-badge',
    `AI-generated · ${formatGeneratedAt(data.generated_at)} · ${count} report${count === 1 ? '' : 's'} · not an official update`));
  box.append(node('p', 'workspace-digest-overview', result.overview));
  if (result.insufficient_information) box.append(node('p', 'workspace-muted', 'Not enough information to find patterns.'));
  if (result.patterns.length) {
    const list = node('ol', 'workspace-digest-patterns');
    for (const pattern of result.patterns) {
      const item = node('li');
      const head = node('div', 'workspace-digest-pattern-head');
      head.append(node('strong', '', pattern.title),
        node('span', `workspace-digest-confidence confidence-${pattern.confidence}`, `${pattern.confidence} confidence`));
      item.append(head, node('p', '', pattern.summary));
      const mix = urgencyMix(pattern.report_ids, reports);
      if (mix) item.append(node('p', 'workspace-digest-mix', `AI urgency of these reports: ${mix}`));
      const sources = node('div', 'workspace-digest-sources');
      sources.append(node('span', 'workspace-muted', 'Source reports:'));
      for (const id of pattern.report_ids) {
        const source = button(id.length > 16 ? `${id.slice(0, 14)}…` : id, () => openReport(id), 'workspace-digest-source');
        source.setAttribute('aria-label', `Open source report ${id}`);
        source.disabled = !known.has(id);
        sources.append(source);
      }
      item.append(sources);
      list.append(item);
    }
    box.append(list);
  }
  if (result.limitations) box.append(node('p', 'workspace-muted', `Limitations: ${result.limitations}`));
  box.append(node('p', 'workspace-muted', `Written by ${data.model_name}${data.cached ? ' (saved digest: the reports have not changed since)' : ''}. `
    + 'Patterns describe what residents reported and do not change any report.'));
  box.append(button('Clear digest', clear, 'workspace-secondary'));
  return box;
}
