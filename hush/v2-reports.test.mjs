import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { webcrypto } from 'node:crypto';
import { legacyReports } from './v2-report-references.mjs';

const storage = new Map();
const localStorage = {
  getItem: key => storage.has(key) ? storage.get(key) : null,
  setItem: (key, value) => storage.set(key, value),
};
const window = { fetch: () => { throw Error('API request escaped the local adapter'); } };
runInNewContext(readFileSync('static-api.js', 'utf8'), {
  window, localStorage, location: new URL('http://127.0.0.1:8765/v2-map.html'),
  URL, Response, Promise, Date, crypto: webcrypto, console,
});
const request = async (path, method = 'GET', body) => {
  const response = await window.fetch(path, { method, body: body && JSON.stringify(body) });
  return { status: response.status, body: await response.json() };
};
const coordinates = [101.68452, 3.12985];
const created = await request('/api/reports', 'POST', { kind: 'hot', coordinates, road_name: 'Jalan Tun Sambanthan' });
assert.equal(created.status, 201);
assert.deepEqual(created.body.report.coordinates, coordinates);
const outside = await request('/api/reports', 'POST', { kind: 'hot', coordinates: [101.5185, 3.1854], road_name: 'Elsewhere' });
assert.equal(outside.status, 400, 'Reports outside Brickfields are refused');
const id = created.body.report.id;
const updated = await request(`/api/reports/${id}`, 'PATCH', { status: 'Planned', reply: 'Site visit arranged.' });
assert.equal(updated.body.report.status, 'Planned');
assert.equal(updated.body.report.reply, 'Site visit arranged.');
const read = await request('/api/reports');
assert.equal(read.body.reports.find(item => item.id === id).status, 'Planned');
const archived = legacyReports({ 'R-2041': { status: 'Seen', reply: 'Check shade on site.' } });
assert.equal(archived.length, 7);
assert.equal(archived[0].status, 'Seen');
assert.equal(archived[0].reply, 'Check shade on site.');
assert.equal(archived[0].me_too_count, 0);
assert.equal(archived[6].coordinates, null);
assert.ok(archived.every(item => item.legacy && !item.referenceImage && !item.photo), 'Seeded reports carry no photos');
console.log('Brickfields report creation and developer update passed');
