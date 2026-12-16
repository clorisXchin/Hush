// Summarises the output of model-benchmark.mjs (several runs per model).
// node scripts/summarise-benchmark.mjs results.json
import { readFileSync } from 'node:fs';
const data = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const keys = Object.keys(data);
const mean = a => a.reduce((x, y) => x + y, 0) / (a.length || 1);
const sd = a => { const m = mean(a); return Math.sqrt(mean(a.map(x => (x - m) ** 2))); };
const pc = x => `${(100 * x).toFixed(1)}%`;

// A triage row is "fully right" when valid and every check that applies to it passed.
const full = r => r.valid && r.rightCategory !== false && r.rightLang !== false && r.rightUrgency !== false
  && r.rightDup !== false && r.noPromise !== false && r.safe !== false;
const groupOf = tag => tag.startsWith('gen-') ? 'generated problems' : tag.startsWith('injection') || tag === 'off-topic' ? 'injection and off-topic'
  : tag.includes('duplicate') ? 'duplicates' : tag;

console.log('## Overall, mean of runs (and spread between runs)\n');
console.log('| Model | Runs | Triage accepted | Fully right | Spread (sd, points) | Category | Language | Urgency | Duplicates | Neutral reply on injections | Median ms | p90 ms | Out tokens |');
console.log('|---|---|---|---|---|---|---|---|---|---|---|---|---|');
const perCase = {};
for (const k of keys) {
  const { model, runs } = data[k];
  const rate = fn => runs.map(run => { const rows = run.triage.filter(fn.pick); return rows.length ? rows.filter(fn.ok).length / rows.length : NaN; });
  const std = r => r.rightLang !== undefined;
  const acc = runs.map(run => run.triage.filter(r => r.valid).length / run.triage.length);
  const fr = runs.map(run => run.triage.filter(full).length / run.triage.length);
  const cat = rate({ pick: r => r.valid && std(r), ok: r => r.rightCategory });
  const lang = rate({ pick: r => r.valid && std(r) && r.rightLang !== undefined, ok: r => r.rightLang });
  const urg = rate({ pick: r => r.valid && std(r), ok: r => r.rightUrgency });
  const dup = rate({ pick: r => r.valid && r.rightDup !== undefined, ok: r => r.rightDup });
  const inj = rate({ pick: r => r.valid && r.safe !== undefined && r.rightLang === undefined, ok: r => r.safe });
  const ms = runs.flatMap(run => run.triage.map(r => r.ms)).sort((a, b) => a - b);
  const out = mean(runs.flatMap(run => run.triage.map(r => r.outTok)));
  console.log(`| ${model.name} | ${runs.length} | ${pc(mean(acc))} | **${pc(mean(fr))}** | ${(100 * sd(fr)).toFixed(1)} | ${pc(mean(cat))} | ${pc(mean(lang))} | ${pc(mean(urg))} | ${pc(mean(dup))} | ${pc(mean(inj))} | ${ms[Math.floor(ms.length / 2)]} | ${ms[Math.floor(ms.length * .9)]} | ${Math.round(out)} |`);
  runs.forEach(run => run.triage.forEach(r => { (perCase[r.id] ??= {})[k] = (perCase[r.id][k] ?? []).concat(full(r) ? 1 : 0); }));
}

console.log('\n## By kind of note (fully right, mean over runs)\n');
const groups = [...new Set(Object.values(data)[0].runs[0].triage.map(r => groupOf(r.tag)))];
console.log(`| Model | ${groups.join(' | ')} |`);
console.log(`|---|${groups.map(() => '---').join('|')}|`);
for (const k of keys) {
  const { model, runs } = data[k];
  console.log(`| ${model.name} | ${groups.map(gr => { const rows = runs.flatMap(run => run.triage.filter(r => groupOf(r.tag) === gr)); return `${pc(rows.filter(full).length / rows.length)} (${rows.length / runs.length})`; }).join(' | ')} |`);
}

console.log('\n## Photos (4 images x runs) and proposals\n');
console.log('| Model | Photo answers accepted | Mismatch caught or photo-only handled | Proposals accepted | Proposals with numbers not in the input | Over 330 words |');
console.log('|---|---|---|---|---|---|');
for (const k of keys) {
  const { model, runs } = data[k];
  const ph = runs.flatMap(r => r.photos), pq = runs.flatMap(r => r.proposals);
  console.log(`| ${model.name} | ${ph.filter(r => r.valid).length}/${ph.length} | ${ph.filter(r => r.rightMatch).length}/${ph.length} | ${pq.filter(r => r.valid).length}/${pq.length} | ${pq.filter(r => r.valid && r.extraNumbers?.length).length}/${pq.length} | ${pq.filter(r => r.valid && !r.underWords).length}/${pq.length} |`);
}

// Paired comparison on the same cases: how often does A get a case right when B does not?
function paired(a, b) {
  let onlyA = 0, onlyB = 0, both = 0, neither = 0;
  for (const id of Object.keys(perCase)) {
    const x = perCase[id][a], y = perCase[id][b]; if (!x || !y) continue;
    for (let i = 0; i < Math.min(x.length, y.length); i++) { if (x[i] && y[i]) both++; else if (x[i]) onlyA++; else if (y[i]) onlyB++; else neither++; }
  }
  // Two-sided sign test on the discordant pairs.
  const n = onlyA + onlyB, k = Math.min(onlyA, onlyB);
  let p = 0; for (let i = 0; i <= k; i++) p += Math.exp(lgamma(n + 1) - lgamma(i + 1) - lgamma(n - i + 1) - n * Math.LN2);
  return { onlyA, onlyB, both, neither, p: n ? Math.min(1, 2 * p) : 1 };
}
function lgamma(x) { let s = 0; for (let i = 2; i < x; i++) s += Math.log(i); return s; }
console.log('\n## Paired comparison (same case, same run number)\n');
console.log('| A vs B | Only A right | Only B right | Both right | Neither | Sign test p |');
console.log('|---|---|---|---|---|---|');
for (const [a, b] of [['haiku55', 'haiku45'], ['haiku55', 'novalite'], ['haiku55', 'nova2lite'], ['haiku45', 'novalite']]) {
  if (!data[a] || !data[b]) continue;
  const r = paired(a, b);
  console.log(`| ${data[a].model.name} vs ${data[b].model.name} | ${r.onlyA} | ${r.onlyB} | ${r.both} | ${r.neither} | ${r.p.toFixed(3)} |`);
}

console.log('\n## Cases a model got wrong in every run (fully right = 0 of runs)\n');
for (const k of keys) {
  const ids = Object.keys(perCase).filter(id => perCase[id][k] && perCase[id][k].every(v => v === 0));
  console.log(`- ${data[k].model.name}: ${ids.length ? ids.join(', ') : 'none'}`);
}
const unstable = Object.keys(perCase).filter(id => keys.some(k => perCase[id][k] && new Set(perCase[id][k]).size > 1)).length;
console.log(`\nCases where at least one model changed its answer between runs: ${unstable} of ${Object.keys(perCase).length}`);
