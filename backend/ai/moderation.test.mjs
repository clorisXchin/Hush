// Checks for photo moderation. No AWS calls: Rekognition is replaced by a fake. Run: node --test backend/ai/
import test from 'node:test';
import assert from 'node:assert/strict';
import { readModeration, readLabels, createPhotoModerator, BLOCKED_LABELS } from './moderation.mjs';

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
  assert.deepEqual(await photos.check(bytes), { ok: false, checked: true, reason: 'unsafe' });
  assert.equal(logs.length, 1);
  assert.match(logs[0], /Explicit/);
});

test('a photo that cannot be checked is refused (fail closed)', async () => {
  const { photos, logs } = moderator(() => { throw new Error('down'); });
  assert.deepEqual(await photos.check(bytes), { ok: false, checked: false, reason: 'unavailable' });
  assert.match(logs[0], /unavailable/);
});

test('switched off, or with no photo, nothing is called and the photo is allowed', async () => {
  const off = moderator(() => { throw new Error('should not be called'); }, { enabled: false });
  assert.deepEqual(await off.photos.check(bytes), { ok: true, checked: false });
  const none = moderator(() => { throw new Error('should not be called'); });
  assert.deepEqual(await none.photos.check(null), { ok: true, checked: false });
  assert.equal(off.client.calls.length + none.client.calls.length, 0);
});

// Street-scene check (DetectLabels).
const named = (Name, extra = {}) => ({ Name, Confidence: 90, ...extra });
test('labels: a cat meme is unrelated; street, damage close-ups and night streets are not', () => {
  assert.equal(readLabels({ Labels: [named('Cat'), named('Animal'), named('Pet'), named('Text'), named('Kitten')] }).relevant, false);
  assert.equal(readLabels({ Labels: [named('Food'), named('Pizza')] }).relevant, false);
  assert.equal(readLabels({ Labels: [named('Rubble'), named('Concrete')] }).relevant, true);
  assert.equal(readLabels({ Labels: [named('Night'), named('Light')] }).relevant, true);
  assert.equal(readLabels({ Labels: [named('Hole', { Categories: [{ Name: 'Buildings and Architecture' }] })] }).relevant, true);
  assert.equal(readLabels({ Labels: [named('Slab', { Parents: [{ Name: 'Path' }] })] }).relevant, true);
  assert.equal(readLabels({ Labels: [] }).relevant, true); // nothing to judge: left to the AI check
});
const both = (moderation, labels) => command => (command.MaxLabels ? labels(command) : moderation(command));
const relevanceModerator = respond => {
  const client = fake(respond);
  const logs = [];
  return { client, logs, photos: createPhotoModerator({ client, makeCommand: input => input, makeLabelsCommand: input => input,
    enabled: true, relevance: true, log: entry => logs.push(JSON.stringify(entry)) }) };
};
test('with the street check on, an unrelated photo is refused with reason unrelated and label names logged', async () => {
  const { photos, logs } = relevanceModerator(both(() => ({ ModerationLabels: [] }), () => ({ Labels: [named('Cat'), named('Text')] })));
  assert.deepEqual(await photos.check(bytes), { ok: false, checked: true, reason: 'unrelated' });
  assert.match(logs.join(), /photo-relevance.*Cat/);
});
test('with the street check on, unsafe wins, a street photo passes, and a failed label call does not refuse', async () => {
  const unsafe = relevanceModerator(both(() => ({ ModerationLabels: [label('Explicit')] }), () => ({ Labels: [named('Road')] })));
  assert.equal((await unsafe.photos.check(bytes)).reason, 'unsafe');
  const street = relevanceModerator(both(() => ({ ModerationLabels: [] }), () => ({ Labels: [named('Sidewalk')] })));
  assert.deepEqual(await street.photos.check(bytes), { ok: true, checked: true });
  const down = relevanceModerator(both(() => ({ ModerationLabels: [] }), () => { throw new Error('throttled'); }));
  assert.deepEqual(await down.photos.check(bytes), { ok: true, checked: true });
});
