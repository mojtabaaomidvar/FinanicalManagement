// Queue delivery delegates to the existing fixture endpoints, just as production
// delivery delegates to the domain services. No real API or storage is reachable.
const resources = new Set(['transactions', 'bills', 'events', 'vehicles', 'pets', 'equipment', 'activities', 'goals', 'children', 'profiles']);
const stable = value => JSON.stringify(value, (_key, item) => item && typeof item === 'object' && !Array.isArray(item)
  ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item);

export function resourceFixture(session, body, canonical, response, error) {
  if (session.guest) return error('UNAUTHORIZED', 'نشست نمونه لازم است.', 401);
  if (!resources.has(body.resource) || !['POST', 'PATCH', 'DELETE'].includes(body.method) || !body.operation_id || !body.entity_id)
    return error('INVALID_INPUT', 'اطلاعات تغییر نمونه معتبر نیست.', 422);
  const resource = body.resource, data = session.data;
  const receipts = session.resourceReceipts ??= new Map(), fingerprint = stable(body), saved = receipts.get(body.operation_id);
  const read = () => resource === 'profiles' ? response([data.actor]) : canonical({ path: '/' + resource, method: 'GET' });
  const rows = value => Array.isArray(value) ? value : value?.[resource] ?? [];
  if (saved) return saved.fingerprint === fingerprint ? response({ ...saved.result, value: read().body, replayed: true })
    : error('OPERATION_REUSED', 'شناسهٔ تغییر نمونه با درخواست قبلی متفاوت است.', 409);
  if (session.scenario.mode === 'save-errors') return error('SAVE_FAILED', 'ذخیرهٔ نمونه انجام نشد؛ تغییر محلی حفظ شد.', 422);
  if (session.scenario.mode === 'conflict') return error('SYNC_CONFLICT', 'اطلاعات نمونه تغییر کرده است؛ پیش‌نویس را بررسی کنید.', 409);
  if (resource === 'profiles' && (body.method !== 'PATCH' || body.entity_id !== data.actor.id
    || Object.keys(body.body).some(key => !['name', 'gender', 'birth_date', 'avatar_url'].includes(key)))) return error('FORBIDDEN', 'فقط مشخصات خودتان قابل تغییر است.', 403);
  if (body.method !== 'POST') {
    const before = rows(read().body).find(row => row.id === body.entity_id);
    if (!before) return error('NOT_FOUND', 'مورد نمونه یافت نشد.', 404);
    if (!body.expected || !Object.keys(body.expected).length
      || stable(body.expected) !== stable(Object.fromEntries(Object.keys(body.expected).map(key => [key, before[key] ?? null]))))
      return error('SYNC_CONFLICT', 'اطلاعات نمونه تغییر کرده است؛ پیش‌نویس را بررسی کنید.', 409);
  }
  const previous = structuredClone(session.data);
  const rollback = result => { session.data = previous; return result; };
  let values = { ...body.body }, sms;
  if (resource === 'transactions' && body.method === 'POST' && (values.bank_sms || values.sms_id)) {
    values.allocation_excluded = true;
    if (values.bank_sms) canonical({ path: '/sms', method: 'POST', body: { items: [{ raw_text: values.bank_sms }] } });
    sms = data.sms.find(row => row.id === values.sms_id || values.bank_sms && row.raw_text === values.bank_sms.trim());
    if (!sms || sms.status !== 'pending') return rollback(error('SYNC_CONFLICT', 'این پیامک قبلاً ثبت شده است؛ سابقه را بررسی کنید.', 409));
  }
  if (resource === 'transactions' && values.entry_label) {
    const sub = canonical({ path: '/subcategories', method: 'POST', body: { category: values.category, name: values.entry_label } });
    if (sub.status >= 400) return rollback(sub);
    values.subcategory_id = sub.body.id;
  }
  for (const key of ['bank_sms', 'sms_id', 'entry_label']) delete values[key];
  const path = resource === 'profiles' ? '/members/me' : '/' + resource + (body.method === 'POST' ? '' : '/' + body.entity_id);
  const changed = canonical({ path, method: body.method, body: values });
  if (changed.status >= 400) return rollback(changed);
  if (body.method === 'POST') {
    const oldId = changed.body.id;
    const row = data[resource]?.find(row => row.id === oldId);
    if (row) row.id = body.entity_id;
    if (resource === 'transactions') for (const fee of data.transactions) if (fee.transfer_fee_for_id === oldId) fee.transfer_fee_for_id = body.entity_id;
    if (sms) { sms.transaction_id = body.entity_id; sms.status = 'recorded'; }
  }
  const result = { operation_id: body.operation_id, entity_id: body.entity_id, resource, value: read().body, replayed: false };
  receipts.set(body.operation_id, { fingerprint, result: structuredClone(result) });
  return response(result);
}
