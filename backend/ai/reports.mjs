// Shared resident reports in Amazon DynamoDB.
// Table: partition key id. Index by_road (road_name, created_at) and by_time (scope, created_at).
// No reporter names, contact details or IP addresses are stored.
import { randomUUID } from 'node:crypto';
import { KINDS, RequestError, redact, decodePhoto } from './core.mjs';

// The AWS SDK is always present in Lambda. It is loaded here and tolerated when missing, so the pure
// functions in this file (and the handler tests) can run with plain Node on a laptop.
const sdk = await Promise.all([import('@aws-sdk/client-dynamodb'), import('@aws-sdk/lib-dynamodb'), import('@aws-sdk/client-s3')])
  .then(([a, b, c]) => ({ ...a, ...b, ...c }), () => ({}));
const { DynamoDBClient, DynamoDBDocumentClient, GetCommand, PutCommand, UpdateCommand, QueryCommand, S3Client, PutObjectCommand } = sdk;

export const TABLE = process.env.REPORTS_TABLE;
// Private bucket for report photos, served by CloudFront at /report-photos/<report id>.jpg.
export const PHOTOS_BUCKET = process.env.PHOTOS_BUCKET;
const s3 = PHOTOS_BUCKET && S3Client ? new S3Client({}) : null;
const db = TABLE && DynamoDBClient ? DynamoDBDocumentClient.from(new DynamoDBClient({}), { marshallOptions: { removeUndefinedValues: true } }) : null;

const NOTE_LIMIT = 800;
// Same Brickfields bounds static-api.js uses.
const validPoint = point => Array.isArray(point) && point.length === 2 && point.every(Number.isFinite)
  && point[0] >= 101.6775 && point[0] <= 101.6955 && point[1] >= 3.1215 && point[1] <= 3.1405;

export function publicReport(item) {
  // held: a Bedrock guardrail kept the note away from the AI, so a person should read it.
  const triage = item.triage?.unavailable ? { unavailable: true, held: Boolean(item.triage.held) }
    : item.triage ? { category: item.triage.category, language: item.triage.language,
      english_summary: item.triage.english_summary, possible_duplicate_of: item.triage.possible_duplicate_of ?? null,
      reply: item.triage.reply, model_name: item.triage.model_name,
      keywords: Array.isArray(item.triage.keywords) ? item.triage.keywords : [],
      urgency: item.triage.urgency ?? null, urgency_reason: item.triage.urgency_reason ?? null,
      photo_summary: item.triage.photo_summary ?? null, photo_matches: item.triage.photo_matches ?? null } : null;
  return {
    id: item.id, kind: item.kind, road_name: item.road_name, note: item.note || '',
    sample: Boolean(item.seeded),
    // Rounded to 3 decimals (about 100 m): the public list does not need the exact point.
    coordinates: Array.isArray(item.coordinates) ? item.coordinates.map(value => Number(Number(value).toFixed(3))) : null,
    source: item.source, status: item.status, reply: item.reply || '',
    photo: typeof item.photo_key === 'string' ? `/${item.photo_key}` : null,
    me_too_count: Number(item.support_count) || 0,
    created_at: item.created_at, updated_at: item.updated_at, triage,
  };
}

export function validateNewReport(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new RequestError('Request must be an object');
  const extra = Object.keys(body).filter(key => !['kind', 'coordinates', 'road_name', 'note', 'source', 'photo'].includes(key));
  if (extra.length) throw new RequestError('Request has unsupported fields');
  if (!KINDS.includes(body.kind) || !validPoint(body.coordinates))
    throw new RequestError('Choose a valid problem and location inside Brickfields');
  const road = typeof body.road_name === 'string' ? redact(body.road_name.trim()) : '';
  if (!road || road.length > 160) throw new RequestError('Choose a street');
  if (body.note !== undefined && typeof body.note !== 'string') throw new RequestError('note must be text');
  const note = (body.note || '').trim();
  if (note.length > NOTE_LIMIT) throw new RequestError('note is too long');
  if (body.kind === 'other' && !note) throw new RequestError('Describe the problem');
  const source = typeof body.source === 'string' && body.source.trim() ? redact(body.source.trim().slice(0, 40)) : 'Resident app';
  // A photo is checked and stripped of its metadata here; it is stored in S3, not in the table.
  const photo = body.photo === undefined || body.photo === null || !PHOTOS_BUCKET ? null : decodePhoto(body.photo);
  return { kind: body.kind, coordinates: body.coordinates.map(value => Number(value.toFixed(6))),
    road_name: road, note: redact(note), source, photo };
}

