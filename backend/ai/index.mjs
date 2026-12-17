// Lambda handler for the Hush API.
// AI: first choice Claude Haiku 5.5 through the CendekiAwan AI gateway (Amazon Bedrock in the
// programme's account, SigV4-signed with this function's role); fallback Claude Haiku 4.5 on
// Amazon Bedrock in this account (Converse API).
// Reports: shared in Amazon DynamoDB (reports.mjs).
// Walking directions: openrouteservice, called from here so the key stays out of the browser (directions.mjs).
// Report text, prompts and model output are never logged.
import { createHash, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { callGateway } from './gateway.mjs';
import { createGuard } from './guardrails.mjs';
import { createPhotoModerator } from './moderation.mjs';
import {
  RequestError, parseBody, redact, validateTriageRequest, triageUserMessage, checkTriage, triageImages,
  validateProposalRequest, proposalUserMessage, checkProposal, proposalTexts,
  validateProposalChatRequest, proposalChatUserMessage, checkProposalChat,
  digestRecords, digestUserMessage, checkDigest, REPORT_BODY_LIMIT,
  TRIAGE_SYSTEM_PROMPT, PROPOSAL_SYSTEM_PROMPT, PROPOSAL_CHAT_SYSTEM_PROMPT, DIGEST_SYSTEM_PROMPT,
} from './core.mjs';
import { validateDirectionsRequest, createDirections } from './directions.mjs';
import { REFINE_SYSTEM_PROMPT } from './prompts.mjs';
import * as realStore from './reports.mjs';
import * as realProposals from './proposals.mjs';
import { newProposalId, isProposalId, publicProposal, publicVersion } from './proposals.mjs';
import {
  validateCreate, buildPlan, validateRefine, refineUserMessage, checkRefine, validatePatch, applyPatch, diffPlans,
  planConcerns, officerName, segmentsOf, localSite,
} from './intervention.mjs';
import { siteFromMap, impactRows } from './geo/v2-site.mjs';
import { findConflicts } from './geo/v2-shade.mjs';

// Brickfields buildings, mapped trees, crossings and roads (trimmed from the site's map data), so the
// server places items and checks them with the same code as the browser.
// A change that lowers the shade estimate is pointed out by code, whatever the model says.
const shadeDrop = rows => rows.filter(row => row.field === 'shade_day' && parseFloat(row.after) < parseFloat(row.before))
  .map(row => `Estimated shade through the day goes down, from ${row.before} to ${row.after}.`);

const SITE = siteFromMap(JSON.parse(readFileSync(new URL('./geo/brickfields-geo.json', import.meta.url), 'utf8')));
import { publicReport, validateNewReport, streetSummary, newReportId, STATUSES } from './reports.mjs';

// The Bedrock SDK is always present in Lambda; tolerated when missing so the handler can be tested locally.
const bedrockSdk = await import('@aws-sdk/client-bedrock-runtime').catch(() => null);

const DEFAULTS = {
  gatewayUrl: process.env.GATEWAY_URL,
  gatewayModel: process.env.GATEWAY_MODEL,
  fallbackModelId: process.env.FALLBACK_MODEL_ID,
  // Calls to the AI per day (UTC), across all routes. A hard stop on cost; cached digests do not count.
  aiDailyLimit: Number(process.env.AI_DAILY_LIMIT) || 400,
  // "Me too" supports allowed per report per hour.
  supportsPerHour: 20,
  // Calls to openrouteservice per day (UTC). Its free plan allows 2,000 a day; cached answers do not count.
  orsDailyLimit: Number(process.env.ORS_DAILY_LIMIT) || 1500,
  // Staff access code for status and reply changes. Empty means staff changes are switched off.
  staffCode: process.env.STAFF_CODE || '',
  // Demo switch: 'on' lets anyone make staff changes with no code. Honoured only on a stack deployed with
  // DeployStage=demo, so a production stack can never be opened by this setting.
  deployStage: process.env.DEPLOY_STAGE === 'production' ? 'production' : 'demo',
  staffOpen: process.env.STAFF_OPEN === 'on' && process.env.DEPLOY_STAGE !== 'production',
  proposalOpen: process.env.PROPOSAL_OPEN === 'on' && process.env.DEPLOY_STAGE !== 'production',
  // Wrong staff codes allowed per hour across the site, so the code cannot be guessed by trying.
  staffMissesPerHour: 20,
};
const MODEL_NAMES = { 'haiku-5.5': 'Claude Haiku 5.5' };
const modelName = id => MODEL_NAMES[id] || (/claude-haiku-4-5/.test(id) ? 'Claude Haiku 4.5' : id);

const client = bedrockSdk ? new bedrockSdk.BedrockRuntimeClient({ maxAttempts: 2, retryMode: 'standard' }) : null;

// Amazon Bedrock Guardrails (ApplyGuardrail): screens notes before the AI sees them and
// checks proposal and digest text against the data. Off when GUARDRAIL_ID is not set.
const defaultGuard = createGuard({ client, id: process.env.GUARDRAIL_ID, version: process.env.GUARDRAIL_VERSION,
  groundingMode: process.env.GUARDRAIL_GROUNDING_MODE === 'block' ? 'block' : 'warn' });
// Amazon Rekognition screens photos (Guardrails cannot do images in ap-southeast-5). Off when not set.
const defaultPhotos = createPhotoModerator({ enabled: process.env.PHOTO_MODERATION === 'on',
  relevance: process.env.PHOTO_MODERATION === 'on' && process.env.PHOTO_RELEVANCE !== 'off' });
// Photos that do not show a street are refused, by Rekognition labels or by the AI check.
const UNRELATED_PHOTO = "This photo doesn't show a street or footpath, so it can't be added to a street report. Choose a photo of the problem, or remove the photo.";
const photoRefusal = photo => photo.reason === 'unrelated'
  ? { error: UNRELATED_PHOTO, code: 'photo_unrelated' }
  : { error: 'This photo cannot be used. Choose a different photo.', code: 'photo_refused' };

const AI = {
  // Keywords and urgency added about 100 tokens to a Malay reply, so 450.
  // Haiku 5.5 counts hidden reasoning in this cap. With a photo and no note (or a note that
  // disagrees with the photo) it used all of 550 before answering, so 1,500.
  triage: { maxTokens: 1500, gatewayMs: 10000, system: TRIAGE_SYSTEM_PROMPT, message: triageUserMessage, check: checkTriage, images: triageImages },
  digest: { maxTokens: 1500, gatewayMs: 14000, system: DIGEST_SYSTEM_PROMPT, message: digestUserMessage, check: checkDigest },
  // Haiku 5.5 on the gateway hit an 800-token cap mid-answer, so 2,000; it takes ~9 s.
  // Six sections are longer than the old five-field draft, so 3,000.
  // hedgeMs: if the first choice has not answered by then, the fallback starts too and the first valid answer wins.
  proposal: { maxTokens: 3000, gatewayMs: 12000, hedgeMs: 4500, system: PROPOSAL_SYSTEM_PROMPT, message: proposalUserMessage, check: checkProposal },
  // A chat answer can carry a whole revised proposal.
  proposalChat: { maxTokens: 3000, gatewayMs: 12000, hedgeMs: 4500, system: PROPOSAL_CHAT_SYSTEM_PROMPT, message: proposalChatUserMessage, check: checkProposalChat },
  // A patch for one proposal: a short answer, but Haiku 5.5 counts hidden reasoning in the cap.
  refine: { maxTokens: 1500, gatewayMs: 12000, system: REFINE_SYSTEM_PROMPT, message: refineUserMessage, check: checkRefine },
};

const respond = (statusCode, body) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  body: JSON.stringify(body),
});

