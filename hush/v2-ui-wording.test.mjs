// The screens talk about "AI", not about the model or the cloud service behind it. Model names and
// timings stay in the API responses and the CloudWatch logs. Comments may name them; shown text may not.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const shown = readdirSync(new URL('.', import.meta.url))
  .filter(name => /\.(html|mjs|js)$/.test(name) && !/\.test\.mjs$/.test(name));
const withoutComments = text => text
  .replace(/<!--[\s\S]*?-->/g, '')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .split(/\r?\n/).map(line => line.replace(/(^|\s)\/\/\s.*$/, '')).join('\n');

test('no screen names the model or the AI provider', () => {
  const found = [];
  for (const name of shown) {
    const text = withoutComments(readFileSync(new URL(name, import.meta.url), 'utf8'));
    for (const match of text.matchAll(/Bedrock|Claude|Haiku|Anthropic|model_name/g)) found.push(`${name}: ${match[0]}`);
  }
  assert.deepEqual(found, []);
});

test('no screen text calls the site a demo or a prototype', () => {
  const found = [];
  for (const name of shown) {
    const text = withoutComments(readFileSync(new URL(name, import.meta.url), 'utf8'));
    // Prose only (the word on its own); identifiers such as demo:true or demo-r1 are never shown.
    for (const match of text.matchAll(/(['"`>])([^'"`<>\n]*(?:^|\s)(?:demo|prototype)(?:\s|[.,]|$)[^'"`<>\n]*)/gi)) found.push(`${name}: ${match[2].trim()}`);
  }
  assert.deepEqual(found, []);
});
