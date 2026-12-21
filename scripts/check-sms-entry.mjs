import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const output = resolve('.local-test/sms-entry-check');
await mkdir(output, { recursive: true });
const build = JSON.parse(await readFile('.local-test/instant-release/portable-preview/build.json', 'utf8'));
const result = { buildId: build.buildId, sourceHash: build.sourceHash, checks: [], errors: [], externalRequests: [], physicalPhone: false, productionWrites: 0 };
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const sheet = page => page.locator('.modal-sheet:visible');
const active = page => page.locator('.page-visit:not([hidden])');
const tabs = page => sheet(page).getByRole('tablist', { name: 'نوع تراکنش', exact: true });
const review = page => sheet(page).getByRole('group', { name: 'تعیین نوع پیامک', exact: true });
const submit = page => sheet(page).locator('button[type="submit"]');
const ledger = page => page.evaluate(async () => (await fetch('/api/v1/transactions')).json());
const cards = page => active(page).locator('.tx-item');
let currentPage;

async function openEntry(page, method) {
  await active(page).getByRole('button', { name: 'افزودن تراکنش', exact: true }).click();
  await sheet(page).getByRole('button', { name: method === 'sms' ? 'ثبت از طریق پیامک بانکی' : 'ثبت دستی', exact: true }).click();
}
async function processSms(page, text) {
  await sheet(page).getByLabel('متن پیامک بانکی', { exact: true }).fill(text);
  if (text.trim()) await sheet(page).locator('.tx-sms-entry > p[role="status"]').waitFor();
  assert.equal(await sheet(page).getByRole('button', { name: 'پردازش و تکمیل فیلدها', exact: true }).count(), 0);
  assert.equal(await tabs(page).count(), 0);
}
async function fields(page, kind, note) {
  const account = sheet(page).getByLabel('حساب تراکنش', { exact: true });
  const wallet = await page.evaluate(async () => (await (await fetch('/api/v1/accounts')).json()).find(item => item.kind === 'wallet')?.id);
  assert.ok(wallet); await account.selectOption(wallet);
  await sheet(page).getByRole('button', { name: 'دسته‌بندی تراکنش', exact: true }).click();
  const picker = page.locator('.expense-category-sheet:visible');
  if (kind === 'income') await picker.getByRole('button', { name: 'حقوق', exact: true }).click();
  else await picker.locator('[data-category-id="food"] .expense-category-parent').click();
  await sheet(page).locator('details').evaluate(element => { element.open = true; });
  await sheet(page).getByLabel('توضیح تراکنش', { exact: true }).fill(note);
}
async function saved(page, kind, note) {
  assert.equal(await submit(page).isEnabled(), true);
  await submit(page).click(); await sheet(page).waitFor({ state: 'hidden' });
  const row = active(page).locator('.tx-item').filter({ hasText: note }); await row.waitFor();
  await page.waitForFunction(note => ![...document.querySelectorAll('.tx-item')].find(row => row.textContent.includes(note))?.querySelector('[role="status"]'), note);
  const rows = (await ledger(page)).filter(tx => tx.note === note);
  assert.equal(rows.length, 1); assert.equal(rows[0].type, kind); assert.equal(rows[0].amount, '100.5');
  assert.match(await row.innerText(), /۱۰۱/);
}
async function saveTransfer(page, note, targetId, bankToBank = false) {
  const source = sheet(page).getByLabel('حساب مبدأ', { exact: true });
  const target = sheet(page).getByLabel('حساب مقصد', { exact: true });
  const accounts = await page.evaluate(async () => (await fetch('/api/v1/accounts')).json());
  const bank = accounts.find(item => item.kind === 'bank').id;
  const destination = targetId ?? accounts.find(item => item.kind === 'wallet')?.id;
  await source.selectOption(bank);
  await target.selectOption(destination);
  if (bankToBank) {
    await sheet(page).getByRole('button', { name: 'بله', exact: true }).click();
    await sheet(page).getByLabel('نوع انتقال بانکی', { exact: true }).selectOption('card_to_card');
  }
  await sheet(page).locator('details').evaluate(element => { element.open = true; });
  await sheet(page).getByLabel('توضیح تراکنش', { exact: true }).fill(note);
  const raw = await sheet(page).getByLabel('متن پیامک بانکی', { exact: true }).inputValue();
  await submit(page).click(); await sheet(page).waitFor({ state: 'hidden' });
  const { rows, linked } = await page.evaluate(async ({ raw, note }) => {
    const deadline = performance.now() + 10000;
    for (;;) {
      const linked = (await (await fetch('/api/v1/sms')).json()).filter(s => s.raw_text === raw);
      const rows = (await (await fetch('/api/v1/transactions')).json()).filter(tx => tx.note === note);
      if (linked[0]?.status === 'recorded' && rows.length || performance.now() >= deadline) return { rows, linked };
      await new Promise(resolve => requestAnimationFrame(resolve));
    }
  }, { raw, note });
  assert.equal(rows.length, 1, JSON.stringify({ rows, linked }));
  const tx = rows[0];
  assert.equal(tx.type, 'transfer'); assert.equal(tx.category, 'transfer');
  assert.equal(tx.account_id, bank); assert.equal(tx.to_account_id, destination);
  assert.equal(Number(tx.amount), 2000); assert.equal(tx.payment_method, null);
  assert.equal(linked.length, 1); assert.equal(linked[0].status, 'recorded'); assert.equal(linked[0].transaction_id, tx.id);
  if (bankToBank) {
    const fees = (await ledger(page)).filter(item => item.transfer_fee_for_id === tx.id);
    assert.equal(fees.length, 1); assert.equal(fees[0].type, 'expense'); assert.equal(Number(fees[0].amount), 1100);
    assert.equal(tx.transfer_fee_method, 'card_to_card');
  }
}
async function layout(page, viewport) {
  await sheet(page).evaluate(element => Promise.all(element.getAnimations().map(animation => animation.finished.catch(() => undefined))));
  const footer = await sheet(page).locator('.modal-layout-footer').boundingBox();
  assert.ok(footer && footer.y >= -1 && footer.y + footer.height <= viewport.height + 1);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
}

