import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { proposalAreaHtml, proposalPrintHtml, proposalInputs, chatHistory, costTableHtml } from './v2-proposal.mjs';
import { fixedPlanForBudget } from './v2-street-plan.mjs';

const plan = fixedPlanForBudget('c', 100000);  // the budget is RM100,000; the plan costs RM84,000
const proposal = {
  label: 'AI draft for council review',
  decision: { action: 'Review Plan C for funding.', responsible_unit: 'pending: to be confirmed by council' },
  location: { summary: 'Near SJK(T) Vivekananda.', reasons: ['Ranked first', 'Two schools'] },
  works: { problem: 'No shade <b>here</b>.', recommended: 'Eight young trees.', alternative: 'Plan A only.', phasing: null },
  delivery: { constraints: ['Pedestrian diversion'], exclusions: ['Crossing works'], to_obtain: ['Unit rates'] },
  implementation: { checks: ['Utility check'], owner: 'pending: to be confirmed by council', next_milestone: 'Site visit' },
  impact: { beneficiaries: 'Pupils and parents.', verification: ['Shade installed'] },
  warnings: ['Mentions 12 months, which is not in the street data. Check before use.'],
};
const run = (extra = {}) => ({
  status: 'done', plan, budget: 100000, street: 'Jalan Thambipillay', proposal, modelName: 'Claude Haiku 4.5',
  request: { segment: { id: 'way/177262722', length_m: 410 }, inputs: proposalInputs({ reportCount: 3 }) },
  rank: { rank: 1, total: 281, hour: '12:00 PM', score: '0.75' }, chat: [], undo: [], ...extra,
});

test('the proposal has all six sections, the AI label and the draft footnote', () => {
  const html = proposalAreaHtml(run(), { selectedPlan: plan, generatedAt: '17 Dec 2026' });
  for (const title of ['Decision requested', 'Location and priority', 'Recommended works and alternative',
    'Preliminary cost and delivery constraints', 'Implementation and handover', 'Expected impact and verification'])
    assert.ok(html.includes(title), title);
  assert.match(html, /AI draft for council review/);
  assert.match(html, /AI can be wrong/);
  assert.match(html, /Mentions 12 months/);
  assert.match(html, /Save as PDF/);
});

test('cost lines and the total come from the plan, not the AI', () => {
  const html = costTableHtml(plan, 100000);
  assert.match(html, /8 young street trees/);
  assert.match(html, /24 m covered walkway/);
  assert.match(html, /1 bus stop shelter/);
  assert.match(html, /Assumed RM2,500 a metre/);
  assert.match(html, /RM84,000/);
  assert.match(html, /RM100,000/);
  assert.match(html, /not contractor quotations/);
});

test('every input shows how Hush knows it', () => {
  const html = proposalAreaHtml(run(), { selectedPlan: plan });
  assert.match(html, /Walkers per hour<\/span><span class="proposal-badge is-estimated">Estimated/);
  assert.match(html, /Pedestrian counts<\/span><span class="proposal-badge is-missing">Missing/);
  assert.match(html, /Resident reports \(3\)/);
});

test('AI and officer text is escaped, never inserted as HTML', () => {
  const html = proposalAreaHtml(run({ chat: [{ role: 'officer', text: '<img src=x onerror=alert(1)>' }] }), { selectedPlan: plan });
  assert.ok(!html.includes('<b>here</b>'));
  assert.ok(!html.includes('<img src=x'));
  assert.match(html, /&lt;img src=x/);
});

test('loading, error and unavailable states each say the plans still work', () => {
  assert.match(proposalAreaHtml(run({ status: 'loading' })), /role="status">Generating your proposal for Plan C/);
  const error = proposalAreaHtml(run({ status: 'error', error: 'AI is busy.' }));
  assert.match(error, /role="alert">AI is busy\. The plans above still work without AI/);
  assert.match(error, /data-proposal-action="retry"/);
  assert.match(proposalAreaHtml(run({ status: 'unavailable' })), /works on the deployed site/);
});

test('choosing another plan offers to update the proposal', () => {
  const other = fixedPlanForBudget('b', 100000);
  assert.match(proposalAreaHtml(run(), { selectedPlan: other }), /Update proposal for Plan B/);
  assert.ok(!proposalAreaHtml(run(), { selectedPlan: plan }).includes('Update proposal'));
});

test('chat shows the restated request, a held notice and undo', () => {
  const html = proposalAreaHtml(run({ undo: [proposal], chat: [
    { role: 'officer', text: 'Shorter checks' },
    { role: 'assistant', understood_as: 'Make the checks shorter.', answer: 'Done.', revised: true, warnings: [] },
    { role: 'held', text: 'A safety check held this message, so the AI did not read it.' },
  ] }), { selectedPlan: plan });
  assert.match(html, /Understood as:<\/b> Make the checks shorter\./);
  assert.match(html, /The proposal above was updated/);
  assert.match(html, /class="proposal-turn is-held" role="status"/);
  assert.match(html, /aria-live="polite"/);
  assert.match(html, /Undo last change/);
  assert.match(html, /maxlength="500"/);
  assert.match(proposalAreaHtml(run({ chatBusy: true }), { selectedPlan: plan }), /textarea[^>]+disabled/);
});

test('chat history keeps the last turns and drops held and error notices', () => {
  const chat = [{ role: 'officer', text: 'a' }, { role: 'assistant', answer: 'b' }, { role: 'held', text: 'x' },
    { role: 'error', text: 'y' }, { role: 'officer', text: 'c' }];
  assert.deepEqual(chatHistory(chat), [{ role: 'officer', text: 'a' }, { role: 'assistant', text: 'b' }, { role: 'officer', text: 'c' }]);
  assert.equal(chatHistory(Array.from({ length: 10 }, (_, i) => ({ role: 'officer', text: String(i) }))).length, 6);
});

test('the print copy carries the street, plan, label and every section, with no chat', () => {
  const html = proposalPrintHtml(run({ chat: [{ role: 'officer', text: 'secret chat' }] }), { generatedAt: '17 Dec', printedAt: '17 Dec' });
  assert.match(html, /Jalan Thambipillay: Plan C, Shade the street/);
  assert.match(html, /AI draft for council review/);
  assert.match(html, /Expected impact and verification/);
  assert.ok(!html.includes('secret chat'));
});

test('the planner has the top-bar button and no draft button left in the street panel', async () => {
  const [page, script] = await Promise.all([readFile(new URL('./v2-map.html', import.meta.url), 'utf8'),
    readFile(new URL('./v2-map.js', import.meta.url), 'utf8')]);
  assert.match(page, /id="draft-proposal-tab"[^>]*>[\s\S]*?Draft proposal<\/button>/);
  assert.match(page, /id="budget-result-proposal"/);
  assert.match(page, /id="proposal-print"/);
  // The street panel shows the street's saved proposal card, but drafting starts only from the top bar or budget flow.
  assert.ok(!script.includes("'Draft proposal'"));
});

test('no design manual or standard is named on the site', async () => {
  const files = ['./v2-proposal.mjs', './v2-map.html', './v2-map.js'];
  const text = (await Promise.all(files.map(file => readFile(new URL(file, import.meta.url), 'utf8')))).join('\n');
  assert.ok(!/MS 1184|JKR|Guidelines for the Design/i.test(text));
});
