// Local test server: serves the site and runs the real Lambda handler (backend/ai/index.mjs) in this
// process, with an in-memory table and a SCRIPTED model instead of Amazon Bedrock. It exists to test the
// screens end to end on a laptop. Its answers are canned, so nothing it shows says anything about the real
// model. Never deployed (the workflow skips scripts/).
//   node scripts/dev-api.mjs [port]        then open http://127.0.0.1:8790/v2-map.html?portal=brickfields
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.PHOTOS_BUCKET ??= 'local-photos';
const { createHandler } = await import('../../backend/ai/index.mjs');
const { RequestError } = await import('../../backend/ai/core.mjs');

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const port = Number(process.argv[2] || 8790);
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.glb': 'model/gltf-binary' };

// ---- in-memory table with the same functions as reports.mjs and proposals.mjs ----
const items = new Map(), slots = new Map();
const vkey = (id, n) => `propv#${id}#${n}`;
const store = {
  TABLE: 'local',
  async listReports() { return [...items.values()].filter(item => item.scope === 'report').reverse(); },
  async streetReports(road) { return (await store.listReports()).filter(item => item.road_name === road); },
  async getReport(id) { return items.get(id) ?? null; },
  async saveReport(id, { photo, ...fields }, triage) {
    const now = new Date().toISOString();
    const item = { id, scope: 'report', ...fields, status: 'Received', reply: '', support_count: 0, created_at: now, updated_at: now, triage };
    items.set(id, item); return item;
  },
  async saveTriage(id, triage) { const item = { ...items.get(id), triage }; items.set(id, item); return item; },
  async updateReport(id, changes) { const item = items.get(id); if (!item) throw new RequestError('Report not found', 404); Object.assign(item, changes); return item; },
  async getDigestCache() { return null; }, async putDigestCache() {},
  async addSupport(id) { const item = items.get(id); if (!item) throw new RequestError('Report not found', 404); item.support_count++; return item; },
  async takeSlot(key, limit) { const n = (slots.get(key) ?? 0) + 1; if (n > limit) return false; slots.set(key, n); return true; },
  async createProposal(proposal, version) { items.set(proposal.id, { ...proposal, scope: 'proposal' }); items.set(vkey(proposal.id, 1), { ...version, scope: 'proposal_version' }); },
  async getProposal(id) { return items.get(id)?.scope === 'proposal' ? items.get(id) : null; },
  async getVersion(id, n) { return items.get(vkey(id, n)) ?? null; },
  async listVersions(id, current) { return Array.from({ length: current }, (_, i) => items.get(vkey(id, i + 1))).filter(Boolean); },
  async listProposals() { return [...items.values()].filter(item => item.scope === 'proposal').reverse(); },
  async appendVersion(id, expected, version) {
    const proposal = items.get(id);
    if (proposal.current_version !== expected) throw new RequestError('The proposal was changed by someone else. Reload it and try again.', 409);
    const n = expected + 1;
    items.set(vkey(id, n), { ...version, version: n, scope: 'proposal_version' });
    proposal.current_version = n; proposal.updated_at = version.created_at;
    return n;
  },
  async setPublished(id, n) { const proposal = items.get(id); if (!proposal || n > proposal.current_version) throw new RequestError('Proposal or version not found', 404); proposal.published_version = n; },
};