try {
  for (const [viewport, theme] of [[{ width: 1440, height: 1000 }, 'light'], [{ width: 375, height: 844 }, 'dark'], [{ width: 844, height: 390 }, 'light']]) {
    const context = await browser.newContext({ viewport, timezoneId: 'Asia/Tehran' });
    await context.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (['http:', 'https:'].includes(url.protocol)) { result.externalRequests.push(url.origin + url.pathname); await route.abort(); }
      else await route.continue();
    });
    const page = await context.newPage(); currentPage = page; page.setDefaultTimeout(20000);
    page.on('pageerror', error => result.errors.push(error.message));
    await page.goto(pathToFileURL(build.path).href, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__COPY_PREVIEW_OBSERVED__ === true);
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    await page.locator('.floating-navigation button[data-nav-group="money"]').click();
    await page.locator('[data-open-module="transactions"]').click();

    await openEntry(page, 'manual');
    assert.equal(await tabs(page).getByRole('tab').count(), 3);
    for (const label of ['هزینه', 'درآمد', 'انتقال']) {
      await tabs(page).getByRole('tab', { name: label, exact: true }).click();
      assert.equal(await sheet(page).getByLabel('مبلغ ' + label, { exact: true }).count(), 1);
    }
    await sheet(page).getByRole('button', { name: 'بستن', exact: true }).click();
    result.checks.push(`${viewport.width}/${theme}: manual expense/income/transfer tabs preserved`);

    for (const [kind, label, word] of [['income', 'درآمد', 'واریز'], ['expense', 'هزینه', 'برداشت']]) {
      await openEntry(page, 'sms');
      assert.equal(await tabs(page).count(), 0); assert.equal(await review(page).count(), 0);
      assert.equal(await submit(page).isDisabled(), true);
      const note = `KY037 ${viewport.width} auto ${kind}`;
      await processSms(page, `${word} مبلغ 1005 ریال; 1405/09/03-14:37:52`);
      assert.equal(await review(page).count(), 0);
      assert.match(await sheet(page).getByLabel('مبلغ ' + label, { exact: true }).inputValue(), /۱۰۰[.٫]۵/);
      await fields(page, kind, note); await layout(page, viewport); await saved(page, kind, note);
      result.checks.push(`${viewport.width}/${theme}: auto ${kind}, no tabs or extra choices, exact canonical save`);
    }

    await openEntry(page, 'sms');
    await processSms(page, 'مبلغ 1005 ریال; 1405/09/03-14:37:52');
    assert.equal(await review(page).getByRole('button').count(), 3);
    assert.equal(await review(page).getByRole('button', { name: 'انتقال', exact: true }).count(), 1);
    assert.equal(await submit(page).isDisabled(), true);
    const before = (await ledger(page)).length;
    await sheet(page).locator('form').evaluate(form => form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    assert.equal((await ledger(page)).length, before);
    await layout(page, viewport);
    await page.screenshot({ path: resolve(output, `ambiguous-${viewport.width}.png`), animations: 'disabled' });
    await review(page).getByRole('button', { name: 'درآمد', exact: true }).click();
    assert.equal(await review(page).count(), 0); assert.equal(await submit(page).isEnabled(), true);
    assert.equal(await sheet(page).getByLabel('مبلغ درآمد', { exact: true }).count(), 1);
    result.checks.push(`${viewport.width}/${theme}: ambiguous SMS requires one of three temporary choices; submit guard prevents writes`);

    await sheet(page).getByLabel('متن پیامک بانکی', { exact: true }).fill('برداشت مبلغ 1005 ریال; 1405/09/03-14:37:52');
    assert.equal(await submit(page).isDisabled(), true);
    await sheet(page).locator('.tx-sms-entry > p[role="status"]').waitFor();
    assert.equal(await sheet(page).getByLabel('مبلغ هزینه', { exact: true }).count(), 1);
    assert.equal(await review(page).count(), 0);
    await processSms(page, 'مبلغ 1005 ریال; 1405/09/03-14:37:52');
    assert.equal(await submit(page).isDisabled(), true);
    await review(page).getByRole('button', { name: 'هزینه', exact: true }).click();
    const note = `KY037 ${viewport.width} ambiguous expense`;
    await fields(page, 'expense', note); await layout(page, viewport);
    await page.screenshot({ path: resolve(output, `resolved-${viewport.width}.png`), animations: 'disabled' });
    await saved(page, 'expense', note);
    result.checks.push(`${viewport.width}/${theme}: changing SMS invalidates resolution and reprocessing changes direction safely`);

    await openEntry(page, 'sms'); await processSms(page, '   ');
    assert.equal(await submit(page).isDisabled(), true); assert.equal(await review(page).count(), 0);
    assert.equal(await tabs(page).count(), 0);
    result.checks.push(`${viewport.width}/${theme}: blank text stays unresolved without direction choices`);

    const beforeTransfers = (await ledger(page)).length;
    for (const raw of ['انتقال وجه از حساب شما به کارت مقصد؛ مبلغ 20000 ریال', 'کارت به کارت مبلغ 20000 ریال']) {
      await processSms(page, raw);
      assert.equal(await review(page).count(), 0);
      assert.equal(await submit(page).innerText(), 'ثبت انتقال');
      assert.equal(await sheet(page).locator('.tx-simple-category,.tx-simple-tags').count(), 0);
      const source = sheet(page).getByLabel('حساب مبدأ', { exact: true });
      await source.selectOption({ index: 1 });
      const target = sheet(page).getByLabel('حساب مقصد', { exact: true });
      assert.equal(await target.inputValue(), '');
      assert.equal(await target.locator(`option[value="${await source.inputValue()}"]`).count(), 0);
      await sheet(page).locator('form').evaluate(form => form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
      assert.equal((await ledger(page)).length, beforeTransfers);
    }
    await saveTransfer(page, `KY135 paste ${viewport.width}`);
    await openEntry(page, 'sms');
    await processSms(page, 'انتقال به حساب شما؛ مبلغ 20000 ریال');
    assert.equal(await review(page).count(), 0);
    assert.equal(await sheet(page).getByLabel('مبلغ درآمد', { exact: true }).count(), 1);
    await sheet(page).getByRole('button', { name: 'بستن', exact: true }).click();
    result.checks.push(`${viewport.width}/${theme}: outgoing transfer saved with distinct accounts; incoming transfer resolves as income`);
    const destination = await page.evaluate(async () => {
      const source = (await (await fetch('/api/v1/accounts')).json()).find(account => account.kind === 'bank');
      const response = await fetch('/api/v1/accounts', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ member_id: source.member_id, title: 'KY135 destination', kind: 'bank', initial_balance: 100000 }) });
      if (!response.ok) throw new Error('Failed to create fixture account: ' + response.status);
      return (await response.json()).id;
    });
    assert.ok(destination);
    await openEntry(page, 'sms');
    await processSms(page, 'بانک ملی؛ کارت به کارت مبلغ 20000 ریال؛ پیگیری 987123');
    await saveTransfer(page, `KY135 fee ${viewport.width}`, destination, true);
    result.checks.push(`${viewport.width}/${theme}: bank-to-bank transfer kept separate from its calculated fee`);

    await openEntry(page, 'sms');
    const batchNote = `KY037 ${viewport.width} batch`;
    await processSms(page, 'برداشت مبلغ 1005 ریال\nمانده 50000 ریال\n1405/09/03-14:37:52\nواریز مبلغ 2005 ریال\n1405/09/04-14:37:52\n\nمبلغ 3005 ریال\n1405/09/05-14:37:52');
    assert.match(await sheet(page).locator('.tx-sms-batch').innerText(), /۱ از ۳/);
    assert.equal(await sheet(page).getByLabel('متن پیامک بانکی', { exact: true }).inputValue(), 'برداشت مبلغ 1005 ریال\nمانده 50000 ریال\n1405/09/03-14:37:52');
    const beforeBatch = await cards(page).count();
    await submit(page).click();
    assert.equal(await cards(page).count(), beforeBatch);
    assert.match(await sheet(page).locator('.tx-sms-batch').innerText(), /۱ از ۳/);
    await fields(page, 'expense', batchNote + ' first');
    await sheet(page).locator('form').evaluate(form => {
      for (let attempt = 0; attempt < 2; attempt++) form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await page.waitForFunction(() => document.querySelector('.tx-sms-batch')?.textContent.includes('۲ از ۳'));
    assert.equal(await sheet(page).getByLabel('مبلغ درآمد', { exact: true }).count(), 1);
    assert.match(await sheet(page).getByLabel('مبلغ درآمد', { exact: true }).inputValue(), /۲۰۰[.٫]۵/);
    assert.equal(await sheet(page).getByLabel('حساب تراکنش', { exact: true }).inputValue(), '');
    await fields(page, 'income', batchNote + ' second');
    await submit(page).click();
    await review(page).waitFor({ state: 'visible' });
    assert.match(await sheet(page).locator('.tx-sms-batch').innerText(), /۳ از ۳/);
    assert.equal(await submit(page).isDisabled(), true);
    await review(page).getByRole('button', { name: 'درآمد', exact: true }).click();
    await fields(page, 'income', batchNote + ' third'); await layout(page, viewport);
    await page.screenshot({ path: resolve(output, `batch-${viewport.width}.png`), animations: 'disabled' });
    await submit(page).click(); await sheet(page).waitFor({ state: 'hidden' });
    for (const [position, kind, displayed] of [['first', 'expense', '۱۰۱'], ['second', 'income', '۲۰۱'], ['third', 'income', '۳۰۱']]) {
      const row = cards(page).filter({ hasText: batchNote + ' ' + position });
      await row.waitFor(); assert.equal(await row.count(), 1);
      assert.equal(await row.locator('.tx-type-label.' + kind).count(), 1);
      assert.match(await row.locator('.tx-amount').innerText(), new RegExp(displayed));
    }
    assert.equal(await cards(page).count(), beforeBatch + 3);
    result.checks.push(`${viewport.width}/${theme}: mixed three-message paste saves separately, resets fields, blocks invalid/double submit and resolves each direction`);

    // The inbox opens the same model directly, without the method picker.
    const inbox = await page.evaluate(async () => {
      const response = await fetch('/api/v1/sms/ingest', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: [{ raw_text: 'مبلغ 1005 ریال; 1405/09/03-14:37:52; KY037 inbox ambiguous' }] }) });
      return { status: response.status, rows: await response.json() };
    });
    assert.equal(inbox.status, 200); assert.equal(inbox.rows.length, 1);
    await page.locator('.floating-navigation button[data-nav-group="money"]').click();
    await active(page).locator('[data-open-module="sms"]').click();
    await active(page).getByRole('button', { name: 'دریافت دوباره پیامک‌ها', exact: true }).click();
    await active(page).locator(`[data-sms-id="${inbox.rows[0].id}"]`).click();
    await review(page).waitFor({ state: 'visible' });
    assert.equal(await tabs(page).count(), 0);
    assert.equal(await review(page).getByRole('button').count(), 3);
    assert.equal(await submit(page).isDisabled(), true);
    await review(page).getByRole('button', { name: 'درآمد', exact: true }).click();
    assert.equal(await review(page).count(), 0);
    assert.equal(await sheet(page).getByLabel('مبلغ درآمد', { exact: true }).count(), 1);
    await layout(page, viewport);
    result.checks.push(`${viewport.width}/${theme}: unresolved inbox SMS uses the same tabless form and explicit direction choice`);
    await sheet(page).getByRole('button', { name: 'بستن', exact: true }).click();
    await active(page).getByRole('button', { name: 'ورود پیامک', exact: true }).click();
    await sheet(page).locator('#sms-import-text').fill('بانک ملی؛ حواله پایا مبلغ ۲۰۰۰۰ ریال');
    assert.match(await sheet(page).locator('.sms-preview').innerText(), /انتقال/);
    await sheet(page).getByRole('button', { name: 'افزودن پیامک‌ها', exact: true }).click();
    await sheet(page).getByLabel('حساب مقصد', { exact: true }).waitFor();
    assert.match(await sheet(page).getByLabel('متن پیامک بانکی', { exact: true }).inputValue(), /حواله پایا/);
    assert.equal(await active(page).locator('.sms-inbox-row').filter({ hasText: 'انتقال' }).count(), 1);
    await saveTransfer(page, `KY135 inbox ${viewport.width}`);
    result.checks.push(`${viewport.width}/${theme}: imported transfer linked to one inbox record`);
    await context.close();
  }
  assert.deepEqual(result.errors, []); assert.deepEqual(result.externalRequests, []); result.passed = true;
} catch (error) {
  result.passed = false; result.errors.push(error.stack);
  if (currentPage && !currentPage.isClosed()) await writeFile(resolve(output, 'failure.txt'), await currentPage.locator('body').innerText());
} finally {
  await browser.close(); await writeFile(resolve(output, 'browser.json'), JSON.stringify(result, null, 2));
}
console.log(JSON.stringify(result, null, 2)); if (!result.passed) process.exitCode = 1;
