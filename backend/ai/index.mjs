// Lambda handler for the Hush API.
// AI: first choice Claude Haiku 5.5 through the CendekiAwan AI gateway (Amazon Bedrock in the
// programme's account, SigV4-signed with this function's role); fallback Claude Haiku 4.5 on
// Amazon Bedrock in this account (Converse API).
// Reports: shared in Amazon DynamoDB (reports.mjs).
// Report text, prompts and model output are never logged.
import { createHash } from 'node:crypto';
import { BedrockRuntimeClient, ConverseCommand } from '@aws-sdk/client-bedrock-runtime';
import { callGateway } from './gateway.mjs';
import {
  RequestError, parseBody, validateTriageRequest, triageUserMessage, checkTriage, triageImages,
  validateProposalRequest, proposalUserMessage, checkProposal,
  digestRecords, digestUserMessage, checkDigest, REPORT_BODY_LIMIT,
  TRIAGE_SYSTEM_PROMPT, PROPOSAL_SYSTEM_PROMPT, DIGEST_SYSTEM_PROMPT,
} from './core.mjs';
import {
  TABLE, publicReport, validateNewReport, listReports, streetReports, getReport, saveReport,
  addSupport, streetSummary, saveTriage, getDigestCache, putDigestCache, newReportId,
} from './reports.mjs';

const GATEWAY_URL = process.env.GATEWAY_URL;
const GATEWAY_MODEL = process.env.GATEWAY_MODEL;
const FALLBACK_MODEL_ID = process.env.FALLBACK_MODEL_ID;
const MODEL_NAMES = { 'haiku-5.5': 'Claude Haiku 5.5' };
const modelName = id => MODEL_NAMES[id] || (/claude-haiku-4-5/.test(id) ? 'Claude Haiku 4.5' : id);

const client = new BedrockRuntimeClient({ maxAttempts: 2, retryMode: 'standard' });

const AI = {
  // Keywords and urgency added about 100 tokens to a Malay reply, so 450.
  // Haiku 5.5 counts hidden reasoning in this cap. With a photo and no note (or a note that
  // disagrees with the photo) it used all of 550 before answering, so 1,500.
  triage: { maxTokens: 1500, gatewayMs: 10000, system: TRIAGE_SYSTEM_PROMPT, message: triageUserMessage, check: checkTriage, images: triageImages },
  digest: { maxTokens: 1500, gatewayMs: 14000, system: DIGEST_SYSTEM_PROMPT, message: digestUserMessage, check: checkDigest },
  // Haiku 5.5 on the gateway hit an 800-token cap mid-answer, so 2,000; it takes ~9 s.
  proposal: { maxTokens: 2000, gatewayMs: 14000, system: PROPOSAL_SYSTEM_PROMPT, message: proposalUserMessage, check: checkProposal },
};

const respond = (statusCode, body) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  body: JSON.stringify(body),
});