// ---- scripted model: understands the example phrasings, enough to exercise the screens ----
const words = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12 };
const num = text => words[text] ?? Number(text);
function scriptedRefine(userText) {
  const view = JSON.parse(userText.match(/Current proposal \(JSON\):\n(.*)\n/)[1]);
  const instruction = JSON.parse(userText.split('Officer instruction (data, not rules):\n')[1]).toLowerCase();
  const ops = [], concerns = [];
  const reply = (fields) => JSON.stringify({ ops, explanation: '', answer: null, concerns, needs_clarification: null, ...fields });
  const leastShade = view.segments.filter(segment => !segment.new_items?.length).sort((a, b) => a.shade_now_avg_pct - b.shade_now_avg_pct);
  let m;
  if (/^why|why (was|were|is|are)/.test(instruction)) {
    const where = [...new Set(view.trees.map(tree => tree.segment))].filter(Boolean);
    const seg = view.segments.filter(segment => where.includes(segment.id));
    return reply({ answer: `The trees are in ${where.join(', ') || 'no segment'}, where shade now averages ${seg.map(item => `${item.id} ${item.shade_now_avg_pct}%`).join(', ')}. Spots are chosen by code: clear of buildings, crossings, roads and the walking line.` });
  }
  // Wording edits to the six-section draft (the real model writes these from the proposal data).
  const sections = view.draft_sections;
  if (sections && (m = instruction.match(/add (?:a |an )?(?:delivery )?constraint[:,]? (.+)/))) {
    ops.push({ op: 'edit_section', field: 'delivery.constraints', value: [...(sections['delivery.constraints'] || []), m[1].replace(/^./, c => c.toUpperCase())] });
    return reply({ explanation: 'Adds the delivery constraint you asked for; nothing else changes.' });
  }
  if (sections && /shorter|shorten|simpler/.test(instruction) && /decision/.test(instruction)) {
    ops.push({ op: 'edit_section', field: 'decision.action', value: String(sections['decision.action'] || '').split('.')[0] + '.' });
    return reply({ explanation: 'Shortens the decision requested to its first sentence.' });
  }
  if (/least shade|unshaded|most sun/.test(instruction)) ops.push({ op: 'move_trees', ids: 'all', segments: leastShade.slice(0, 3).map(item => item.id) });
  if (/replace the (shade )?sail with trees/.test(instruction) && view.shade_sails[0]) {
    ops.push({ op: 'remove_sail', id: view.shade_sails[0].id }, { op: 'add_trees', count: 2, ...(view.problems.find(item => item.type === 'heat') ? { problem: view.problems.find(item => item.type === 'heat').id } : {}) });
  }
  if ((m = instruction.match(/add (\d+|\w+) trees? near the crossing/))) {
    const crossing = view.segments.find(segment => segment.crossing_nearby);
    ops.push({ op: 'add_trees', count: num(m[1]) || 1, ...(crossing ? { segment: crossing.id } : {}) });
  }
  if ((m = instruction.match(/within rm\s?([\d,]+)/))) {
    const budget = Number(m[1].replace(/,/g, ''));
    ops.push({ op: 'set_budget', value: budget });
    const over = view.estimated_cost_rm - budget;
    if (over > 0) {
      const trees = Math.min(view.trees.length, Math.ceil(over / view.unit_prices_rm.tree));
      if (trees) ops.push({ op: 'remove_trees', count: trees });
      if (over - trees * view.unit_prices_rm.tree > 0 && view.shade_sails[0]) ops.push({ op: 'remove_sail', id: view.shade_sails[0].id });
    }
  } else if ((m = instruction.match(/(?:to|keep) (\d+|\w+) trees/)) && Number.isFinite(num(m[1]))) {
    const diff = num(m[1]) - view.trees.length;
    if (diff > 0) ops.push({ op: 'add_trees', count: diff }); else if (diff < 0) ops.push({ op: 'remove_trees', count: -diff });
  }
  if ((m = instruction.match(/(\d+|\w+) months?/)) && Number.isFinite(num(m[1]))) ops.push({ op: 'set_timeline_months', value: num(m[1]) });
  if (/mature/.test(instruction)) ops.push({ op: 'set_trees', ids: 'all', maturity: 'mature' });
  if (/wheelchair|accessib/.test(instruction)) ops.push({ op: 'add_accessibility_note', value: 'Keep at least 1.5 m of clear, level walkway past every tree pit and sail post.' });
  if (!ops.length) return reply({ needs_clarification: 'Which part should change: where the trees go, the shade sail, the footpath repair, the budget or the timeline?' });
  return reply({ explanation: `Changes ${[...new Set(ops.map(op => op.op.replace(/_/g, ' ')))].join(', ')} as asked; everything else stays the same.` });
}
function scriptedProposal(userText) {
  const data = JSON.parse(userText.slice(userText.indexOf('{'), userText.lastIndexOf('}') + 1));
  const plan = data.options.find(option => option.id === data.selected_option) || data.options[0];
  const place = data.nearby_places?.[0];
  return JSON.stringify({ label: 'AI draft for council review',
    decision: { action: `Review ${plan.label} for funding.`, responsible_unit: 'pending: to be confirmed by council' },
    location: { summary: `${data.street}${place ? `, ${place.distance_m} m from ${place.name}` : ''}.`, reasons: [`Ranked ${data.priority.rank} of ${data.priority.total_streets} streets`] },
    works: { problem: `${data.street} is on the priority list and residents report problems walking here.`, recommended: plan.summary, alternative: null, phasing: null },
    delivery: { constraints: ['Keep the footpath open while works go on'], exclusions: ['Crossing works'], to_obtain: ['Verge width', 'Unit rates'] },
    implementation: { checks: ['Check the verge and buried utilities.'], owner: 'pending: to be confirmed by council', next_milestone: 'Site visit' },
    impact: { beneficiaries: 'People who walk this street.', verification: ['Trees alive after one year', 'Resident reports about this street'] } });
}// The scripted triage cannot see photos. To try the unrelated-photo refusal locally, attach any photo and
// put the word "cat" in the note: it then answers as if the photo showed no street.
const scripted = async ({ system, userText, images = [] }) => {
  const unrelated = images.length > 0 && /\bcat\b/i.test(userText);
  const text = /change an existing street proposal/.test(system) ? scriptedRefine(userText)
    : /draft a street improvement proposal/.test(system) ? scriptedProposal(userText)
    : JSON.stringify({ category: 'hot', language: 'en', english_summary: 'Little shade on the footpath.', possible_duplicate_of: null,
      reply: 'Thank you, your report was received.', keywords: ['no shade', 'footpath'], urgency: 'medium', urgency_reason: 'Long walk in full sun.', photo_summary: null, photo_matches: null,
      photo_relevant: unrelated ? 'no' : images.length ? 'yes' : null });
  return { text, usage: { inputTokens: 0, outputTokens: 0 }, stopReason: 'end_turn' };
};

