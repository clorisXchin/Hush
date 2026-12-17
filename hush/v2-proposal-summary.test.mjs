// The proposal detail shows a short report: six sections for a six-section draft, and older drafts still read.
import test from 'node:test';
import assert from 'node:assert/strict';
import { proposalSummary } from './v2-proposal-review.mjs';

const SIX = {
  decision: { action: 'Approve Plan C for a site survey.', responsible_unit: 'Landscape unit' },
  location: { summary: 'Jalan Scott, 560 m from NU Sentral.', reasons: ['Ranked 254 of 281'] },
  works: { problem: 'Little shade.', recommended: 'Plant eight trees.', alternative: null, phasing: null },
  delivery: { constraints: ['Keep the footpath open'], exclusions: ['Crossing works'], to_obtain: ['Verge width'] },
  implementation: { checks: ['Check utilities'], owner: null, next_milestone: 'Site survey' },
  impact: { beneficiaries: 'People walking to the temples.', verification: ['Trees planted'] },
  inputs: [{ name: 'Walkers per hour', status: 'Estimated' }],
};

test('a six-section draft gives six sections in reading order, with the input labels', () => {
  const sections = proposalSummary(SIX);
  assert.deepEqual(sections.map(section => section.title.slice(0, 2)), ['1.', '2.', '3.', '4.', '5.', '6.']);
  assert.ok(sections[1].lines.some(line => line.includes('Walkers per hour (estimated)')));
  assert.ok(sections[3].lines.includes('To obtain: Verge width') && sections[3].lines.includes('Excluded: Crossing works'));
  assert.ok(sections[2].lines.includes('Recommended: Plant eight trees.'));
});

test('empty parts are left out, and a missing draft gives nothing to show', () => {
  assert.deepEqual(proposalSummary(null), []);
  const sparse = proposalSummary({ ...SIX, delivery: { constraints: [], exclusions: [], to_obtain: [] } });
  assert.equal(sparse.length, 5);
});

test('an older draft (why, recommendation, steps, KPIs) still reads', () => {
  const sections = proposalSummary({ why: 'Busy street.', recommendation: 'Add trees.', steps: ['Survey'], kpis: ['Trees planted'] });
  assert.deepEqual(sections.map(section => section.title), ['Why this street', 'Recommendation', 'Site checks', 'What the council can check']);
});
