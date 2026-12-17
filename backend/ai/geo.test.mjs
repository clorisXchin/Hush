// The Lambda's geometry (backend/ai/geo/) must be the same code and data as the browser's, or the
// server and the 3D view would disagree about where things go. Fix with: node hush/scripts/build-backend-geo.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SHARED, trimmedMap } from '../../hush/scripts/build-backend-geo.mjs';

test('shared geometry modules in backend/ai/geo match hush/', () => {
  for (const name of SHARED) {
    const source = readFileSync(new URL(`../../hush/${name}`, import.meta.url), 'utf8');
    const copy = readFileSync(new URL(`./geo/${name}`, import.meta.url), 'utf8');
    assert.equal(copy, source, `${name} is out of date`);
  }
});

test('the trimmed map in backend/ai/geo matches hush/brickfields-map.json', () => {
  const copy = JSON.parse(readFileSync(new URL('./geo/brickfields-geo.json', import.meta.url), 'utf8'));
  assert.deepEqual(copy, trimmedMap());
});