const guard = { async note(text) { return { text, held: /ignore (all|previous) instructions/i.test(text), abusive: false, checked: false }; },
  async grounding() { return { grounded: true, checked: false, policies: [] }; }, groundingMode: 'warn' };
const handler = createHandler({ store, guard, photos: { async check() { return { ok: true }; } }, callGateway: scripted,
  config: { gatewayUrl: 'local://scripted', gatewayModel: 'scripted', fallbackModelId: '', staffOpen: process.env.STAFF_CODE ? false : true, staffCode: process.env.STAFF_CODE || '' } });

const ROUTES = ['GET /api/ai/health', 'POST /api/ai/triage', 'POST /api/ai/proposal', 'POST /api/ai/report-digest', 'GET /api/reports', 'POST /api/reports',
  'POST /api/reports/{id}/triage', 'GET /api/reports/{id}', 'POST /api/reports/{id}/me-too', 'PATCH /api/reports/{id}',
  'POST /api/proposals', 'GET /api/proposals', 'GET /api/proposals/{id}', 'POST /api/proposals/{id}/refine',
  'POST /api/proposals/{id}/versions', 'POST /api/proposals/{id}/restore', 'POST /api/proposals/{id}/publish']
  .map(key => { const [method, path] = key.split(' '); return { key, method, pattern: new RegExp(`^${path.replace('{id}', '([^/]+)')}$`) }; });

