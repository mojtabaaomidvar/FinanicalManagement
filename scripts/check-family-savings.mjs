import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { createWorkbench } from './copy-workbench/server.mjs';

// All requests are served by disposable in-memory fixtures. No sandbox or production access.
const output = resolve('.local-test/family-savings');
await mkdir(output, { recursive: true });
const workbench = await createWorkbench({ port: 0 }); await workbench.initialized;
assert.equal(workbench.status().ready, true, workbench.status().message);
const base = workbench.origin;
const browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--explicitly-allowed-ports=' + new URL(base).port] });
const editor = await browser.newPage(); await editor.goto(base);
const token = await editor.evaluate(() => window.__COPY_WORKBENCH__.csrfToken); await editor.close();
const contexts = [], result = { checks: [], errors: [], externalRequests: [], screenshots: [], manualWrites: 0, productionWrites: 0 };
let lastPage;
const sheet = page => page.locator('.modal-sheet:visible');
const savings = page => page.locator('.page-visit:not([hidden]) .family-savings');
async function session({ width = 390, scenario = 'full-owner', setup } = {}) {
  const context = await browser.newContext({ viewport: { width, height: 844 }, timezoneId: 'Asia/Tehran' }); contexts.push(context);
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (['http:', 'https:'].includes(url.protocol) && url.origin !== base) { result.externalRequests.push(url.origin + url.pathname); await route.abort(); }
    else await route.continue();
  });
  await context.route('**/__copy/ui/preview-bridge.js', async route => {
    const response = await route.fetch(), source = await response.text();
    assert.ok(source.includes("location.port !== '5701'"));
    const body = source.replace("location.port !== '5701'", `location.port !== '${new URL(base).port}'`)
      .replace('await resetFakeStorage();', "if (!sessionStorage.getItem('savings-check-initialized')) { await resetFakeStorage(); sessionStorage.setItem('savings-check-initialized', '1'); }")
      .replaceAll("document.querySelector('.hub-page')", "document.querySelector('.page-visit:not([hidden])')");
    await route.fulfill({ response, body });
  });
  if (setup) await setup(context);
  const response = await context.request.post(base + '/__copy/preview', {
    headers: { Origin: base, 'X-Copy-Workbench-Token': token }, data: { route: 'goals', scenarioId: scenario },
  }); assert.equal(response.status(), 200);
  const page = await context.newPage(); lastPage = page; page.setDefaultTimeout(12000); page.writes = [];
  page.on('pageerror', error => result.errors.push(error.message));
  page.on('request', request => { if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(request.method()) && /\/api\/v1\/family-/.test(request.url()))
    page.writes.push({ path: new URL(request.url()).pathname, body: request.postDataJSON() }); });
  await page.goto(base + (await response.json()).url);
  await page.waitForFunction(() => window.__COPY_PREVIEW_OBSERVED__ === true);
  await savings(page).waitFor();
  await savings(page).getByRole('button', { name: 'ساخت هدف خانوادگی', exact: true }).waitFor();
  return page;
}
async function api(page, path) {
  return page.evaluate(async path => { const response = await fetch('/api/v1' + path); return response.json(); }, path);
}
async function capture(page, name) {
  const path = resolve(output, name + '.png'); await page.screenshot({ path, animations: 'disabled' }); result.screenshots.push(path);
}
async function navigate(page, route) {
  await page.evaluate(route => window.dispatchEvent(new CustomEvent('copy-workbench:navigate', { detail: { route } })), route);
  await page.locator(`.page-visit[data-route="${route}"]:not([hidden])`).waitFor();
}
async function createGoal(page, title, mode = 'family_wallet') {
  await savings(page).getByRole('button', { name: 'ساخت هدف خانوادگی', exact: true }).click();
  await sheet(page).getByLabel('عنوان هدف خانوادگی', { exact: true }).fill(title);
  await sheet(page).getByLabel('مبلغ هدف', { exact: true }).fill('۱۰۰');
  await sheet(page).getByLabel('روش تأمین', { exact: true }).selectOption(mode);
  await sheet(page).getByRole('button', { name: 'تأیید و ساخت هدف', exact: true }).click();
  await sheet(page).waitFor({ state: 'hidden' });
  await savings(page).locator('.savings-goal').filter({ hasText: title }).waitFor();
  return (await api(page, '/family-savings')).goals.find(goal => goal.title === title);
}
async function openGoal(page, title) { await savings(page).locator('.savings-goal').filter({ hasText: title }).click(); }
async function income(page, amount = '۱۵۰.۲۵') {
  await sheet(page).getByRole('tab', { name: 'درآمد', exact: true }).click();
  await sheet(page).getByLabel('مبلغ درآمد', { exact: true }).fill(amount);
  await sheet(page).getByRole('button', { name: 'دسته‌بندی تراکنش', exact: true }).click();
  await page.locator('.expense-category-sheet:visible').getByRole('button', { name: 'حقوق', exact: true }).click();
  await sheet(page).getByRole('checkbox', { name: 'هدف یا کیف، مبلغ و حساب‌های این تراکنش را بررسی و تأیید می‌کنم.', exact: true }).check();
  await sheet(page).getByRole('button', { name: 'ثبت درآمد', exact: true }).click();
}
async function check(name, run) {
  if (process.env.SAVINGS_CHECK && !name.includes(process.env.SAVINGS_CHECK)) return;
  try { await run(); result.checks.push(name); console.log('PASS ' + name); }
  catch (error) { result.errors.push(name + ': ' + error.stack); console.error('FAIL ' + name + ': ' + error.message);
    if (lastPage && !lastPage.isClosed()) { await capture(lastPage, 'failure-' + result.errors.length); await writeFile(resolve(output, 'failure.txt'), await lastPage.locator('body').innerText()); } }
}
try {
  await check('desktop wallet create, exact income, edit and delete use the existing form and one ledger', async () => {
    const page = await session({ width: 1280 }), before = await api(page, '/transactions');
    const goal = await createGoal(page, 'خرید بزرگ آزمایش');
    await openGoal(page, goal.title);
    await sheet(page).getByRole('button', { name: 'ثبت تراکنش کیف این هدف', exact: true }).click();
    await income(page); await sheet(page).waitFor({ state: 'hidden' });
    const after = await api(page, '/transactions'); assert.equal(after.length, before.length + 1);
    const tx = after.find(tx => tx.account_id === goal.wallet_account_id); assert.equal(tx.amount, '150.25');
    assert.deepEqual(tx.family_wallet_ids, [goal.wallet_account_id]);
    await openGoal(page, goal.title); await sheet(page).getByText('۵۰.۲۵ تومان', { exact: true }).waitFor();
    await capture(page, 'desktop-surplus'); await sheet(page).getByRole('button', { name: 'بستن پنجره', exact: true }).click();
    await navigate(page, 'accounts');
    const wallet = savings(page).locator('.savings-wallet').filter({ hasText: '۱۵۰.۲۵' });
    await wallet.locator('summary').click(); await wallet.getByRole('button', { name: 'ویرایش تراکنش', exact: true }).click();
    await sheet(page).getByLabel('مبلغ درآمد', { exact: true }).fill('۱۲۰.۱۰');
    await sheet(page).getByRole('checkbox').check(); await sheet(page).getByRole('button', { name: 'ذخیرهٔ تغییرات', exact: true }).click();
    await sheet(page).waitFor({ state: 'hidden' });
    assert.equal((await api(page, '/transactions')).find(row => row.id === tx.id).amount, '120.1');
    assert.equal((await api(page, '/transactions')).length, after.length);
    await savings(page).getByRole('button', { name: 'ویرایش تراکنش', exact: true }).click();
    page.once('dialog', dialog => dialog.accept()); await sheet(page).getByRole('button', { name: 'حذف تراکنش', exact: true }).click();
    await sheet(page).waitFor({ state: 'hidden' });
    assert.equal((await api(page, '/transactions')).length, before.length);
    assert.ok(page.writes.filter(write => write.path.endsWith('/transactions')).every(write => write.body.confirmed && write.body.operation_id));
    await page.context().close();
  });
  await check('mobile personal account selection stays zero and explicit linking and unlinking preserve money', async () => {
    const page = await session({ width: 375 }), before = await api(page, '/transactions');
    const goal = await createGoal(page, 'تخصیص شخصی', 'personal_accounts');
    await openGoal(page, goal.title);
    await sheet(page).getByRole('checkbox').first().click();
    await sheet(page).getByRole('button', { name: 'تأیید انتخاب حساب', exact: true }).click(); await sheet(page).waitFor({ state: 'hidden' });
    assert.equal((await api(page, '/family-savings/' + goal.id)).progress, '0');
    await openGoal(page, goal.title); await sheet(page).getByText('پیوند انتقال ثبت‌شده', { exact: true }).click();
    await sheet(page).getByRole('button', { name: 'انتخاب این انتقال', exact: true }).first().click();
    await sheet(page).getByRole('button', { name: 'تأیید پیوند انتقال', exact: true }).click(); await sheet(page).waitFor({ state: 'hidden' });
    assert.notEqual((await api(page, '/family-savings/' + goal.id)).progress, '0');
    assert.deepEqual(await api(page, '/transactions'), before);
    await openGoal(page, goal.title);
    await sheet(page).getByText('در حال دریافت تاریخچه…', { exact: true }).waitFor({ state: 'hidden' });
    await sheet(page).getByRole('button', { name: 'جداسازی پیوند', exact: true }).first().waitFor();
    await capture(page, 'mobile-personal-allocation');
    await sheet(page).getByRole('button', { name: 'جداسازی پیوند', exact: true }).first().press('Enter');
    await sheet(page).getByRole('button', { name: 'تأیید جداسازی انتقال', exact: true }).click(); await sheet(page).waitFor({ state: 'hidden' });
    assert.equal((await api(page, '/family-savings/' + goal.id)).progress, '0'); assert.deepEqual(await api(page, '/transactions'), before);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await page.context().close();
  });
  await check('lost response recovers after reload through the original receipt without another financial write', async () => {
    let dropped = false;
    const page = await session({ setup: async context => context.route('**/api/v1/family-wallets/*/transactions', async route => {
      if (!dropped && route.request().method() === 'POST') { dropped = true; await route.fetch(); await route.fulfill({ status: 503, json: { error: 'SERVER', message: 'Fixture lost response' } }); }
      else await route.continue();
    }) });
    const goal = await createGoal(page, 'پاسخ گم‌شده'); await openGoal(page, goal.title);
    await sheet(page).getByRole('button', { name: 'ثبت تراکنش کیف این هدف', exact: true }).click(); await income(page);
    await sheet(page).getByText('نتیجهٔ درخواست قبلی مشخص نیست. ثبت تازه تا بررسی رسید متوقف است.', { exact: true }).waitFor();
    await page.reload(); await page.waitForFunction(() => window.__COPY_PREVIEW_OBSERVED__ === true);
    await savings(page).getByRole('button', { name: 'بررسی رسید عملیات قبلی', exact: true }).click();
    await savings(page).getByRole('button', { name: 'بررسی رسید عملیات قبلی', exact: true }).waitFor({ state: 'hidden' });
    assert.equal(page.writes.filter(write => write.path.endsWith('/transactions')).length, 1);
    assert.equal((await api(page, '/transactions')).filter(tx => tx.account_id === goal.wallet_account_id).length, 1);
    await capture(page, 'mobile-recovered-payment'); await page.context().close();
  });
  await check('invited member sees own history and no manager note; error and offline states retain explicit feedback', async () => {
    const page = await session({ scenario: 'full-member', width: 320 });
    await savings(page).locator('.savings-goal').first().click();
    await sheet(page).getByText('فقط سهم خودتان نمایش داده می‌شود.', { exact: true }).waitFor();
    assert.equal(await sheet(page).getByText('مدیریت هدف و دعوت‌ها', { exact: true }).count(), 0);
    assert.equal(await sheet(page).getByText('نمونه: یادداشت مدیریتی', { exact: true }).count(), 0);
    await capture(page, 'member-320'); await sheet(page).getByRole('button', { name: 'بستن پنجره', exact: true }).click();
    await page.context().setOffline(true);
    await page.locator('.page-visit[data-route="hub"]:not([hidden])').waitFor();
    assert.equal(await page.locator('.family-savings:visible').count(), 0);
    await page.context().setOffline(false); await page.context().close();
    const failed = await session({ scenario: 'errors' }); await savings(failed).getByRole('alert').waitFor();
    assert.equal(await savings(failed).locator('.savings-goal').count(), 0); await capture(failed, 'load-error'); await failed.context().close();
  });
} finally {
  await writeFile(resolve(output, 'result.json'), JSON.stringify(result, null, 2));
  for (const context of contexts) await context.close();
  await browser.close(); await workbench.close();
}
assert.equal(result.externalRequests.length, 0, 'Unexpected external request');
assert.deepEqual(result.errors, []); console.log('Family savings browser checks passed. Evidence: ' + output);
