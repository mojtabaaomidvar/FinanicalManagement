import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { createPreviewSession, handlePreviewRequest } from './fixtures.mjs';

test('shared resource fixture preserves preallocated identity and idempotency through the canonical ledger', () => {
  const session = createPreviewSession('full-owner');
  const actor = session.data.actor;
  const change = { operation_id: randomUUID(), entity_id: randomUUID(), resource: 'transactions', method: 'POST', expected: null,
    body: { member_id: actor.id, type: 'income', category: 'salary', amount: '100.51', date: session.data.today } };
  const send = body => handlePreviewRequest(session, { path: '/household/mutations', method: 'POST', body });
  const before = session.data.transactions.length, first = send(change);
  assert.equal(first.status, 200); assert.equal(first.body.value.find(row => row.id === change.entity_id).amount, '100.51');
  assert.equal(send(change).body.replayed, true); assert.equal(session.data.transactions.length, before + 1);
  assert.equal(send({ ...change, body: { ...change.body, amount: '101' } }).status, 409);
});
