// Syntax-check the resident app's inline module script (node scripts/check-resident-app.mjs).
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const html = readFileSync(new URL('../moovit-app.html', import.meta.url), 'utf8');
const module = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1];
const dir = mkdtempSync(join(tmpdir(), 'hush-check-'));
const file = join(dir, 'resident-app.mjs');
writeFileSync(file, module);
try {
  execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
  console.log('resident app module: syntax ok');
} catch (error) {
  console.log(String(error.stderr).split('\n').slice(0, 6).join('\n'));
  process.exitCode = 1;
} finally {
  rmSync(dir, { recursive: true, force: true });
}