async function bedrockFallback(task, userText, timeoutMs, images = [], modelId = DEFAULTS.fallbackModelId) {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), timeoutMs);
  try {
    const response = await client.send(new bedrockSdk.ConverseCommand({
      modelId,
      system: [{ text: task.system }],
      messages: [{ role: 'user', content: [...images.map(bytes => ({ image: { format: 'jpeg', source: { bytes } } })), { text: userText }] }],
      inferenceConfig: { maxTokens: task.maxTokens, temperature: 0.2 },
    }), { abortSignal: abort.signal });
    const text = (response.output?.message?.content ?? []).map(block => block.text ?? '').join('');
    return { text, usage: response.usage ?? {}, stopReason: response.stopReason };
  } finally {
    clearTimeout(timer);
  }
}

// Runs `first`; if it fails, or has not answered within afterMs, `second` runs too. The first valid answer wins.
export async function firstValid(first, second, afterMs) {
  const a = first();
  const early = await Promise.race([a.then(value => ({ value }), error => ({ error })), new Promise(resolve => setTimeout(() => resolve(null), afterMs))]);
  if (early?.value) return early.value;
  const b = second();
  if (early?.error) return b;
  return Promise.any([a, b]);
}

async function attempt(task, request, model, call, attempts) {
  const t0 = Date.now();
  let result;
  try {
    result = await call();
  } catch (error) {
    attempts.push({ model, ok: false, error: error?.name || 'Error', status: error?.status ?? error?.$metadata?.httpStatusCode, ms: Date.now() - t0 });
    throw error;
  }
  const usage = { inputTokens: result.usage.inputTokens ?? null, outputTokens: result.usage.outputTokens ?? null };
  try {
    const checked = task.check(result.text, request);
    attempts.push({ model, ok: true, ms: Date.now() - t0, stopReason: result.stopReason, ...usage });
    return { checked, usage, model };
  } catch (error) {
    attempts.push({ model, ok: false, error: 'InvalidModelOutput', stopReason: result.stopReason, ms: Date.now() - t0, ...usage });
    throw error;
  }
}

