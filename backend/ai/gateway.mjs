// Calls the CendekiAwan AI gateway (frontier models such as Claude Haiku 5.5 on Amazon Bedrock,
// run by the programme in its own AWS account). Requests are signed with SigV4 using this
// function's own IAM role credentials. No API key and no extra packages.
import { createHash, createHmac } from 'node:crypto';

const sha256 = value => createHash('sha256').update(value, 'utf8').digest('hex');
const hmac = (key, value) => createHmac('sha256', key).update(value, 'utf8').digest();

export class GatewayError extends Error {
  constructor(message, status) { super(message); this.name = 'GatewayError'; this.status = status; }
}

export function signRequest({ url, body, region, service = 'execute-api', credentials, now = new Date() }) {
  const { host, pathname } = new URL(url);
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const day = amzDate.slice(0, 8);
  const payloadHash = sha256(body);
  const headers = {
    'content-type': 'application/json',
    host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
    ...(credentials.sessionToken ? { 'x-amz-security-token': credentials.sessionToken } : {}),
  };
  const names = Object.keys(headers).sort();
  const canonicalUri = pathname.split('/').map(part => encodeURIComponent(decodeURIComponent(part))).join('/');
  const canonical = ['POST', canonicalUri, '', ...names.map(name => `${name}:${headers[name]}`), '', names.join(';'), payloadHash].join('\n');
  const scope = `${day}/${region}/${service}/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256(canonical)].join('\n');
  const key = hmac(hmac(hmac(hmac(`AWS4${credentials.secretAccessKey}`, day), region), service), 'aws4_request');
  const signature = createHmac('sha256', key).update(toSign, 'utf8').digest('hex');
  return {
    ...headers,
    authorization: `AWS4-HMAC-SHA256 Credential=${credentials.accessKeyId}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}`,
  };
}

export async function callGateway({ url, model, system, userText, maxTokens, timeoutMs, images = [], region = 'ap-southeast-5',
  credentials = { accessKeyId: process.env.AWS_ACCESS_KEY_ID, secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY, sessionToken: process.env.AWS_SESSION_TOKEN } }) {
  if (!url || !model) throw new GatewayError('Gateway not configured');
  // Gateway calls take no temperature or topP.
  // Images use the Converse JSON shape, with the JPEG bytes as base64.
  const imageBlocks = images.map(bytes => ({ image: { format: 'jpeg', source: { bytes: Buffer.from(bytes).toString('base64') } } }));
  const body = JSON.stringify({
    modelId: model, stream: false,
    system: [{ text: system }],
    messages: [{ role: 'user', content: [...imageBlocks, { text: userText }] }],
    inferenceConfig: { maxTokens },
  });
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), timeoutMs);
  let response;
  try {
    response = await fetch(url, { method: 'POST', headers: signRequest({ url, body, region, credentials }), body, signal: abort.signal });
  } catch (error) {
    throw new GatewayError(error?.name === 'AbortError' ? 'Gateway timed out' : 'Gateway unreachable', 0);
  } finally {
    clearTimeout(timer);
  }
  let data = null;
  try { data = await response.json(); } catch { /* handled below */ }
  if (!response.ok) throw new GatewayError(`Gateway HTTP ${response.status}`, response.status);
  const text = (data?.output?.message?.content ?? []).map(block => block.text ?? '').join('');
  if (!text) throw new GatewayError('Gateway returned no text', response.status);
  return { text, usage: data.usage ?? {}, stopReason: data.stopReason };
}
