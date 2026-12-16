// Checks for photo moderation. No AWS calls: Rekognition is replaced by a fake. Run: node --test backend/ai/
import test from 'node:test';
import assert from 'node:assert/strict';
import { readModeration, createPhotoModerator, BLOCKED_LABELS } from './moderation.mjs';

const label = (Name, ParentName = '') => ({ Name, ParentName, Confidence: 95 });
const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
const fake = respond => ({ calls: [], async send(command) { this.calls.push(command); return respond(command); } });
const moderator = (respond, extra = {}) => {
  const client = fake(respond);
  const logs = [];
  return { client, logs, photos: createPhotoModerator({ client, makeCommand: input => input, enabled: true,
    log: entry => logs.push(JSON.stringify(entry)), ...extra }) };
};

test('a street photo with no labels or harmless labels is allowed', () => {
  assert.equal(readModeration({ ModerationLabels: [] }).ok, true);
  assert.equal(readModeration({ ModerationLabels: [label('Alcohol'), label('Gambling')] }).ok, true);
  assert.equal(readModeration({}).ok, true);
});

test('a child label is blocked through its parent, and a top-level label directly', () => {
  const graphic = readModeration({ ModerationLabels: [label('Graphic Violence', 'Violence'), label('Violence')] });
  assert.deepEqual([graphic.ok, graphic.labels], [false, ['Violence']]);
  assert.equal(readModeration({ ModerationLabels: [label('Explicit')] }).ok, false);
  assert.equal(readModeration({ ModerationLabels: [label('Nazi Party', 'Hate Symbols')] }).ok, false);
  assert.ok(BLOCKED_LABELS.includes('Visually Disturbing'));
});

test('a clean photo is checked with a minimum confidence and allowed', async () => {
  const { photos, client } = moderator(() => ({ ModerationLabels: [] }));
  assert.deepEqual(await photos.check(bytes), { ok: true, checked: true });
  assert.equal(client.calls[0].MinConfidence, 80);
  assert.equal(client.calls[0].Image.Bytes, bytes);
});

test('a blocked photo is refused and only the label names are logged', async () => {
  const { photos, logs } = moderator(() => ({ ModerationLabels: [label('Explicit')] }));
  assert.deepEqual(await photos.check(bytes), { ok: false, checked: true });
  assert.equal(logs.length, 1);
  assert.match(logs[0], /Explicit/);
});

test('a photo that cannot be checked is refused (fail closed)', async () => {
  const { photos, logs } = moderator(() => { throw new Error('down'); });
  assert.deepEqual(await photos.check(bytes), { ok: false, checked: false });
  assert.match(logs[0], /unavailable/);
});

test('switched off, or with no photo, nothing is called and the photo is allowed', async () => {
  const off = moderator(() => { throw new Error('should not be called'); }, { enabled: false });
  assert.deepEqual(await off.photos.check(bytes), { ok: true, checked: false });
  const none = moderator(() => { throw new Error('should not be called'); });
  assert.deepEqual(await none.photos.check(null), { ok: true, checked: false });
  assert.equal(off.client.calls.length + none.client.calls.length, 0);
});
