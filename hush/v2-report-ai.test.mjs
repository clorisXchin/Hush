import test from 'node:test';
import assert from 'node:assert/strict';
import { arrangeReports, canSort, isSorted, keywordCounts, urgencyLabel, urgencyMix } from './v2-report-ai.mjs';

const report = (id, urgency, keywords = [], note = 'A note') => ({ id, note,
  triage: urgency ? { urgency, keywords } : { unavailable: true } });
const reports = [
  report('a', 'low', ['shade', 'footpath']),
  report('b', null, [], ''),
  report('c', 'high', ['crossing', 'school route']),
  report('d', 'medium', ['shade']),
  report('e', 'high', ['shade']),
  report('f', null),
];

test('newest keeps the loaded order; most urgent puts high first and unsorted last', () => {
  assert.deepEqual(arrangeReports(reports).map(item => item.id), ['a', 'b', 'c', 'd', 'e', 'f']);
  assert.deepEqual(arrangeReports(reports, { sort: 'urgency' }).map(item => item.id), ['c', 'e', 'd', 'a', 'b', 'f']);
});

test('keyword filter keeps only reports with that keyword', () => {
  assert.deepEqual(arrangeReports(reports, { sort: 'urgency', keyword: 'shade' }).map(item => item.id), ['e', 'd', 'a']);
  assert.deepEqual(arrangeReports(reports, { keyword: 'nothing' }), []);
});

test('keywords are counted once per report, most used first', () => {
  assert.deepEqual(keywordCounts([...reports, report('g', 'low', ['shade', 'shade'])]).slice(0, 2), [['shade', 4], ['crossing', 1]]);
});

test('urgency mix counts the cited reports by their saved AI urgency', () => {
  assert.equal(urgencyMix(['a', 'c', 'e', 'f', 'missing'], reports), '2 high · 1 low');
  assert.equal(urgencyMix(['f'], reports), '');
});

test('only reports with a note and no AI sort can be sorted', () => {
  assert.equal(canSort(reports[5]), true);
  assert.equal(canSort(reports[1]), false);
  assert.equal(canSort(reports[0]), false);
  assert.equal(isSorted(reports[0]), true);
  assert.equal(isSorted({}), false);
  assert.equal(urgencyLabel('high'), 'High urgency');
  assert.equal(urgencyLabel('severe'), '');
});

test('report photos: browser data URLs and shared photo paths only', async () => {
  const { photoSource } = await import('./v2-workspace.mjs');
  assert.equal(photoSource('/report-photos/2fb69de6-3662-4c1a.jpg', ''), '/report-photos/2fb69de6-3662-4c1a.jpg');
  assert.equal(photoSource('/report-photos/abc.jpg', 'https://x.cloudfront.net/'), 'https://x.cloudfront.net/report-photos/abc.jpg');
  assert.equal(photoSource('data:image/jpeg;base64,AAAA'), 'data:image/jpeg;base64,AAAA');
  for (const bad of ['/report-photos/../secret.jpg', 'https://evil.example/a.jpg', 'javascript:alert(1)', '/report-photos/a.png', null])
    assert.equal(photoSource(bad, ''), null);
});