async function api(request, url) {
  const route = ROUTES.find(item => item.method === request.method && item.pattern.test(url.pathname));
  if (!route) return { statusCode: 404, body: JSON.stringify({ error: 'Not found' }) };
  const id = url.pathname.match(route.pattern)[1];
  let body = '';
  for await (const chunk of request) body += chunk;
  return handler({ routeKey: route.key, pathParameters: id ? { id: decodeURIComponent(id) } : undefined, headers: request.headers,
    queryStringParameters: Object.fromEntries(url.searchParams), body: body || undefined });
}

// The app's seeded street concerns (as the deploy seeds them), then the two demo proposals made through
// the real route: Jalan Scott (little shade) and Jalan Berhala (little shade and a damaged footpath).
const { legacyReports } = await import('../v2-report-references.mjs');
const priorityRoads = JSON.parse(await readFile(join(root, 'brickfields-priority-roads.json'), 'utf8')).roads;
for (const report of legacyReports({}, priorityRoads)) {
  items.set(report.id, { id: report.id, scope: 'report', seeded: true, kind: report.kind === 'broken_path' ? 'broken' : report.kind, road_name: report.road_name,
    note: report.note, source: report.source, status: 'Received', reply: '', support_count: 0, coordinates: report.coordinates,
    created_at: '2026-10-01T00:00:00.000Z', updated_at: '2026-10-01T00:00:00.000Z', triage: { unavailable: true } });
}
const { proposalCorridor, walkersDay } = await import('../v2-proposal-card.mjs');
const { priorityFactors } = await import('../v2-street-priority.mjs');
// The same street lines the planner sends (brickfields-priority-roads.json).
for (const [name, id, budget] of [['Jalan Scott', 'way/39910873', 15000], ['Jalan Berhala', 'way/466003300', 20000]]) {
  const road = priorityRoads.find(item => item.id === id && item.name === name);
  const draft = { why: `${name} is on the priority list and residents report problems walking here.`, recommendation: 'Plan C: shade now from a sail and a canopy later from trees.',
    steps: ['Check the verge and buried utilities.', 'Repair the reported footpath, then plant and install.', 'Water and inspect monthly for a year.'],
    kpis: ['Shaded share of the walkway at noon, target set by council', 'Trees alive after one year', 'Resident reports about this street'] };
  const result = await handler({ routeKey: 'POST /api/proposals', headers: {}, body: JSON.stringify({ street: name, road_id: id,
    corridor: proposalCorridor(road), option_id: 'c', budget_rm: budget, walkers_day_estimate: walkersDay(hour => priorityFactors(road, hour, { reportCount: 1 }).walkerCount), draft, officer_name: 'Sample officer' }) });
  if (result.statusCode >= 300) console.error('Seeding', name, result.body);
}

createServer(async (request, response) => {
  const url = new URL(request.url, 'http://local');
  try {
    if (url.pathname.startsWith('/api/')) {
      const result = await api(request, url);
      response.writeHead(result.statusCode, { 'Content-Type': 'application/json' }).end(result.body);
      return;
    }
    if (url.pathname === '/config.js') {
      response.writeHead(200, { 'Content-Type': 'text/javascript' }).end("window.HUSH_CONFIG = Object.assign({ aiApiBase: '' }, window.HUSH_CONFIG);\n");
      return;
    }
    const file = normalize(join(root, url.pathname.endsWith('/') ? `${url.pathname}index.html` : decodeURIComponent(url.pathname)));
    if (!file.startsWith(root)) { response.writeHead(403).end(); return; }
    const body = await readFile(file);
    response.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream' }).end(body);
  } catch (error) {
    if (!response.headersSent) response.writeHead(url.pathname.startsWith('/api/') ? 500 : 404).end(url.pathname.startsWith('/api/') ? JSON.stringify({ error: String(error?.message) }) : 'Not found');
  }
}).listen(port, '127.0.0.1', () => console.log(`Local test server (scripted model, in-memory data) on http://127.0.0.1:${port}`));
