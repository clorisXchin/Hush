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

// Labels and label categories from DetectLabels that show a street, footpath or other outdoor place
// where people walk. A photo with labels but none of these (a pet, a meme, a screenshot, food, a
// selfie) is refused as unrelated. Close-ups of damage count: concrete, rubble, cracks, puddles.
export const STREET_LABELS = [
  'Road', 'Street', 'Path', 'Sidewalk', 'Pavement', 'Walkway', 'Footpath', 'Tarmac', 'Asphalt', 'Crosswalk',
  'Zebra Crossing', 'Intersection', 'Alley', 'Alleyway', 'Lane', 'Highway', 'Freeway', 'Bridge', 'Overpass',
  'City', 'Urban', 'Town', 'Neighborhood', 'Downtown', 'Building', 'Architecture', 'Housing', 'Shop', 'Outdoors',
  'Nature', 'Tree', 'Plant', 'Vegetation', 'Grass', 'Park', 'Garden', 'Concrete', 'Brick', 'Cobblestone',
  'Rubble', 'Rock', 'Gravel', 'Soil', 'Dirt', 'Ground', 'Floor', 'Flooring', 'Tile', 'Crack', 'Puddle', 'Flood',
  'Water', 'Drain', 'Sewer', 'Manhole', 'Gutter', 'Curb', 'Kerb', 'Fence', 'Railing', 'Handrail', 'Stairs',
  'Staircase', 'Ramp', 'Pole', 'Lamp Post', 'Street Light', 'Light', 'Traffic Light', 'Road Sign', 'Sign',
  'Bus Stop', 'Shelter', 'Canopy', 'Roof', 'Awning', 'Car', 'Vehicle', 'Motorcycle', 'Transportation',
  'Construction', 'Night', 'Shadow', 'Sky', 'Pedestrian', 'Walking',
];
export const STREET_CATEGORIES = ['Buildings and Architecture', 'Transport and Logistics', 'Nature and Outdoors'];

// Reads a DetectLabels response. -> { relevant, labels } (top label names, for the log)
// With no labels at all the photo is not judged here (the AI check still looks at it).
export function readLabels(response) {
  const labels = (response?.Labels ?? []).filter(label => label?.Name);
  const street = new Set(STREET_LABELS.map(name => name.toLowerCase()));
  const relevant = labels.length === 0 || labels.some(label =>
    street.has(label.Name.toLowerCase())
    || (label.Parents ?? []).some(parent => street.has(String(parent?.Name).toLowerCase()))
    || (label.Categories ?? []).some(category => STREET_CATEGORIES.includes(category?.Name)));
  return { relevant, labels: labels.slice(0, 8).map(label => label.Name) };
}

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

// relevance: also refuse photos that show no street scene (DetectLabels). If that second check fails,
// the photo is not refused for it: the moderation check above is the safety gate and fails closed,
// and the AI check still judges whether the photo shows a street.
export function createPhotoModerator({ client, makeCommand, makeLabelsCommand, enabled = false, relevance = false, minConfidence = 80,
  log = entry => console.log(JSON.stringify(entry)) } = {}) {
  let rekognition = client ?? null;
  let command = makeCommand ?? null;
  let labelsCommand = makeLabelsCommand ?? null;
  async function load() {
    if (rekognition && command && (labelsCommand || !relevance)) return;
    const sdk = await import('@aws-sdk/client-rekognition');
    rekognition ??= new sdk.RekognitionClient({ maxAttempts: 2, retryMode: 'standard' });
    command ??= input => new sdk.DetectModerationLabelsCommand(input);
    labelsCommand ??= input => new sdk.DetectLabelsCommand(input);
  }
  async function streetScene(bytes, signal) {
    if (!relevance) return { relevant: true };
    try {
      const response = await rekognition.send(labelsCommand({ Image: { Bytes: bytes }, MaxLabels: 30, MinConfidence: 60 }), { abortSignal: signal });
      const result = readLabels(response);
      if (!result.relevant) log({ task: 'photo-relevance', unrelated: true, labels: result.labels });
      return result;
    } catch {
      log({ task: 'photo-relevance', error: 'unavailable' });
      return { relevant: true };
    }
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
        const [response, scene] = await Promise.all([
          rekognition.send(command({ Image: { Bytes: bytes }, MinConfidence: minConfidence }), { abortSignal: abort.signal }),
          streetScene(bytes, abort.signal),
        ]);
        const result = readModeration(response);
        if (!result.ok) log({ task: 'photo-moderation', blocked: true, labels: result.labels });
        if (!result.ok) return { ok: false, checked: true, reason: 'unsafe' };
        if (!scene.relevant) return { ok: false, checked: true, reason: 'unrelated' };
        return { ok: true, checked: true };
      } catch {
        log({ task: 'photo-moderation', error: 'unavailable' });
        return { ok: false, checked: false, reason: 'unavailable' };
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
