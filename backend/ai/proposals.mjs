// Shared proposals and their version history in the same DynamoDB table as the reports.
// A proposal item (scope "proposal") points at its versions. Each version item (scope "proposal_version")
// is written once and never changed or deleted, so nothing silently overwrites an earlier proposal.
// Ids: proposal "prop-<uuid>", version "propv#<proposal id>#<number>".
import { randomUUID } from 'node:crypto';
import { RequestError } from './core.mjs';

const sdk = await Promise.all([import('@aws-sdk/client-dynamodb'), import('@aws-sdk/lib-dynamodb')])
  .then(([a, b]) => ({ ...a, ...b }), () => ({}));
const { DynamoDBClient, DynamoDBDocumentClient, GetCommand, QueryCommand, TransactWriteCommand, UpdateCommand } = sdk;

export const TABLE = process.env.REPORTS_TABLE;
const db = TABLE && DynamoDBClient ? DynamoDBDocumentClient.from(new DynamoDBClient({}), { marshallOptions: { removeUndefinedValues: true } }) : null;

export const MAX_VERSIONS = 50;
export const newProposalId = () => `prop-${randomUUID()}`;
export const isProposalId = id => /^prop-[0-9a-f-]{36}$/.test(String(id));
const versionKey = (id, number) => `propv#${id}#${number}`;

export const publicProposal = item => ({
  id: item.id, street: item.street, road_id: item.road_id,
  status: item.published_version ? 'published' : 'draft',
  current_version: item.current_version, published_version: item.published_version ?? null,
  created_at: item.created_at, updated_at: item.updated_at,
});

export const publicVersion = item => ({
  proposal_id: item.proposal_id, version: item.version, previous_version: item.previous_version ?? null,
  source: item.source, instruction: item.instruction || '', explanation: item.explanation || '',
  concerns: item.concerns || [], changed_fields: item.changed_fields || [], officer_name: item.officer_name,
  created_at: item.created_at, plan: item.plan,
});

export async function getProposal(id) {
  const result = await db.send(new GetCommand({ TableName: TABLE, Key: { id } }));
  return result.Item?.scope === 'proposal' ? result.Item : null;
}

export async function getVersion(id, number) {
  const result = await db.send(new GetCommand({ TableName: TABLE, Key: { id: versionKey(id, number) } }));
  return result.Item?.scope === 'proposal_version' ? result.Item : null;
}

export async function listVersions(id, current) {
  const found = await Promise.all(Array.from({ length: current }, (_, index) => getVersion(id, index + 1)));
  return found.filter(Boolean);
}

export async function listProposals() {
  const result = await db.send(new QueryCommand({ TableName: TABLE, IndexName: 'by_time',
    KeyConditionExpression: '#scope = :scope', ExpressionAttributeNames: { '#scope': 'scope' },
    ExpressionAttributeValues: { ':scope': 'proposal' }, ScanIndexForward: false, Limit: 100 }));
  return result.Items ?? [];
}

// Creates the proposal and its version 1 together or not at all.
export async function createProposal(proposal, version) {
  await db.send(new TransactWriteCommand({ TransactItems: [
    { Put: { TableName: TABLE, Item: { ...proposal, scope: 'proposal' }, ConditionExpression: 'attribute_not_exists(id)' } },
    { Put: { TableName: TABLE, Item: { ...version, id: versionKey(proposal.id, 1), scope: 'proposal_version' }, ConditionExpression: 'attribute_not_exists(id)' } },
  ] }));
}

// Adds the next version. It fails with 409 if someone else saved first, so two officers cannot
// overwrite each other.
export async function appendVersion(id, expectedCurrent, version) {
  if (expectedCurrent >= MAX_VERSIONS) throw new RequestError('This proposal has reached its version limit', 409);
  const number = expectedCurrent + 1;
  try {
    await db.send(new TransactWriteCommand({ TransactItems: [
      { Put: { TableName: TABLE, Item: { ...version, id: versionKey(id, number), scope: 'proposal_version', version: number },
        ConditionExpression: 'attribute_not_exists(id)' } },
      { Update: { TableName: TABLE, Key: { id }, UpdateExpression: 'SET current_version = :n, updated_at = :now',
        ConditionExpression: 'current_version = :expected', ExpressionAttributeValues: { ':n': number, ':expected': expectedCurrent, ':now': version.created_at } } },
    ] }));
    return number;
  } catch (error) {
    if (error?.name === 'TransactionCanceledException') throw new RequestError('The proposal was changed by someone else. Reload it and try again.', 409);
    throw error;
  }
}

export async function setPublished(id, number) {
  try {
    await db.send(new UpdateCommand({ TableName: TABLE, Key: { id }, UpdateExpression: 'SET published_version = :n, updated_at = :now',
      ConditionExpression: 'attribute_exists(id) AND current_version >= :n',
      ExpressionAttributeValues: { ':n': number, ':now': new Date().toISOString() } }));
  } catch (error) {
    if (error?.name === 'ConditionalCheckFailedException') throw new RequestError('Proposal or version not found', 404);
    throw error;
  }
}
