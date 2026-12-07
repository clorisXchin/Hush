// Lambda handler for POST /api/ai/triage and POST /api/ai/proposal.
// Calls Amazon Bedrock with the Converse API using this function's IAM role.
// Report text, prompts and model output are never logged.
import { BedrockRuntimeClient, ConverseCommand } from '@aws-sdk/client-bedrock-runtime';
import {
  RequestError, parseBody, validateTriageRequest, triageUserMessage, checkTriage,
  validateProposalRequest, proposalUserMessage, checkProposal,
  TRIAGE_SYSTEM_PROMPT, PROPOSAL_SYSTEM_PROMPT,
} from './core.mjs';

const MODEL_ID = process.env.MODEL_ID;
// Bedrock throttles Ergo intermittently even far below the token quota, so throttled calls
// are retried with backoff (the SDK's standard retry mode). The route timeout still applies.
const client = new BedrockRuntimeClient({ maxAttempts: 4, retryMode: 'standard' });

const ROUTES = {
  'POST /api/ai/triage': {
    // Ergo spends most output tokens on hidden reasoning: measured ~250 for triage, ~3,100 for a proposal.
    name: 'triage', maxTokens: 1500, timeoutMs: 15000, system: TRIAGE_SYSTEM_PROMPT,
    validate: validateTriageRequest, message: triageUserMessage, check: checkTriage,
  },
  'POST /api/ai/proposal': {
    name: 'proposal', maxTokens: 6000, timeoutMs: 25000, system: PROPOSAL_SYSTEM_PROMPT,
    validate: validateProposalRequest, message: proposalUserMessage, check: checkProposal,
  },
};

const respond = (statusCode, body) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  body: JSON.stringify(body),
});

async function converse(route, userText) {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), route.timeoutMs);
  try {
    const response = await client.send(new ConverseCommand({
      modelId: MODEL_ID,
      system: [{ text: route.system }],
      messages: [{ role: 'user', content: [{ text: userText }] }],
      // Amazon Ergo 1.0 rejects the temperature field, so only the output cap is set.
      inferenceConfig: { maxTokens: route.maxTokens },
    }), { abortSignal: abort.signal });
    // Reasoning models can return reasoning blocks; only the text blocks are the answer.
    const text = (response.output?.message?.content ?? []).map(block => block.text ?? '').join('');
    return { text, usage: response.usage ?? {}, stopReason: response.stopReason };
  } finally {
    clearTimeout(timer);
  }
}

export async function handler(event) {
  const started = Date.now();
  const route = ROUTES[event?.routeKey];
  if (!route) return respond(404, { error: 'Not found' });
  if (!MODEL_ID) {
    console.error(JSON.stringify({ route: route.name, error: 'MODEL_ID not configured' }));
    return respond(503, { error: 'AI is not configured' });
  }
  let request;
  try {
    request = route.validate(parseBody(event));
  } catch (error) {
    if (error instanceof RequestError) return respond(error.status, { error: error.message });
    return respond(400, { error: 'Invalid request' });
  }
  let result;
  try {
    result = await converse(route, route.message(request));
  } catch (error) {
    console.error(JSON.stringify({ route: route.name, error: error?.name || 'BedrockError',
      status: error?.$metadata?.httpStatusCode, ms: Date.now() - started }));
    const timedOut = error?.name === 'AbortError' || error?.name === 'TimeoutError';
    if (timedOut) return respond(504, { error: 'AI took too long. Try again.' });
    if (error?.name === 'ThrottlingException' || error?.name === 'ServiceUnavailableException')
      return respond(503, { error: 'AI is busy right now. Try again in a few seconds.' });
    return respond(502, { error: 'AI is unavailable right now. Try again later.' });
  }
  const usage = { inputTokens: result.usage.inputTokens ?? null, outputTokens: result.usage.outputTokens ?? null };
  try {
    const checked = route.check(result.text, request);
    console.log(JSON.stringify({ route: route.name, ok: true, ms: Date.now() - started, stopReason: result.stopReason, ...usage }));
    return respond(200, { result: checked, model: MODEL_ID, generated_at: new Date().toISOString(), usage });
  } catch {
    console.error(JSON.stringify({ route: route.name, error: 'InvalidModelOutput', stopReason: result.stopReason, ms: Date.now() - started, ...usage }));
    return respond(502, { error: 'AI returned an answer Hush could not check. Try again.' });
  }
}