export async function listReports({ road } = {}) {
  const params = road
    ? { IndexName: 'by_road', KeyConditionExpression: 'road_name = :r', ExpressionAttributeValues: { ':r': road } }
    // "scope" is a DynamoDB reserved word, so it needs an attribute name placeholder.
    : { IndexName: 'by_time', KeyConditionExpression: '#scope = :s', ExpressionAttributeNames: { '#scope': 'scope' },
      ExpressionAttributeValues: { ':s': 'report' } };
  const items = [];
  let ExclusiveStartKey;
  do {
    const page = await db.send(new QueryCommand({ TableName: TABLE, ScanIndexForward: false, ExclusiveStartKey, ...params }));
    items.push(...(page.Items || []));
    ExclusiveStartKey = page.LastEvaluatedKey;
  } while (ExclusiveStartKey && items.length < 500);
  return items;
}

// All reports on a street, including the seeded street concerns, for duplicate checks and proposals.
export async function streetReports(road, limit = 50) {
  const page = await db.send(new QueryCommand({ TableName: TABLE, IndexName: 'by_road', ScanIndexForward: false,
    KeyConditionExpression: 'road_name = :r', ExpressionAttributeValues: { ':r': road }, Limit: limit }));
  return page.Items || [];
}

// Only resident reports; the table also holds the cached report digest (scope "cache").
export async function getReport(id) {
  const result = await db.send(new GetCommand({ TableName: TABLE, Key: { id } }));
  return result.Item?.scope === 'report' ? result.Item : null;
}

// Saves the AI sort for one report. Status, reply and updated_at are left as they are.
export async function saveTriage(id, triage) {
  const result = await db.send(new UpdateCommand({ TableName: TABLE, Key: { id },
    UpdateExpression: 'SET triage = :t',
    ConditionExpression: 'attribute_exists(id) AND #scope = :report',
    ExpressionAttributeNames: { '#scope': 'scope' },
    ExpressionAttributeValues: { ':t': triage, ':report': 'report' },
    ReturnValues: 'ALL_NEW' }));
  return result.Attributes;
}

// The latest report digest, kept until the reports it summarises change.
const DIGEST_CACHE_ID = 'cache#report-digest';
export async function getDigestCache() {
  const result = await db.send(new GetCommand({ TableName: TABLE, Key: { id: DIGEST_CACHE_ID } }));
  return result.Item?.scope === 'cache' ? result.Item : null;
}
export async function putDigestCache(fingerprint, response) {
  await db.send(new PutCommand({ TableName: TABLE,
    Item: { id: DIGEST_CACHE_ID, scope: 'cache', fingerprint, response: JSON.stringify(response) } }));
}

export const STATUSES = ['Received', 'Seen', 'Planned', 'Built'];

// Staff change to a report's status and reply. Only resident reports can be changed (not cache items).
export async function updateReport(id, { status, reply }) {
  const sets = ['updated_at = :now'];
  const values = { ':now': new Date().toISOString(), ':report': 'report' };
  if (status !== undefined) { sets.push('#status = :status'); values[':status'] = status; }
  if (reply !== undefined) { sets.push('#reply = :reply'); values[':reply'] = reply; }
  try {
    const result = await db.send(new UpdateCommand({ TableName: TABLE, Key: { id },
      UpdateExpression: `SET ${sets.join(', ')}`,
      ConditionExpression: 'attribute_exists(id) AND #scope = :report',
      ExpressionAttributeNames: { '#scope': 'scope', '#status': 'status', '#reply': 'reply' },
      ExpressionAttributeValues: values, ReturnValues: 'ALL_NEW' }));
    return result.Attributes;
  } catch (error) {
    if (error?.name === 'ConditionalCheckFailedException') throw new RequestError('Report not found', 404);
    throw error;
  }
}

