// The proposal detail shows a short report: six sections for a six-section draft, and older drafts still read.
import test from 'node:test';
import assert from 'node:assert/strict';
import { brief, changeSummary, proposalSummary } from './v2-proposal-review.mjs';

const SIX = {
  decision: { action: 'Approve Plan C for a site survey.', responsible_unit: 'Landscape unit' },
  location: { summary: 'Jalan Scott, 560 m from NU Sentral.', reasons: ['Ranked 254 of 281'] },
  works: { problem: 'Little shade.', recommended: 'Plant eight trees.', alternative: null, phasing: null },
  delivery: { constraints: ['Keep the footpath open'], exclusions: ['Crossing works'], to_obtain: ['Verge width'] },
  implementation: { checks: ['Check utilities'], owner: null, next_milestone: 'Site survey' },
  impact: { beneficiaries: 'People walking to the temples.', verification: ['Trees planted'] },
  inputs: [{ name: 'Walkers per hour', status: 'Estimated' }],
};

test('a six-section draft gives six short sections, with the inputs counted', () => {
  const sections = proposalSummary({ ...SIX, inputs: [{ name: 'a', status: 'Measured' }, { name: 'b', status: 'Estimated' }, { name: 'c', status: 'Missing' }, { name: 'd', status: 'Reported' }] });
  assert.deepEqual(sections.map(section => section.title.slice(0, 2)), ['1.', '2.', '3.', '4.', '5.', '6.']);
  assert.ok(sections[1].lines.includes('Inputs: 2 measured or reported, 1 estimated, 1 missing'));
  assert.ok(sections[3].lines.includes('1 constraint · 1 to obtain · 1 exclusion'));
  assert.ok(sections[2].lines[0].startsWith('Plant eight trees'));
  for (const section of sections) assert.ok(section.lines.length <= 2, `${section.title} stays at two lines`);
});

test('a long AI draft is cut to a sentence or a word, never to a wall of text', () => {
  const long = 'Install one 5 m × 3 m shade sail at a suitable walking point on the street. Total cost RM 8,000 within the RM 15,000 budget, with siting and contingency, subject to survey.';
  assert.equal(brief(long, 90), 'Install one 5 m × 3 m shade sail at a suitable walking point on the street.');
  assert.equal(brief('short'), 'short');
  const words = brief('word '.repeat(60), 40);
  assert.ok(words.length <= 41 && words.endsWith('…'));
  const sections = proposalSummary({ ...SIX, works: { ...SIX.works, recommended: long.repeat(3) } });
  assert.ok(sections[2].lines[0].length <= 150);
  const total = sections.flatMap(section => section.lines).join(' ').length;
  assert.ok(total < 700, `the whole summary is ${total} characters`);
});

test('a version lists which parts changed, not the old and new text', () => {
  const rows = [{ field: 'draft:decision.action', label: 'Decision requested', before: 'x'.repeat(200), after: 'y'.repeat(200) },
    { field: 'draft:location.summary', label: 'Location' }, { field: 'recommendation', label: 'Recommended works' },
    { field: 'steps', label: 'Site checks' }, { field: 'kpis', label: 'What the council can check' }, { field: 'cost_rm', label: 'Estimated cost' }];
  const line = changeSummary(rows);
  assert.equal(line, 'Decision requested, Location, Recommended works, Site checks and 2 more');
  assert.ok(!/x{10}|y{10}/.test(line));
  assert.equal(changeSummary([]), '');
});

test('empty parts are left out, and a missing draft gives nothing to show', () => {
  assert.deepEqual(proposalSummary(null), []);
  const sparse = proposalSummary({ ...SIX, implementation: { checks: [], owner: null, next_milestone: null } });
  assert.equal(sparse.length, 5);
});

test('an older draft (why, recommendation, steps, KPIs) still reads', () => {
  const sections = proposalSummary({ why: 'Busy street.', recommendation: 'Add trees.', steps: ['Survey'], kpis: ['Trees planted'] });
  assert.deepEqual(sections.map(section => section.title), ['Why this street', 'Recommendation', 'Site checks', 'What the council can check']);
});
