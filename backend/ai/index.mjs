// Lambda handler for POST /api/ai/triage and POST /api/ai/proposal.
// First choice: Claude Haiku 5.5 through the CendekiAwan AI gateway (Amazon Bedrock in the
// programme's account, SigV4-signed with this function's role). Fallback: Claude Haiku 4.5 on
// Amazon Bedrock in this account, through the Converse API.
// Report text, prompts and model output are never logged.
import { BedrockRuntimeClient, ConverseCommand } from '@aws-sdk/client-bedrock-runtime';
import { callGateway } from './gateway.mjs';
import {
  RequestError, parseBody, validateTriageRequest, triageUserMessage, checkTriage,
  validateProposalRequest, proposalUserMessage, checkProposal,
  TRIAGE_SYSTEM_PROMPT, PROPOSAL_SYSTEM_PROMPT,
} from './core.mjs';

const GATEWAY_URL = process.env.GATEWAY_URL;
const GATEWAY_MODEL = process.env.GATEWAY_MODEL;
const FALLBACK_MODEL_ID = process.env.FALLBACK_MODEL_ID;
const MODEL_NAMES = { 'haiku-5.5': 'Claude Haiku 5.5' };
const modelName = id => MODEL_NAMES[id] || (/claude-haiku-4-5/.test(id) ? 'Claude Haiku 4.5' : id);

const TOTAL_BUDGET_MS = 24000; // Lambda timeout is 25 s; API Gateway's limit is 30 s.
// Haiku 5.5 took ~9 s for a full proposal through the gateway; Haiku 4.5 needs ~4–5 s as fallback.
const GATEWAY_BUDGET_MS = { triage: 10000, proposal: 14000 };
const client = new BedrockRuntimeClient({ maxAttempts: 2, retryMode: 'standard' });

const ROUTES = {
  'POST /api/ai/triage': {
    name: 'triage', maxTokens: 300, system: TRIAGE_SYSTEM_PROMPT,
    validate: validateTriageRequest, message: triageUserMessage, check: checkTriage,
  },
  'POST /api/ai/proposal': {
    // Haiku 5.5 on the gateway hit an 800-token cap mid-answer (it counts hidden tokens), so 2,000.
    name: 'proposal', maxTokens: 2000, system: PROPOSAL_SYSTEM_PROMPT,
    validate: validateProposalRequest, message: proposalUserMessage, check: checkProposal,
  },
};

const respond = (statusCode, body) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  body: JSON.stringify(body),
});

async function bedrockFallback(route, userText, timeoutMs) {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), timeoutMs);
  try {
    const response = await client.send(new ConverseCommand({
      modelId: FALLBACK_MODEL_ID,
      system: [{ text: route.system }],
      messages: [{ role: 'user', content: [{ text: userText }] }],
      inferenceConfig: { maxTokens: route.maxTokens, temperature: 0.2 },
    }), { abortSignal: abort.signal });
    const text = (response.output?.message?.content ?? []).map(block => block.text ?? '').join('');
    return { text, usage: response.usage ?? {}, stopReason: response.stopReason };
  } finally {
    clearTimeout(timer);
  }
}

// Ask one model, then check its answer. Throws if the call fails or the answer can't be checked.
async function attempt(route, request, userText, model, call, started, attempts) {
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
    const checked = route.check(result.text, request);
    attempts.push({ model, ok: true, ms: Date.now() - t0, stopReason: result.stopReason, ...usage });
    return { checked, usage };
  } catch (error) {
    attempts.push({ model, ok: false, error: 'InvalidModelOutput', stopReason: result.stopReason, ms: Date.now() - t0, ...usage });
    throw error;
  }
}

export async function handler(event) {
  const started = Date.now();
  const route = ROUTES[event?.routeKey];
  if (!route) return respond(404, { error: 'Not found' });
  let request;
  try {
    request = route.validate(parseBody(event));
  } catch (error) {
    if (error instanceof RequestError) return respond(error.status, { error: error.message });
    return respond(400, { error: 'Invalid request' });
  }
  const userText = route.message(request);
  const attempts = [];
  const finish = (model, { checked, usage }) => {
    console.log(JSON.stringify({ route: route.name, answeredBy: model, ms: Date.now() - started, attempts }));
    return respond(200, { result: checked, model, model_name: modelName(model), generated_at: new Date().toISOString(), usage });
  };

  if (GATEWAY_URL && GATEWAY_MODEL) {
    try {
      return finish(GATEWAY_MODEL, await attempt(route, request, userText, GATEWAY_MODEL, () => callGateway({
        url: GATEWAY_URL, model: GATEWAY_MODEL, system: route.system, userText,
        maxTokens: route.maxTokens, timeoutMs: GATEWAY_BUDGET_MS[route.name],
      }), started, attempts));
    } catch { /* fall back below */ }
  }
  const remaining = TOTAL_BUDGET_MS - (Date.now() - started);
  if (FALLBACK_MODEL_ID && remaining > 3000) {
    try {
      return finish(FALLBACK_MODEL_ID, await attempt(route, request, userText, FALLBACK_MODEL_ID,
        () => bedrockFallback(route, userText, remaining), started, attempts));
    } catch { /* both failed */ }
  }
  console.error(JSON.stringify({ route: route.name, answeredBy: null, ms: Date.now() - started, attempts }));
  const quota = attempts.some(item => item.status === 429 || item.error === 'ThrottlingException');
  return respond(quota ? 503 : 502, { error: quota
    ? 'The AI is busy or today\'s quota is used up. Try again later.'
    : 'AI is unavailable right now. Try again later.' });
}
