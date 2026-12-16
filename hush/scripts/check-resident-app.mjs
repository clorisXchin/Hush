// Syntax-check the resident app's inline scripts (node scripts/check-resident-app.mjs).
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const html = readFileSync(new URL('../moovit-app.html', import.meta.url), 'utf8');
// Inline scripts only (no src attribute), so the external vendor and config scripts are not checked here.
const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(match => match[1]);
if (!scripts.length) {
  console.log('resident app: no inline script found');
  process.exitCode = 1;
}
const dir = mkdtempSync(join(tmpdir(), 'hush-check-'));
try {
  scripts.forEach((source, index) => {
    const file = join(dir, `resident-app-${index}.mjs`);
    writeFileSync(file, source);
    try {
      execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
      console.log(`resident app inline script ${index + 1}: syntax ok`);
    } catch (error) {
      console.log(String(error.stderr).split('\n').slice(0, 6).join('\n'));
      process.exitCode = 1;
    }
  });
} finally {
  rmSync(dir, { recursive: true, force: true });
}