export const newReportId = () => randomUUID();

// Stores the photo first, so a saved report never points at a missing photo.
export async function saveReport(id, { photo, ...fields }, triage) {
  let photo_key;
  if (photo) {
    photo_key = `report-photos/${id}.jpg`;
    await s3.send(new PutObjectCommand({ Bucket: PHOTOS_BUCKET, Key: photo_key, Body: photo,
      ContentType: 'image/jpeg', CacheControl: 'public, max-age=31536000, immutable' }));
  }
  const now = new Date().toISOString();
  const item = { id, scope: 'report', ...fields, photo_key, status: 'Received', reply: '',
    support_count: 0, created_at: now, updated_at: now, triage };
  await db.send(new PutCommand({ TableName: TABLE, Item: item, ConditionExpression: 'attribute_not_exists(id)' }));
  return item;
}

// One support per browser: the browser id is kept in a string set and checked atomically.
export async function addSupport(id, browserId) {
  if (typeof browserId !== 'string' || !/^[A-Za-z0-9-]{8,64}$/.test(browserId)) throw new RequestError('Missing browser id');
  try {
    const result = await db.send(new UpdateCommand({ TableName: TABLE, Key: { id },
      UpdateExpression: 'ADD support_count :one, supporters :b SET updated_at = :now',
      ConditionExpression: 'attribute_exists(id) AND #scope = :report AND NOT contains(supporters, :bid)',
      ExpressionAttributeNames: { '#scope': 'scope' },
      ExpressionAttributeValues: { ':one': 1, ':b': new Set([browserId]), ':bid': browserId, ':report': 'report',
        ':now': new Date().toISOString() },
      ReturnValues: 'ALL_NEW' }));
    return result.Attributes;
  } catch (error) {
    if (error?.name !== 'ConditionalCheckFailedException') throw error;
    if (!(await getReport(id))) throw new RequestError('Report not found', 404);
    throw new RequestError('You already supported this report', 409);
  }
}

const reportKind = kind => kind === 'broken_path' ? 'broken' : KINDS.includes(kind) ? kind : 'other';
export function streetSummary(items) {
  const counts = Object.fromEntries(KINDS.map(kind => [kind, 0]));
  const notes = [];
  let support = 0;
  for (const item of items) {
    counts[reportKind(item.kind)]++;
    support += Number(item.support_count) || 0;
    if (item.note && notes.length < 10) notes.push(String(item.note).slice(0, 300));
  }
  return { report_counts: counts, report_notes: notes, support_count: support };
}

// A counter with a limit, kept in the Reports table (item "cache#slot#<key>", removed by DynamoDB TTL
// after ttlSeconds). Used for the daily AI cap and the hourly "me too" limit per report.
// Returns false when the limit is reached. If the counter itself fails it returns true, so a counter
// problem cannot take the site down.
export async function takeSlot(key, limit, ttlSeconds) {
  try {
    await db.send(new UpdateCommand({ TableName: TABLE, Key: { id: `cache#slot#${key}` },
      UpdateExpression: 'ADD calls :one SET #scope = :cache, expires_at = :expires',
      ConditionExpression: 'attribute_not_exists(calls) OR calls < :limit',
      ExpressionAttributeNames: { '#scope': 'scope' },
      ExpressionAttributeValues: { ':one': 1, ':cache': 'cache', ':limit': limit,
        ':expires': Math.floor(Date.now() / 1000) + ttlSeconds } }));
    return true;
  } catch (error) {
    if (error?.name === 'ConditionalCheckFailedException') return false;
    console.error(JSON.stringify({ task: 'slot', error: error?.name || 'Error' }));
    return true;
  }
}
