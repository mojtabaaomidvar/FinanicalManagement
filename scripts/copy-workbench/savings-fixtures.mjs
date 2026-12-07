import { randomUUID, createHash } from 'node:crypto';
import { walletCents, walletText, walletLedger } from './wallet-fixtures.mjs';

// Disposable in-memory preview data. PostgreSQL tests establish the real ACL/atomicity guarantees.
const isManager = data => ['owner', 'admin'].includes(data.actor.role);
const canManage = (data, goal) => isManager(data) || goal.created_by_member_id === data.actor.id;
const allowed = (data, goal) => canManage(data, goal) || goal.participants.some(p => p.member_id === data.actor.id && p.active);
const walletAllowed = (data, wallet) => isManager(data) || wallet.created_by === data.actor.id || wallet.access.some(p => p.member_id === data.actor.id && p.active);
const fingerprint = tx => createHash('sha256').update(JSON.stringify([tx.id, tx.amount, tx.date, tx.account_id, tx.to_account_id, tx.member_id, tx.type])).digest('hex');
function state(data, empty) {
  if (data.savings) return data.savings;
  const goals = [], wallets = [], operations = new Map(), links = new Map();
  if (!empty) {
    const creator = data.members.find(member => member.role === 'owner')?.id ?? data.actor.id;
    const goal = { id: randomUUID(), title: 'نمونه: خرید بزرگ خانواده', note: 'نمونه: یادداشت مدیریتی', funding_mode: 'family_wallet',
      target_amount: '1000000', target_date: null, status: 'active', revision: 1, created_by_member_id: creator,
      participants: data.members.filter(m => m.id !== creator && m.membership_state === 'active').map(m => ({ member_id: m.id, active: true })), my_accounts: [] };
    const wallet = { id: randomUUID(), title: 'کیف خانوادگی', balance: '0', revision: 0, goal_id: goal.id, created_by: creator, can_manage: canManage(data, goal), archived: false,
      access: goal.participants.map(p => ({ ...p })) };
    goal.wallet_account_id = wallet.id; goals.push(goal); wallets.push(wallet);
  }
  return data.savings = { goals, wallets, operations, links };
}
function sides(data, goal, tx) {
  return goal.my_accounts.filter(p => p.active && [tx.account_id, tx.to_account_id].includes(p.account_id)).map(p => ({
    transaction_id: tx.id, member_id: p.member_id, direction: p.account_id === tx.to_account_id ? 'credit' : 'debit', amount: tx.amount, date: tx.date }));
}
function totals(data, savings, goal, mine = false) {
  if (goal.funding_mode === 'family_wallet') return data.transactions.filter(tx => !mine || tx.member_id === data.actor.id).reduce((sum, tx) => sum
    + (tx.account_id === goal.wallet_account_id ? walletCents(tx.amount) * (tx.type === 'income' ? 1n : -1n) : 0n)
    + (tx.type === 'transfer' && tx.to_account_id === goal.wallet_account_id ? walletCents(tx.amount) : 0n), 0n);
  return data.transactions.filter(tx => savings.links.get(tx.id)?.goalId === goal.id).flatMap(tx => savings.links.get(tx.id).sides.map(side => ({ ...side, amount: tx.amount, date: tx.date })))
    .filter(side => !mine || side.member_id === data.actor.id).reduce((sum, side) => sum + walletCents(side.amount) * (side.direction === 'credit' ? 1n : -1n), 0n);
}
function project(data, savings, goal) {
  const progress = totals(data, savings, goal), target = walletCents(goal.target_amount), manage = canManage(data, goal);
  return { ...goal, note: manage ? goal.note : null, can_manage: manage, progress_status: 'ok', progress: walletText(progress),
    my_contribution: walletText(totals(data, savings, goal, true)), remaining: walletText(target > progress ? target - progress : 0n), surplus: walletText(progress > target ? progress - target : 0n),
    wallet_revision: savings.wallets.find(wallet => wallet.id === goal.wallet_account_id)?.revision ?? null,
    wallet_account_id: goal.wallet_account_id ?? null, participants: manage ? goal.participants : [],
    my_accounts: goal.my_accounts.filter(p => p.member_id === data.actor.id).map(p => ({ account_id: p.account_id, active: p.active })) };
}
export function savingsTransactionFixture(session, tx) {
  const data = session.data, wallets = data.savings?.wallets ?? [];
  const hidden = wallets.filter(wallet => !walletAllowed(data, wallet)).map(wallet => wallet.id);
  const restricted = hidden.includes(tx.account_id) || hidden.includes(tx.to_account_id);
  return { ...tx, account_id: hidden.includes(tx.account_id) ? null : tx.account_id,
    to_account_id: hidden.includes(tx.to_account_id) ? null : tx.to_account_id,
    family_wallet_ids: wallets.filter(wallet => walletAllowed(data, wallet) && [tx.account_id, tx.to_account_id].includes(wallet.id)).map(wallet => wallet.id),
    account_reference_state: restricted ? { source: hidden.includes(tx.account_id) ? 'restricted' : tx.account_id ? 'visible' : 'none',
      destination: hidden.includes(tx.to_account_id) ? 'restricted' : tx.to_account_id ? 'visible' : 'none' } : null };
}
export function savingsEndpointFixture(session, path, method, body, query, response, error) {
  if (!/^\/(family-savings|family-wallets)(\/|$)/.test(path)) return null;
  if (session.guest) return error('UNAUTHORIZED', 'نشست نمونه لازم است.', 401);
  const data = session.data, mode = session.scenario.mode, savings = state(data, mode === 'empty');
  if (mode === 'errors' && method === 'GET' || mode === 'save-errors' && method !== 'GET') return error('SERVER', 'دریافت یا ذخیرهٔ پس‌انداز نمونه انجام نشد.', 503);
  const segments = path.split('/').filter(Boolean), walletMode = segments[0] === 'family-wallets';
  const wallets = savings.wallets.filter(wallet => walletAllowed(data, wallet));
  for (const wallet of wallets) wallet.balance = walletText(walletLedger(data, { ...wallet, initial_balance: '0' }));
  if (segments[1] === 'operations' && method === 'GET') {
    const result = savings.operations.get(segments[2]);
    return result?.receipt.actor_id === data.actor.id ? response({ ...result.receipt, replayed: true }) : error('NOT_FOUND', 'رسید نمونه یافت نشد.', 404);
  }
  if (method === 'GET' && segments.length === 1) return response(walletMode ? wallets : { goals: savings.goals.filter(g => allowed(data, g)).map(g => project(data, savings, g)), can_create: true });
  const goal = !walletMode ? savings.goals.find(g => g.id === segments[1] && allowed(data, g)) : null;
  const wallet = walletMode ? wallets.find(w => w.id === segments[1]) : null;
  if (method === 'GET') {
    if (wallet && segments[2] === 'balance') return response(wallet);
    if (!goal) return error('NOT_FOUND', 'هدف نمونه یافت نشد.', 404);
    if (segments.length === 2) return response(project(data, savings, goal));
    if (segments[2] === 'eligible-transfers') return response(data.transactions.filter(tx => tx.type === 'transfer' && tx.repeat === 'none' && !tx.source_kind && !savings.links.has(tx.id) && sides(data, goal, tx).length)
      .map(tx => ({ id: tx.id, amount: tx.amount, date: tx.date, transaction_fingerprint: fingerprint(tx) })));
    if (segments[2] === 'transfers') {
      const management = query.get('management') === 'true';
      if (management && !canManage(data, goal)) return error('NOT_FOUND', 'نمای مدیریتی مجاز نیست.', 404);
      const rows = goal.funding_mode === 'personal_accounts' ? data.transactions.filter(tx => savings.links.get(tx.id)?.goalId === goal.id)
        .flatMap(tx => savings.links.get(tx.id).sides.map(side => ({ ...side, amount: tx.amount, date: tx.date })))
        : data.transactions.filter(tx => tx.account_id === goal.wallet_account_id || tx.to_account_id === goal.wallet_account_id).map(tx => ({ transaction_id: tx.id, member_id: tx.member_id,
          direction: tx.to_account_id === goal.wallet_account_id || tx.type === 'income' ? 'credit' : 'debit', amount: tx.amount, date: tx.date }));
      return response(rows.filter(row => management || row.member_id === data.actor.id));
    }
    return error('NOT_FOUND', 'مسیر نمونه یافت نشد.', 404);
  }
  const signature = JSON.stringify([method, path, { ...body, operation_id: undefined }]);
  const saved = savings.operations.get(body.operation_id);
  if (saved) return saved.signature === signature && saved.receipt.actor_id === data.actor.id ? response({ ...saved.receipt, replayed: true }, saved.code) : error('OPERATION_CONFLICT', 'عملیات متفاوت است.', 409);
  if (!body.confirmed || !body.operation_id) return error('INVALID_OPERATION', 'تأیید و شناسهٔ عملیات لازم است.', 422);
  const finish = (kind, entityId, extra = {}, code = 200) => {
    const receipt = { operation_id: body.operation_id, family_id: data.family.id, actor_id: data.actor.id, kind, entity_id: entityId, status: 'saved', replayed: false, ...extra };
    savings.operations.set(body.operation_id, { signature, receipt, code }); return response(receipt, code);
  };
  if (!walletMode && segments.length === 1 && method === 'POST') {
    let target; try { target = walletCents(body.target_amount); } catch { return error('INVALID_AMOUNT', 'مبلغ معتبر لازم است.', 422); }
    if (target <= 0n || !String(body.title ?? '').trim() || !['family_wallet', 'personal_accounts'].includes(body.funding_mode)) return error('INVALID_GOAL', 'هدف معتبر وارد کنید.', 422);
    const created = { id: randomUUID(), title: body.title, note: body.note, funding_mode: body.funding_mode, target_amount: walletText(target), target_date: body.target_date, status: 'active', revision: 1,
      created_by_member_id: data.actor.id, participants: [], my_accounts: [], wallet_account_id: null };
    if (created.funding_mode === 'family_wallet') {
      created.wallet_account_id = randomUUID(); savings.wallets.push({ id: created.wallet_account_id, title: 'کیف خانوادگی', balance: '0', revision: 0, goal_id: created.id, can_manage: true, created_by: data.actor.id, access: [], archived: false });
    }
    savings.goals.push(created); return finish('create_goal', created.id, { goal_id: created.id, wallet_account_id: created.wallet_account_id }, 201);
  }
  if (!goal && !wallet) return error('NOT_FOUND', 'منبع نمونه یافت نشد.', 404);
  if (body.base_revision !== (wallet?.revision ?? goal.revision)) return error('SAVINGS_CONFLICT', 'اطلاعات تغییر کرده است؛ دوباره بررسی کنید.', 409);
  if (wallet && segments[2] === 'transactions' || goal && segments[2] === 'transfers' && method === 'POST') {
    const original = body.action !== 'create' && body.transaction_id ? data.transactions.find(tx => tx.id === body.transaction_id) : null;
    const tx = body.transaction ? { id: original?.id ?? randomUUID(), family_id: data.family.id, member_id: original?.member_id ?? data.actor.id, repeat: 'none', handled_occurrences: [], photos: [], created_at: data.timestamp, ...body.transaction } : null;
    if (body.action !== 'delete' && (!tx || walletCents(tx.amount) <= 0n || wallet && ![tx.account_id, tx.to_account_id].includes(wallet.id))) return error('INVALID_TRANSACTION', 'تراکنش معتبر لازم است.', 422);
    const next = data.transactions.filter(item => item.id !== original?.id); if (tx && body.action !== 'delete') next.push(tx);
    if (wallet && walletLedger({ ...data, transactions: next }, { ...wallet, initial_balance: '0' }) < 0n) return error('INSUFFICIENT_BALANCE', 'موجودی کیف کافی نیست.', 409);
    if (goal && (tx.type !== 'transfer' || !sides(data, goal, tx).length)) return error('SAVINGS_ACCOUNT_REQUIRED', 'حساب مشارکت را انتخاب کنید.', 422);
    data.transactions = next;
    if (wallet) wallet.revision++; else { savings.links.set(tx.id, { goalId: goal.id, sides: sides(data, goal, tx) }); goal.revision++; }
    const transactionId = tx?.id ?? original?.id;
    return finish((body.action ?? 'create') + '_transaction', transactionId, { transaction_id: transactionId, wallet_account_id: wallet?.id ?? null, goal_id: goal?.id ?? null }, goal ? 201 : 200);
  }
  if (goal && segments[2] === 'accounts' && method === 'PUT') {
    const account = data.accounts.find(a => a.id === segments[3] && a.member_id === data.actor.id);
    if (!account) return error('NOT_FOUND', 'حساب شخصی یافت نشد.', 404);
    const selected = goal.my_accounts.find(p => p.account_id === account.id);
    if (selected) selected.active = body.active; else goal.my_accounts.push({ account_id: account.id, member_id: data.actor.id, active: body.active });
    goal.revision++; return finish('account', goal.id, { goal_id: goal.id });
  }
  if (goal && segments[2] === 'transfers') {
    const tx = data.transactions.find(tx => tx.id === segments[3]);
    if (!tx) return error('NOT_FOUND', 'انتقال یافت نشد.', 404);
    if (method === 'DELETE') savings.links.delete(tx.id);
    else {
      if (savings.links.has(tx.id) || body.transaction_fingerprint !== fingerprint(tx)) return error('SAVINGS_CONFLICT', 'انتقال تغییر کرده است.', 409);
      savings.links.set(tx.id, { goalId: goal.id, sides: sides(data, goal, tx) });
    }
    goal.revision++; return finish(method === 'DELETE' ? 'unlink' : 'link', tx.id, { goal_id: goal.id, transaction_id: tx.id });
  }
  if (goal && !canManage(data, goal) || wallet && !wallet.can_manage) return error('FORBIDDEN', 'مدیریت مجاز نیست.', 403);
  if (segments[2] === 'members') {
    const active = wallet ? body.active : method === 'PUT', items = wallet?.access ?? goal.participants;
    const change = list => { const item = list.find(p => p.member_id === segments[3]); if (item) item.active = active; else list.push({ member_id: segments[3], active }); };
    change(items);
    if (goal?.wallet_account_id) change(savings.wallets.find(w => w.id === goal.wallet_account_id).access);
    if (wallet) wallet.revision++; else goal.revision++;
    return finish(wallet ? 'wallet_access' : 'member', wallet?.id ?? goal.id);
  }
  if (goal && segments.length === 2 && method === 'DELETE') {
    savings.goals = savings.goals.filter(item => item.id !== goal.id);
    for (const wallet of savings.wallets) if (wallet.goal_id === goal.id) wallet.goal_id = null;
    for (const [key, link] of savings.links) if (link.goalId === goal.id) savings.links.delete(key);
    return finish('delete_goal', goal.id, { goal_id: goal.id });
  }
  if (goal && method === 'PATCH') Object.assign(goal, { title: body.title, note: body.note, target_amount: body.target_amount, target_date: body.target_date });
  else if (goal && ['archive', 'reopen'].includes(segments[2])) goal.status = segments[2] === 'archive' ? 'archived' : 'active';
  else return error('METHOD_NOT_ALLOWED', 'عملیات نمونه مجاز نیست.', 405);
  goal.revision++; return finish(method === 'PATCH' ? 'edit_goal' : segments[2], goal.id, { goal_id: goal.id });
}