// The handler is built from its parts so tests can replace the store, the guardrail, the photo check
// and the models. The exported `handler` at the bottom uses the real ones.
export function createHandler(deps = {}) {
  const config = { ...DEFAULTS, ...deps.config };
  const store = deps.store ?? { ...realStore, ...realProposals };
  const TABLE = store.TABLE;
  const guard = deps.guard ?? defaultGuard;
  const photos = deps.photos ?? defaultPhotos;
  const gateway = deps.callGateway ?? callGateway;
  const fallback = deps.fallback ?? bedrockFallback;
  // One instance per handler, so its cache lives as long as the warm Lambda.
  const directions = deps.directions ?? createDirections({ apiKey: process.env.ORS_API_KEY, dailyLimit: config.orsDailyLimit,
    takeSlot: TABLE ? (key, limit, ttl) => store.takeSlot(key, limit, ttl) : undefined });
  const site = deps.site ?? SITE;

  // Gateway first, then the Bedrock fallback, within budgetMs. Returns null if both fail.
  async function runAi(name, request, budgetMs) {
    const task = AI[name];
    // Daily cap first: the hard stop on AI spend. Without a table there is nothing to count in.
    if (TABLE && !(await store.takeSlot(`ai#${new Date().toISOString().slice(0, 10)}`, config.aiDailyLimit, 172800))) {
      console.log(JSON.stringify({ task: name, capped: true }));
      return { attempts: [], capped: true };
    }
    const started = Date.now();
    const userText = task.message(request);
    const images = task.images ? task.images(request) : [];
    const attempts = [];
    const done = answer => {
      console.log(JSON.stringify({ task: name, answeredBy: answer?.model ?? null, ms: Date.now() - started, attempts }));
      return answer ? { ...answer, attempts } : { attempts };
    };
    const hedgeAfter = config.hedgeMs ?? task.hedgeMs;
    if (hedgeAfter && config.gatewayUrl && config.gatewayModel && config.fallbackModelId) {
      // A slow or failing first choice must not add its whole wait to the officer's. Both models get the same request.
      const viaGateway = () => attempt(task, request, config.gatewayModel, () => gateway({
        url: config.gatewayUrl, model: config.gatewayModel, system: task.system, userText,
        maxTokens: task.maxTokens, timeoutMs: Math.min(task.gatewayMs, budgetMs - 3000), images,
      }), attempts);
      const viaFallback = () => attempt(task, request, config.fallbackModelId,
        () => fallback(task, userText, Math.max(budgetMs - (Date.now() - started), 1000), images, config.fallbackModelId), attempts);
      try { return done(await firstValid(viaGateway, viaFallback, hedgeAfter)); } catch { return done(null); }
    }
    if (config.gatewayUrl && config.gatewayModel) {
      try {
        return done(await attempt(task, request, config.gatewayModel, () => gateway({
          url: config.gatewayUrl, model: config.gatewayModel, system: task.system, userText,
          maxTokens: task.maxTokens, timeoutMs: Math.min(task.gatewayMs, budgetMs - 3000), images,
        }), attempts));
      } catch { /* fall back below */ }
    }
    const remaining = budgetMs - (Date.now() - started);
    if (config.fallbackModelId && remaining > 3000) {
      try {
        return done(await attempt(task, request, config.fallbackModelId, () => fallback(task, userText, remaining, images, config.fallbackModelId), attempts));
      } catch { /* both failed */ }
    }
    return done(null);
  }

  const aiFailure = ({ attempts, capped }) => {
    if (capped) return respond(503, { error: 'The AI has reached its limit for today. Try again tomorrow.' });
    const quota = attempts.some(item => item.status === 429 || item.error === 'ThrottlingException');
    return respond(quota ? 503 : 502, { error: quota
      ? 'The AI is busy or today\'s quota is used up. Try again later.'
      : 'AI is unavailable right now. Try again later.' });
  };
  const aiSuccess = answer => respond(200, { result: answer.checked, model: answer.model, model_name: modelName(answer.model),
    generated_at: new Date().toISOString(), usage: answer.usage, attempts: answer.attempts });

  // Existing reports on the street, for the duplicate check. Read from DynamoDB when it is configured.
  async function withStreetReports(request, skipId = null) {
    if (!TABLE) return request;
    const existing = (await store.streetReports(request.street, 21))
      .filter(item => item.note && item.id !== skipId).slice(0, 20)
      .map(item => ({ id: item.id, note: String(item.note).slice(0, 800) }));
    return { ...request, existing };
  }

  // Screens a triage request with the guardrail. Returns { request } to send on, or { response } to
  // answer with instead. The note that is sent on is the guardrail's masked text.
  async function screenTriage(request, { skipPhoto = false } = {}) {
    const [photo, note] = await Promise.all([skipPhoto ? { ok: true } : photos.check(request.photo), guard.note(request.note, 'triage')]);
    if (!photo.ok) return { response: respond(422, photoRefusal(photo)) };
    if (note.abusive) return { response: respond(422, { error: 'Please rewrite your note without offensive language.' }) };
    if (note.held) return { response: respond(422, { error: 'The AI cannot check this note. A person will read your report.' }) };
    return { request: { ...request, note: note.text } };
  }

  // Checks AI text against the data it was given. Returns a response to send instead when the
  // guardrail is set to block; otherwise adds a warning to the result and returns null.
  async function groundingGate(stage, source, query, result, parts) {
    const check = await guard.grounding({ stage, source, query, answer: parts.filter(Boolean).join('\n') });
    if (check.grounded) return null;
    if (guard.groundingMode === 'block') return respond(502, { error: 'The AI answer could not be checked against the data. Try again later.' });
    result.warnings = [...(result.warnings ?? []), 'Some statements could not be matched to the street or report data. Check before use.'];
    return null;
  }

  // Staff-only actions. Without staff accounts the check is the shared access code in x-staff-code;
  // in the demo switch (staffOpen) there is no check. Returns a response to send, or null to go on.
  async function requireStaff(event) {
    if (!config.staffOpen && !config.staffCode) return respond(403, { error: 'Status and reply changes are switched off on this site.' });
    if (config.staffOpen) return null;
    const digest = value => createHash('sha256').update(String(value ?? '')).digest();
    if (timingSafeEqual(digest(event.headers?.['x-staff-code']), digest(config.staffCode))) return null;
    if (!(await store.takeSlot(`staffmiss#${new Date().toISOString().slice(0, 13)}`, config.staffMissesPerHour, 7200)))
      throw new RequestError('Too many wrong access codes. Try again later.', 429);
    return respond(401, { error: 'Staff access code needed.' });
  }

  // Proposal drafting and changes can be open on a demo site without opening report moderation.
  // Production always requires the staff code, even if a deployment variable is misconfigured.
  async function requireProposalStaff(event) {
    const demoOpen = config.deployStage !== 'production' && (config.proposalOpen || config.staffOpen);
    if (demoOpen) return null;
    return requireStaff(event);
  }

  async function loadProposal(event) {
    const id = String(event.pathParameters?.id || '');
    const proposal = isProposalId(id) ? await store.getProposal(id) : null;
    if (!proposal) throw new RequestError('Proposal not found', 404);
    return proposal;
  }

  const savedTriage = answer => ({ ...answer.checked, model: answer.model, model_name: modelName(answer.model) });

  const ROUTES = {
    // Health check for monitors and the deploy workflow. Reports what is configured and whether the table
    // answers; it never calls a model (no cost) and never returns names, ids or secrets.
    'GET /api/ai/health': async () => {
      const checks = {
        reports_table: TABLE ? 'configured' : 'not_configured',
        primary_model: config.gatewayUrl && config.gatewayModel ? 'configured' : 'not_configured',
        fallback_model: config.fallbackModelId ? 'configured' : 'not_configured',
        guardrail: process.env.GUARDRAIL_ID ? 'on' : 'off',
        staff_editing: config.staffOpen ? 'open_demo' : config.staffCode ? 'code' : 'off',
        proposal_editing: config.deployStage !== 'production' && (config.proposalOpen || config.staffOpen)
          ? 'open_demo' : config.staffCode ? 'code' : 'off',
        deploy_stage: config.deployStage,
        photo_moderation: process.env.PHOTO_MODERATION === 'on' ? 'on' : 'off',
      };
      if (TABLE) {
        try { await store.getDigestCache(); checks.reports_table = 'ok'; } catch { checks.reports_table = 'error'; }
      }
      const ok = checks.reports_table !== 'error' && (checks.primary_model === 'configured' || checks.fallback_model === 'configured');
      return respond(ok ? 200 : 503, { ok, checks, checked_at: new Date().toISOString() });
    },
    'POST /api/ai/triage': async event => {
      const screened = await screenTriage(validateTriageRequest(parseBody(event, REPORT_BODY_LIMIT)));
      if (screened.response) return screened.response;
      const request = await withStreetReports(screened.request);
      const answer = await runAi('triage', request, 24000);
      if (answer.checked?.photo_relevant === 'no') return respond(422, { error: UNRELATED_PHOTO, code: 'photo_unrelated' });
      return answer.checked ? aiSuccess(answer) : aiFailure(answer);
    },
    'POST /api/ai/proposal': async event => {
      let request = validateProposalRequest(parseBody(event));
      // Counts and notes come from the shared reports, not from the browser.
      if (TABLE) request = { ...request, ...streetSummary(await store.streetReports(request.street)) };
      const answer = await runAi('proposal', request, 24000);
      if (!answer.checked) return aiFailure(answer);
      const draft = answer.checked;
      const blocked = await groundingGate('proposal', JSON.stringify(request),
        'Draft a street improvement proposal for the selected option.', draft, proposalTexts(draft));
      return blocked ?? aiSuccess(answer);
    },
    // Questions about a drafted proposal, or requests to change its wording. The message is screened
    // like a resident note; a held message never reaches the model. Costs and the plan stay the app's.
    'POST /api/ai/proposal-chat': async event => {
      const request = validateProposalChatRequest(parseBody(event));
      const screened = await guard.note(request.message, 'proposal-chat');
      if (screened.abusive) return respond(422, { error: 'Please rewrite your message without offensive language.', held: true });
      if (screened.held) return respond(422, { error: 'A safety check held this message, so the AI did not read it. Ask about this proposal or request a change to it.', held: true });
      const answer = await runAi('proposalChat', { ...request, message: screened.text }, 24000);
      if (!answer.checked) return aiFailure(answer);
      const reply = answer.checked;
      if (reply.revised) {
        const blocked = await groundingGate('proposal-chat', JSON.stringify(request.data),
          'Revise the street improvement proposal as the officer asked.', reply.revised, proposalTexts(reply.revised));
        if (blocked) return blocked;
      }
      return aiSuccess(answer);
    },
    // Digest of the newest shared reports. Reports are read here, not taken from the browser, so the
    // endpoint cannot be used for other text. The digest is cached until those reports change.
    'POST /api/ai/report-digest': async event => {
      const body = parseBody(event);
      if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length)
        throw new RequestError('Request must be an empty object');
      if (!TABLE) return respond(503, { error: 'Shared reports are not configured' });
      const reports = digestRecords(await store.listReports());
      if (!reports.length) return respond(422, { error: 'There are no reports to summarise yet.' });
      // The prompt is part of the fingerprint, so changing it never serves an answer written under the old one.
      const fingerprint = createHash('sha256').update(DIGEST_SYSTEM_PROMPT).update(JSON.stringify(reports)).digest('hex');
      const cached = await store.getDigestCache();
      if (cached?.fingerprint === fingerprint) {
        console.log(JSON.stringify({ task: 'digest', cached: true }));
        return respond(200, { ...JSON.parse(cached.response), cached: true });
      }
      const answer = await runAi('digest', { reports }, 24000);
      if (!answer.checked) return aiFailure(answer);
      const digest = answer.checked;
      const blocked = await groundingGate('digest', JSON.stringify(reports),
        'Summarise the patterns in these resident reports.',
        digest, [digest.overview, ...digest.patterns.map(p => p.summary)]);
      if (blocked) return blocked;
      const response = { result: answer.checked, model: answer.model, model_name: modelName(answer.model),
        generated_at: new Date().toISOString(), reports_included: reports.length, usage: answer.usage };
      await store.putDigestCache(fingerprint, response);
      return respond(200, { ...response, cached: false });
    },
    // Walking route between two points: a main route and, when ORS finds one, an alternative.
    'POST /api/directions': async event => {
      const result = await directions(validateDirectionsRequest(parseBody(event)));
      console.log(JSON.stringify({ task: 'directions', routes: result.routes.length, cached: result.cached }));
      return respond(200, { routes: result.routes, source: 'openrouteservice' });
    },
    'GET /api/reports': async event => {
      const road = event.queryStringParameters?.road;
      if (road !== undefined && (typeof road !== 'string' || road.length > 160)) throw new RequestError('Invalid street');
      return respond(200, { reports: (await store.listReports({ road })).map(publicReport) });
    },
    'POST /api/reports': async event => {
      const validated = validateNewReport(parseBody(event, REPORT_BODY_LIMIT));
      // validated.photo is the JPEG with its metadata already removed. Rekognition screens it and the
      // guardrail screens the note; the masked note is what is saved. An unscreened photo is never stored.
      const [photo, note] = await Promise.all([photos.check(validated.photo), guard.note(validated.note, 'report')]);
      if (!photo.ok) return respond(422, photoRefusal(photo));
      if (note.abusive) return respond(422, { error: 'Please rewrite your note without offensive language.' });
      const fields = { ...validated, note: note.text };
      let triage = { unavailable: true };
      // A held note (off-topic or an attack on the AI) is still saved for a person to read, but the AI never sees it.
      if (note.held) triage = { unavailable: true, held: 'guardrail' };
      else if (fields.note.length >= 3 || fields.photo) {
        const request = await withStreetReports({ note: fields.note, street: fields.road_name, existing: [], photo: fields.photo || null });
        const answer = await runAi('triage', request, 15000);
        // The AI looked at the photo and it shows no street: refuse before anything is stored.
        if (answer.checked?.photo_relevant === 'no') {
          console.log(JSON.stringify({ task: 'create-report', ok: false, photo: 'unrelated' }));
          return respond(422, { error: UNRELATED_PHOTO, code: 'photo_unrelated' });
        }
        if (answer.checked) triage = savedTriage(answer);
      }
      const item = await store.saveReport(newReportId(), fields, triage);
      console.log(JSON.stringify({ task: 'create-report', ok: true, photo: Boolean(item.photo_key),
        triage: triage.unavailable ? 'unavailable' : 'saved' }));
      return respond(201, { report: publicReport(item) });
    },
    // AI sort for a report saved without keywords and urgency (seeded, or saved when the AI was down).
    // A report is sorted once; later calls return the saved result without calling the AI.
    'POST /api/reports/{id}/triage': async event => {
      const item = await store.getReport(String(event.pathParameters?.id || '').slice(0, 80));
      if (!item) return respond(404, { error: 'Report not found' });
      if (item.triage?.urgency) return respond(200, { report: publicReport(item) });
      const note = String(item.note || '').trim();
      if (note.length < 3) return respond(422, { error: 'This report has no note for the AI to sort.' });
      const screened = await screenTriage({ note: note.slice(0, 800), street: item.road_name, existing: [], photo: null }, { skipPhoto: true });
      if (screened.response) return screened.response;
      const request = await withStreetReports(screened.request, item.id);
      const answer = await runAi('triage', request, 24000);
      if (!answer.checked) return aiFailure(answer);
      return respond(200, { report: publicReport(await store.saveTriage(item.id, savedTriage(answer))) });
    },
    'GET /api/reports/{id}': async event => {
      const item = await store.getReport(String(event.pathParameters?.id || '').slice(0, 80));
      return item ? respond(200, { report: publicReport(item) }) : respond(404, { error: 'Report not found' });
    },
    'POST /api/reports/{id}/me-too': async event => {
      const body = parseBody(event);
      const id = String(event.pathParameters?.id || '').slice(0, 80);
      // A browser id is made up by the browser, so cap supports per report per hour as well.
      if (/^[A-Za-z0-9-]{1,64}$/.test(id) && !(await store.takeSlot(`metoo#${id}#${new Date().toISOString().slice(0, 13)}`, config.supportsPerHour, 7200)))
        throw new RequestError('Too many supports for this report right now. Try again later.', 429);
      const item = await store.addSupport(id, body?.browser_id);
      return respond(200, { report: publicReport(item) });
    },
    // Staff change a report's status and reply. There are no staff accounts: the request must carry the
    // staff access code (header x-staff-code). With no code configured, staff changes are switched off.
    'PATCH /api/reports/{id}': async event => {
      const refused = await requireStaff(event);
      if (refused) return refused;
      const body = parseBody(event);
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new RequestError('Request must be an object');
      if (Object.keys(body).some(key => !['status', 'reply'].includes(key))) throw new RequestError('Request has unsupported fields');
      const changes = {};
      if (body.status !== undefined) {
        if (!STATUSES.includes(body.status)) throw new RequestError('Invalid status');
        changes.status = body.status;
      }
      if (body.reply !== undefined) {
        if (typeof body.reply !== 'string' || body.reply.length > 800) throw new RequestError('Reply must be text of at most 800 characters');
        changes.reply = redact(body.reply.trim());
      }
      if (!Object.keys(changes).length) throw new RequestError('Nothing to change');
      const id = String(event.pathParameters?.id || '').slice(0, 80);
      console.log(JSON.stringify({ task: 'staff-update', fields: Object.keys(changes) }));
      return respond(200, { report: publicReport(await store.updateReport(id, changes)) });
    },
    // ---- Shared proposals: one structured plan per proposal, saved as numbered versions ------------
    // Reads are open (planning data, no personal details). Every write needs the staff gate. The model
    // only suggests a patch; the server validates it, recalculates cost and positions, and computes the
    // before/after itself. A refine call saves nothing: only an explicit save creates a version.
    'POST /api/proposals': async event => {
      const refused = await requireProposalStaff(event);
      if (refused) return refused;
      if (!TABLE) return respond(503, { error: 'Shared proposals are not configured' });
      const request = validateCreate(parseBody(event, 120_000));
      // Problems come from the street's shared reports, not from the browser.
      const reports = await store.streetReports(request.street);
      // One proposal per street: drafting again, or saving a plan from the budget flow, adds a version.
      const existing = (await store.listProposals()).find(item => item.street === request.street);
      const now = new Date().toISOString();
      if (existing) {
        const current = await store.getVersion(existing.id, existing.current_version);
        const plan = buildPlan({ ...request, draft: request.draft ?? current.plan.draft ?? null,
          walkers_day_estimate: request.walkers_day_estimate ?? current.plan.walkers_day_estimate ?? null }, existing.id, { site, reports });
        const changed = diffPlans(current.plan, plan);
        const version = { proposal_id: existing.id, previous_version: existing.current_version, source: request.draft ? 'ai_generated' : 'plan',
          instruction: '', explanation: request.draft ? 'New draft for this street.' : `Street plan ${request.option_id.toUpperCase()} saved with a budget of RM${request.budget_rm.toLocaleString('en-MY')}.`,
          concerns: planConcerns(plan), changed_fields: changed, officer_name: request.officer_name, created_at: now, plan };
        const number = await store.appendVersion(existing.id, existing.current_version, version);
        console.log(JSON.stringify({ task: 'proposal-update', option: request.option_id, version: number }));
        return respond(200, { proposal: publicProposal({ ...existing, current_version: number, updated_at: now }), version: publicVersion({ ...version, version: number }) });
      }
      const id = newProposalId();
      const plan = buildPlan(request, id, { site, reports });
      const version = { proposal_id: id, version: 1, previous_version: null, source: request.draft ? 'ai_generated' : 'plan',
        instruction: '', explanation: request.draft ? 'First version, from the AI draft.' : 'First version, created from the street plan.', concerns: planConcerns(plan),
        changed_fields: [], officer_name: request.officer_name, created_at: now, plan };
      const proposal = { id, street: request.street, road_id: request.road_id, current_version: 1, published_version: null,
        created_at: now, updated_at: now };
      await store.createProposal(proposal, version);
      console.log(JSON.stringify({ task: 'proposal-create', option: request.option_id }));
      return respond(201, { proposal: publicProposal(proposal), version: publicVersion(version) });
    },
    'GET /api/proposals': async event => {
      if (!TABLE) return respond(503, { error: 'Shared proposals are not configured' });
      const street = event?.queryStringParameters?.street;
      if (street !== undefined && (typeof street !== 'string' || street.length > 160)) throw new RequestError('Invalid street');
      const proposals = (await store.listProposals()).filter(item => street === undefined || item.street === street);
      return respond(200, { proposals: proposals.map(publicProposal) });
    },
    'GET /api/proposals/{id}': async event => {
      if (!TABLE) return respond(503, { error: 'Shared proposals are not configured' });
      const proposal = await loadProposal(event);
      const versions = await store.listVersions(proposal.id, proposal.current_version);
      const asked = event.queryStringParameters?.version;
      const wanted = asked === undefined ? (proposal.published_version ?? proposal.current_version) : Number(asked);
      const selected = versions.find(item => item.version === wanted);
      if (!selected) throw new RequestError('Version not found', 404);
      return respond(200, { proposal: publicProposal(proposal),
        versions: versions.map(item => { const { plan, ...summary } = publicVersion(item); return summary; }),
        selected: publicVersion(selected) });
    },
    'POST /api/proposals/{id}/refine': async event => {
      const refused = await requireProposalStaff(event);
      if (refused) return refused;
      if (!TABLE) return respond(503, { error: 'Shared proposals are not configured' });
      const request = validateRefine(parseBody(event));
      const proposal = await loadProposal(event);
      if (request.base_version !== undefined && request.base_version !== proposal.current_version)
        throw new RequestError('The proposal was changed by someone else. Reload it and try again.', 409);
      const current = await store.getVersion(proposal.id, proposal.current_version);
      const note = await guard.note(request.instruction, 'refine');
      if (note.abusive || note.held) return respond(422, { error: 'This instruction cannot be used. Please reword it.' });
      // An unsaved preview being refined again: its operations are checked and applied first.
      const pending = request.pending ? validatePatch(request.pending, current.plan).patch : { ops: [] };
      const start = pending.ops.length ? applyPatch(current.plan, pending, site).plan : current.plan;
      const local = localSite(site, start.corridor);
      const answer = await runAi('refine', { plan: start, segments: segmentsOf(start, local), instruction: note.text }, 24000);
      if (!answer.checked) return aiFailure(answer);
      const result = answer.checked;
      if (result.needs_clarification) return respond(200, { saved: false, preview: null, needs_clarification: result.needs_clarification });
      if (result.answer && !result.patch.ops.length) return respond(200, { saved: false, preview: null, answer: result.answer });
      // The whole change from the saved version: earlier preview steps plus this one, applied in order.
      const patch = { ops: [...pending.ops, ...validatePatch(result.patch, start).patch.ops] };
      const { plan: after, skipped } = applyPatch(current.plan, patch, site);
      const changed = diffPlans(current.plan, after);
      const impact = impactRows(current.plan, after, local, findConflicts);
      const preview = { base_version: proposal.current_version, patch, changed_fields: [...changed, ...impact],
        explanation: result.explanation, answer: result.answer, ignored: result.ignored, skipped, after_cost_rm: after.cost_rm,
        concerns: [...new Set([...planConcerns(after, result.limited, { before: current.plan, skipped }), ...shadeDrop(impact), ...result.concerns])] };
      // New text from the model (recommendation, steps, KPIs) is checked against the proposal data.
      const texts = patch.ops.filter(op => ['set_recommendation', 'set_steps', 'set_kpis', 'edit_section'].includes(op.op)).flatMap(op => [op.value].flat());
      if (texts.length) {
        const blocked = await groundingGate('refine', JSON.stringify(start), note.text, preview, texts);
        if (blocked) return blocked;
      }
      return respond(200, { saved: false, preview });
    },
    'POST /api/proposals/{id}/versions': async event => {
      const refused = await requireProposalStaff(event);
      if (refused) return refused;
      if (!TABLE) return respond(503, { error: 'Shared proposals are not configured' });
      const body = parseBody(event);
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new RequestError('Request must be an object');
      if (Object.keys(body).some(key => !['base_version', 'patch', 'instruction', 'explanation', 'officer_name'].includes(key)))
        throw new RequestError('Request has unsupported fields');
      const proposal = await loadProposal(event);
      if (body.base_version !== proposal.current_version)
        throw new RequestError('The proposal was changed by someone else. Reload it and try again.', 409);
      const current = await store.getVersion(proposal.id, proposal.current_version);
      // The operations are checked again here and the difference is worked out from the saved plan, so
      // what is stored never depends on what the browser or the model claims.
      const { patch, limited } = validatePatch(body.patch, current.plan);
      const { plan: after, skipped } = applyPatch(current.plan, patch, site);
      const changed = diffPlans(current.plan, after);
      if (!changed.length) throw new RequestError('There is nothing to save');
      const local = localSite(site, after.corridor);
      const version = { proposal_id: proposal.id, previous_version: proposal.current_version, source: 'ai_refined',
        instruction: redact(String(body.instruction ?? '')).slice(0, 500), explanation: redact(String(body.explanation ?? '')).slice(0, 600),
        concerns: planConcerns(after, limited, { before: current.plan, skipped }), changed_fields: [...changed, ...impactRows(current.plan, after, local, findConflicts)],
        officer_name: officerName(body.officer_name), created_at: new Date().toISOString(), plan: after };
      const number = await store.appendVersion(proposal.id, proposal.current_version, version);
      console.log(JSON.stringify({ task: 'proposal-save', version: number, ops: patch.ops.map(op => op.op) }));
      return respond(201, { version: publicVersion({ ...version, version: number }) });
    },
    'POST /api/proposals/{id}/restore': async event => {
      const refused = await requireProposalStaff(event);
      if (refused) return refused;
      if (!TABLE) return respond(503, { error: 'Shared proposals are not configured' });
      const body = parseBody(event);
      if (!body || typeof body !== 'object' || Object.keys(body).some(key => !['version', 'officer_name'].includes(key)))
        throw new RequestError('Request has unsupported fields');
      const proposal = await loadProposal(event);
      const target = await store.getVersion(proposal.id, Number(body.version));
      if (!target) throw new RequestError('Version not found', 404);
      const current = await store.getVersion(proposal.id, proposal.current_version);
      const changed = diffPlans(current.plan, target.plan);
      if (!changed.length) throw new RequestError('That version is the same as the current one, so there is nothing to restore');
      const version = { proposal_id: proposal.id, previous_version: proposal.current_version, source: 'restored', instruction: '',
        explanation: `Restored version ${target.version}.`, concerns: planConcerns(target.plan),
        changed_fields: changed, officer_name: officerName(body.officer_name),
        created_at: new Date().toISOString(), plan: target.plan };
      const number = await store.appendVersion(proposal.id, proposal.current_version, version);
      return respond(201, { version: publicVersion({ ...version, version: number }) });
    },
    'POST /api/proposals/{id}/publish': async event => {
      const refused = await requireProposalStaff(event);
      if (refused) return refused;
      if (!TABLE) return respond(503, { error: 'Shared proposals are not configured' });
      const body = parseBody(event);
      if (!body || typeof body !== 'object' || Object.keys(body).some(key => key !== 'version')) throw new RequestError('Request has unsupported fields');
      const proposal = await loadProposal(event);
      const number = body.version === undefined ? proposal.current_version : Number(body.version);
      if (!Number.isInteger(number) || number < 1) throw new RequestError('Version is invalid');
      await store.setPublished(proposal.id, number);
      console.log(JSON.stringify({ task: 'proposal-publish', version: number }));
      return respond(200, { proposal: publicProposal(await store.getProposal(proposal.id)) });
    },
  };

  async function handler(event) {
    const route = ROUTES[event?.routeKey];
    if (!route) return respond(404, { error: 'Not found' });
    if (/\/api\/(reports|proposals)/.test(event.routeKey) && !TABLE) return respond(503, { error: 'Shared reports are not configured' });
    try {
      return await route(event);
    } catch (error) {
      if (error instanceof RequestError) return respond(error.status, { error: error.message });
      console.error(JSON.stringify({ routeKey: event.routeKey, error: error?.name || 'Error' }));
      return respond(500, { error: 'Something went wrong. Try again.' });
    }
  }
  return handler;
}

export const handler = createHandler();
