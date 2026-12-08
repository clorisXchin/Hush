// Prints the app's seeded street concerns as DynamoDB items, one JSON object per line.
// The deploy workflow writes them to the shared Reports table only when it is empty, with a
// condition on the id, so running it twice adds nothing. Usage: node scripts/seed-reports.mjs
import { readFileSync } from 'node:fs';
import { legacyReports } from '../v2-report-references.mjs';

const roads = JSON.parse(readFileSync(new URL('../brickfields-priority-roads.json', import.meta.url), 'utf8')).roads;
const S = value => ({ S: String(value) });
const N = value => ({ N: String(value) });

for (const report of legacyReports({}, roads)) {
  const item = {
    id: S(report.id), scope: S('report'), seeded: { BOOL: true },
    kind: S(report.kind === 'broken_path' ? 'broken' : report.kind),
    road_name: S(report.road_name), note: S(report.note), source: S(report.source),
    status: S('Received'), reply: S(''), support_count: N(0),
    // Fixed timestamp so the seed is the same on every run. Seeded concerns are sample planning
    // activity, not verified field reports.
    created_at: S('2026-10-01T00:00:00.000Z'), updated_at: S('2026-10-01T00:00:00.000Z'),
    triage: { M: { unavailable: { BOOL: true } } },
  };
  if (Array.isArray(report.coordinates)) item.coordinates = { L: report.coordinates.map(value => N(Number(value.toFixed(6)))) };
  console.log(JSON.stringify(item));
}