async function bedrockFallback(task, userText, timeoutMs, images = []) {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), timeoutMs);
  try {
    const response = await client.send(new ConverseCommand({
      modelId: FALLBACK_MODEL_ID,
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

// Gateway first, then the Bedrock fallback, within budgetMs. Returns null if both fail.
async function runAi(name, request, budgetMs) {
  const task = AI[name];
  const started = Date.now();
  const userText = task.message(request);
  const images = task.images ? task.images(request) : [];
  const attempts = [];
  const done = answer => {
    console.log(JSON.stringify({ task: name, answeredBy: answer?.model ?? null, ms: Date.now() - started, attempts }));
    return answer ? { ...answer, attempts } : { attempts };
  };
  if (GATEWAY_URL && GATEWAY_MODEL) {
    try {
      return done(await attempt(task, request, GATEWAY_MODEL, () => callGateway({
        url: GATEWAY_URL, model: GATEWAY_MODEL, system: task.system, userText,
        maxTokens: task.maxTokens, timeoutMs: Math.min(task.gatewayMs, budgetMs - 3000), images,
      }), attempts));
    } catch { /* fall back below */ }
  }
  const remaining = budgetMs - (Date.now() - started);
  if (FALLBACK_MODEL_ID && remaining > 3000) {
    try {
      return done(await attempt(task, request, FALLBACK_MODEL_ID, () => bedrockFallback(task, userText, remaining, images), attempts));
    } catch { /* both failed */ }
  }
  return done(null);
}

const aiFailure = attempts => {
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
  const existing = (await streetReports(request.street, 21))
    .filter(item => item.note && item.id !== skipId).slice(0, 20)
    .map(item => ({ id: item.id, note: String(item.note).slice(0, 800) }));
  return { ...request, existing };
}

const savedTriage = answer => ({ ...answer.checked, model: answer.model, model_name: modelName(answer.model) });

const ROUTES = {
  'POST /api/ai/triage': async event => {
    const request = await withStreetReports(validateTriageRequest(parseBody(event, REPORT_BODY_LIMIT)));
    const answer = await runAi('triage', request, 24000);
    return answer.checked ? aiSuccess(answer) : aiFailure(answer.attempts);
  },
  'POST /api/ai/proposal': async event => {
    let request = validateProposalRequest(parseBody(event));
    // Counts and notes come from the shared reports, not from the browser.
    if (TABLE) request = { ...request, ...streetSummary(await streetReports(request.street)) };
    const answer = await runAi('proposal', request, 24000);
    return answer.checked ? aiSuccess(answer) : aiFailure(answer.attempts);
  },
  // Digest of the newest shared reports. Reports are read here, not taken from the browser, so the
  // endpoint cannot be used for other text. The digest is cached until those reports change.
  'POST /api/ai/report-digest': async event => {
    const body = parseBody(event);
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length)
      throw new RequestError('Request must be an empty object');
    if (!TABLE) return respond(503, { error: 'Shared reports are not configured' });
    const reports = digestRecords(await listReports());
    if (!reports.length) return respond(422, { error: 'There are no reports to summarise yet.' });
    const fingerprint = createHash('sha256').update(JSON.stringify(reports)).digest('hex');
    const cached = await getDigestCache();
    if (cached?.fingerprint === fingerprint) {
      console.log(JSON.stringify({ task: 'digest', cached: true }));
      return respond(200, { ...JSON.parse(cached.response), cached: true });
    }
    const answer = await runAi('digest', { reports }, 24000);
    if (!answer.checked) return aiFailure(answer.attempts);
    const response = { result: answer.checked, model: answer.model, model_name: modelName(answer.model),
      generated_at: new Date().toISOString(), reports_included: reports.length, usage: answer.usage };
    await putDigestCache(fingerprint, response);
    return respond(200, { ...response, cached: false });
  },
  'GET /api/reports': async event => {
    const road = event.queryStringParameters?.road;
    if (road !== undefined && (typeof road !== 'string' || road.length > 160)) throw new RequestError('Invalid street');
    return respond(200, { reports: (await listReports({ road })).map(publicReport) });
  },
  'POST /api/reports': async event => {
    const fields = validateNewReport(parseBody(event, REPORT_BODY_LIMIT));
    let triage = { unavailable: true };
    if (fields.note.length >= 3 || fields.photo) {
      // fields.photo is the JPEG with its metadata already removed by validateNewReport.
      const request = await withStreetReports({ note: fields.note, street: fields.road_name, existing: [], photo: fields.photo || null });
      const answer = await runAi('triage', request, 15000);
      if (answer.checked) triage = savedTriage(answer);
    }
    const item = await saveReport(newReportId(), fields, triage);
    console.log(JSON.stringify({ task: 'create-report', ok: true, photo: Boolean(item.photo_key),
      triage: triage.unavailable ? 'unavailable' : 'saved' }));
    return respond(201, { report: publicReport(item) });
  },
  // AI sort for a report saved without keywords and urgency (seeded, or saved when the AI was down).
  // A report is sorted once; later calls return the saved result without calling the AI.
  'POST /api/reports/{id}/triage': async event => {
    const item = await getReport(String(event.pathParameters?.id || '').slice(0, 80));
    if (!item) return respond(404, { error: 'Report not found' });
    if (item.triage?.urgency) return respond(200, { report: publicReport(item) });
    const note = String(item.note || '').trim();
    if (note.length < 3) return respond(422, { error: 'This report has no note for the AI to sort.' });
    const request = await withStreetReports({ note: note.slice(0, 800), street: item.road_name, existing: [] }, item.id);
    const answer = await runAi('triage', request, 24000);
    if (!answer.checked) return aiFailure(answer.attempts);
    return respond(200, { report: publicReport(await saveTriage(item.id, savedTriage(answer))) });
  },
  'GET /api/reports/{id}': async event => {
    const item = await getReport(String(event.pathParameters?.id || '').slice(0, 80));
    return item ? respond(200, { report: publicReport(item) }) : respond(404, { error: 'Report not found' });
  },
  'POST /api/reports/{id}/me-too': async event => {
    const body = parseBody(event);
    const item = await addSupport(String(event.pathParameters?.id || '').slice(0, 80), body?.browser_id);
    return respond(200, { report: publicReport(item) });
  },
  // Staff actions need a sign-in, which this release does not have.
  'PATCH /api/reports/{id}': async () => respond(403, { error: 'Staff sign-in coming soon. Status and replies cannot be changed on the shared site yet.' }),
};

export async function handler(event) {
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
