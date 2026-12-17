// Lambda handler for the Hush API.
// AI: first choice Claude Haiku 5.5 through the CendekiAwan AI gateway (Amazon Bedrock in the
// programme's account, SigV4-signed with this function's role); fallback Claude Haiku 4.5 on
// Amazon Bedrock in this account (Converse API).
// Reports: shared in Amazon DynamoDB (reports.mjs).
// Walking directions: openrouteservice, called from here so the key stays out of the browser (directions.mjs).
// Report text, prompts and model output are never logged.
import { createHash } from 'node:crypto';
import { callGateway } from './gateway.mjs';
import { createGuard } from './guardrails.mjs';
import { createPhotoModerator } from './moderation.mjs';
import {
  RequestError, parseBody, validateTriageRequest, triageUserMessage, checkTriage, triageImages,
  validateProposalRequest, proposalUserMessage, checkProposal, proposalTexts,
  validateProposalChatRequest, proposalChatUserMessage, checkProposalChat,
  digestRecords, digestUserMessage, checkDigest, REPORT_BODY_LIMIT,
  TRIAGE_SYSTEM_PROMPT, PROPOSAL_SYSTEM_PROMPT, PROPOSAL_CHAT_SYSTEM_PROMPT, DIGEST_SYSTEM_PROMPT,
} from './core.mjs';
import { validateDirectionsRequest, createDirections } from './directions.mjs';
import * as realStore from './reports.mjs';
import { publicReport, validateNewReport, streetSummary, newReportId } from './reports.mjs';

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
};
const MODEL_NAMES = { 'haiku-5.5': 'Claude Haiku 5.5' };
const modelName = id => MODEL_NAMES[id] || (/claude-haiku-4-5/.test(id) ? 'Claude Haiku 4.5' : id);

const client = bedrockSdk ? new bedrockSdk.BedrockRuntimeClient({ maxAttempts: 2, retryMode: 'standard' }) : null;

// Amazon Bedrock Guardrails (ApplyGuardrail): screens notes before the AI sees them and
// checks proposal and digest text against the data. Off when GUARDRAIL_ID is not set.
const defaultGuard = createGuard({ client, id: process.env.GUARDRAIL_ID, version: process.env.GUARDRAIL_VERSION,
  groundingMode: process.env.GUARDRAIL_GROUNDING_MODE === 'block' ? 'block' : 'warn' });
// Amazon Rekognition screens photos (Guardrails cannot do images in ap-southeast-5). Off when not set.
const defaultPhotos = createPhotoModerator({ enabled: process.env.PHOTO_MODERATION === 'on' });

const AI = {
  // Keywords and urgency added about 100 tokens to a Malay reply, so 450.
  // Haiku 5.5 counts hidden reasoning in this cap. With a photo and no note (or a note that
  // disagrees with the photo) it used all of 550 before answering, so 1,500.
  triage: { maxTokens: 1500, gatewayMs: 10000, system: TRIAGE_SYSTEM_PROMPT, message: triageUserMessage, check: checkTriage, images: triageImages },
  digest: { maxTokens: 1500, gatewayMs: 14000, system: DIGEST_SYSTEM_PROMPT, message: digestUserMessage, check: checkDigest },
  // Haiku 5.5 on the gateway hit an 800-token cap mid-answer, so 2,000; it takes ~9 s.
  // Six sections are longer than the old five-field draft, so 3,000.
  proposal: { maxTokens: 3000, gatewayMs: 16000, system: PROPOSAL_SYSTEM_PROMPT, message: proposalUserMessage, check: checkProposal },
  // A chat answer can carry a whole revised proposal.
  proposalChat: { maxTokens: 3000, gatewayMs: 16000, system: PROPOSAL_CHAT_SYSTEM_PROMPT, message: proposalChatUserMessage, check: checkProposalChat },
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
  const store = deps.store ?? realStore;
  const TABLE = store.TABLE;
  const guard = deps.guard ?? defaultGuard;
  const photos = deps.photos ?? defaultPhotos;
  const gateway = deps.callGateway ?? callGateway;
  const fallback = deps.fallback ?? bedrockFallback;
  // One instance per handler, so its cache lives as long as the warm Lambda.
  const directions = deps.directions ?? createDirections({ apiKey: process.env.ORS_API_KEY, dailyLimit: config.orsDailyLimit,
    takeSlot: TABLE ? (key, limit, ttl) => store.takeSlot(key, limit, ttl) : undefined });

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
    generated_at: new Date().toISOString(), usage: answer.usage });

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
    if (!photo.ok) return { response: respond(422, { error: 'This photo cannot be used. Choose a different photo.' }) };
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

  const savedTriage = answer => ({ ...answer.checked, model: answer.model, model_name: modelName(answer.model) });

  const ROUTES = {
    'POST /api/ai/triage': async event => {
      const screened = await screenTriage(validateTriageRequest(parseBody(event, REPORT_BODY_LIMIT)));
      if (screened.response) return screened.response;
      const request = await withStreetReports(screened.request);
      const answer = await runAi('triage', request, 24000);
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
      if (!photo.ok) return respond(422, { error: 'This photo cannot be used. Choose a different photo.' });
      if (note.abusive) return respond(422, { error: 'Please rewrite your note without offensive language.' });
      const fields = { ...validated, note: note.text };
      let triage = { unavailable: true };
      // A held note (off-topic or an attack on the AI) is still saved for a person to read, but the AI never sees it.
      if (note.held) triage = { unavailable: true, held: 'guardrail' };
      else if (fields.note.length >= 3 || fields.photo) {
        const request = await withStreetReports({ note: fields.note, street: fields.road_name, existing: [], photo: fields.photo || null });
        const answer = await runAi('triage', request, 15000);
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
    // Staff actions need a sign-in, which this release does not have.
    'PATCH /api/reports/{id}': async () => respond(403, { error: 'Staff sign-in coming soon. Status and replies cannot be changed on the shared site yet.' }),
  };

  async function handler(event) {
    const route = ROUTES[event?.routeKey];
    if (!route) return respond(404, { error: 'Not found' });
    if (event.routeKey.includes('/api/reports') && !TABLE) return respond(503, { error: 'Shared reports are not configured' });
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
