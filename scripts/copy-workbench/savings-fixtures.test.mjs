import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createPreviewSession, handlePreviewRequest } from './fixtures.mjs';

const call = (session, path, method = 'GET', body = {}) => handlePreviewRequest(session, { path, method, body });
test('savings fixture keeps family wallets out of personal DTO and writes one replayable ledger row', () => {
  const session = createPreviewSession('full-owner', 'goals');
  const personalBefore = session.data.accounts.length, financialBefore = session.data.transactions.length;
  const goals = call(session, '/family-savings').body.goals;
  const goal = goals[0];
  assert.equal(goal.progress, '0');
  const wallet = call(session, '/family-wallets').body[0];
  assert.equal(session.data.accounts.length, personalBefore);
  const body = { confirmed: true, operation_id: randomUUID(), base_revision: wallet.revision, action: 'create', transaction: {
    type: 'income', amount: '0.25', date: session.data.today, account_id: wallet.id, category: 'salary', repeat: 'none', member_id: session.data.actor.id,
  } };
  const saved = call(session, `/family-wallets/${wallet.id}/transactions`, 'POST', body);
  assert.equal(saved.status, 200);
  assert.equal(call(session, `/family-wallets/${wallet.id}/transactions`, 'POST', body).body.replayed, true);
  assert.equal(session.data.transactions.length, financialBefore + 1);
  assert.equal(call(session, '/family-savings').body.goals[0].progress, '0.25');
});
test('savings fixture personal mode starts at zero, selection does not count old money', () => {
  const session = createPreviewSession('full-owner', 'goals');
  const saved = call(session, '/family-savings', 'POST', { operation_id: randomUUID(), confirmed: true, title: 'نمونهٔ شخصی', target_amount: '100', funding_mode: 'personal_accounts', target_date: null, note: null });
  assert.equal(saved.status, 201);
  const id = saved.body.goal_id;
  const before = session.data.transactions.length;
  const account = session.data.accounts.find(row => row.member_id === session.data.actor.id);
  assert.equal(call(session, `/family-savings/${id}/accounts/${account.id}`, 'PUT', { confirmed: true, operation_id: randomUUID(), base_revision: 1, active: true }).status, 200);
  const goal = call(session, `/family-savings/${id}`).body;
  assert.equal(goal.progress, '0');
  assert.equal(goal.my_accounts[0].active, true);
  assert.equal(session.data.transactions.length, before);
});
