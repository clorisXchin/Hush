// Amazon Bedrock Guardrails through the ApplyGuardrail API (this account, same region as the Lambda).
// ApplyGuardrail works on any text or JPEG, so it covers the CendekiAwan gateway path too, which
// cannot carry a guardrail itself. Report text is never logged here.
//
// Failure rules:
//   text   fails open: if the guardrail call fails, the regex redaction in core.mjs has already run.
//   photos fail closed when screening is on (screenPhotos): an unscreened photo is not stored or sent.
// With no GUARDRAIL_ID (local runs, tests) every check passes through unchanged.
// The AWS SDK is loaded on first use, so this module can be checked locally with plain Node.
import { textBlock, imageBlock, groundingBlocks, readGuardrail } from './core.mjs';

const TIMEOUT_MS = 4000;

// client and makeCommand can be replaced in tests; by default the Lambda's bundled SDK is used.
export function createGuard({ client, makeCommand, id, version = 'DRAFT', groundingMode = 'warn', screenPhotos = false, log = entry => console.log(JSON.stringify(entry)) } = {}) {
  const enabled = Boolean(id);
  let bedrock = client ?? null;
  let command = makeCommand ?? null;
  async function load() {
    if (bedrock && command) return;
    const sdk = await import('@aws-sdk/client-bedrock-runtime');
    bedrock ??= new sdk.BedrockRuntimeClient({ maxAttempts: 2, retryMode: 'standard' });
    command ??= input => new sdk.ApplyGuardrailCommand(input);
  }

  async function apply(stage, source, content) {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
    try {
      await load();
      const response = await bedrock.send(command({
        guardrailIdentifier: id, guardrailVersion: version, source, content,
      }), { abortSignal: abort.signal });
      const result = readGuardrail(response);
      // Policy names and actions only. Never report text, photos or model output.
      if (result.intervened) log({ task: 'guardrail', stage, blocked: result.blocked, policies: result.policies });
      return result;
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    enabled,
    groundingMode,

    // Resident note, before it is saved or sent to the AI.
    // -> { text, held, abusive, checked }   held: keep the note away from the AI; abusive: refuse it.
    async note(text, stage = 'note') {
      if (!enabled || !text) return { text, held: false, abusive: false, checked: false };
      try {
        const result = await apply(stage, 'INPUT', [textBlock(text)]);
        return { text: result.masked ?? text, held: result.blocked, abusive: result.abusive, checked: true };
      } catch {
        log({ task: 'guardrail', stage, error: 'unavailable' });
        return { text, held: false, abusive: false, checked: false };
      }
    },

    // Photo bytes (JPEG, metadata already removed). -> { ok, checked }
    // Off unless screenPhotos is set: ApplyGuardrail refuses image blocks in ap-southeast-5, and a
    // fail-closed check there would refuse every photo. Turn it on where image filters exist.
    async photo(bytes) {
      if (!enabled || !screenPhotos || !bytes) return { ok: true, checked: false };
      try {
        const result = await apply('photo', 'INPUT', [imageBlock(bytes)]);
        return { ok: !result.blocked, checked: true };
      } catch {
        log({ task: 'guardrail', stage: 'photo', error: 'unavailable' });
        return { ok: false, checked: false };
      }
    },

    // Model output against the data it was given. -> { grounded, checked, policies }
    // A grounding check that errors never blocks an answer; the cited-id and date checks still ran.
    async grounding({ source, query, answer, stage }) {
      if (!enabled || !answer) return { grounded: true, checked: false, policies: [] };
      try {
        const result = await apply(stage, 'OUTPUT', groundingBlocks({ source, query, answer }));
        return { grounded: !result.blocked, checked: true, policies: result.policies };
      } catch {
        log({ task: 'guardrail', stage, error: 'unavailable' });
        return { grounded: true, checked: false, policies: [] };
      }
    },
  };
}
