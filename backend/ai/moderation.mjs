// Photo moderation with Amazon Rekognition DetectModerationLabels (available in ap-southeast-5).
// Bedrock Guardrails cannot screen images in this region, so photos are checked here instead.
// Photos are checked after their metadata is removed and before they are stored or sent to the AI.
//
// Failure rule: if the check is switched on and fails, the photo is refused (fail closed), so an
// unscreened photo is never stored. Photo bytes and labels are never logged, only the label names.
// The AWS SDK is loaded on first use, so this module can be checked locally with plain Node.

const TIMEOUT_MS = 5000;
// Rekognition's top-level categories that make a photo unsuitable for a public street report.
// Child labels (for example "Graphic Violence") come back together with these parents.
export const BLOCKED_LABELS = [
  'Explicit', 'Non-Explicit Nudity of Intimate parts and Kissing', 'Violence', 'Visually Disturbing',
  'Hate Symbols', 'Rude Gestures',
];

// Reads a DetectModerationLabels response. -> { ok, labels } (label names only)
export function readModeration(response, blocked = BLOCKED_LABELS) {
  const names = new Set();
  for (const label of response?.ModerationLabels ?? []) {
    if (label?.Name) names.add(label.Name);
    if (label?.ParentName) names.add(label.ParentName);
  }
  const hits = blocked.filter(name => names.has(name));
  return { ok: hits.length === 0, labels: hits };
}

export function createPhotoModerator({ client, makeCommand, enabled = false, minConfidence = 80, log = entry => console.log(JSON.stringify(entry)) } = {}) {
  let rekognition = client ?? null;
  let command = makeCommand ?? null;
  async function load() {
    if (rekognition && command) return;
    const sdk = await import('@aws-sdk/client-rekognition');
    rekognition ??= new sdk.RekognitionClient({ maxAttempts: 2, retryMode: 'standard' });
    command ??= input => new sdk.DetectModerationLabelsCommand(input);
  }

  return {
    enabled,
    // bytes: JPEG with metadata removed, or null when the report has no photo. -> { ok, checked }
    async check(bytes) {
      if (!enabled || !bytes) return { ok: true, checked: false };
      const abort = new AbortController();
      const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
      try {
        await load();
        const response = await rekognition.send(command({ Image: { Bytes: bytes }, MinConfidence: minConfidence }),
          { abortSignal: abort.signal });
        const result = readModeration(response);
        if (!result.ok) log({ task: 'photo-moderation', blocked: true, labels: result.labels });
        return { ok: result.ok, checked: true };
      } catch {
        log({ task: 'photo-moderation', error: 'unavailable' });
        return { ok: false, checked: false };
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
