import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';

const store = resolve('.local-test/instant-interactions-candidate');
const state = JSON.parse(await readFile(resolve(store, 'state.json'), 'utf8'));
const base = `http://127.0.0.1:${state.web_port}`;
const meta = await (await fetch(base + '/__candidate/meta')).json();
assert.equal(meta.id, state.id); assert.equal(meta.production, false);
const output = resolve('.local-test/instant-interactions-check'); await mkdir(output, { recursive: true });
const result = { candidate: meta.id, fingerprint: meta.application_fingerprint, checks: [], errors: [], externalRequests: [], screenshots: [], network: [],
  physicalDeviceTests: false, productionWrites: 0, inferenceCalls: 0 };
const browser = await chromium.launch({ channel: 'msedge', headless: true });
let lastPage;
const sheet = page => page.locator('.modal-sheet:visible');
const active = page => page.locator('.page-visit:not([hidden])');
async function capture(page, name) { const path = resolve(output, name + '.png'); await page.screenshot({ path, animations: 'disabled' }); result.screenshots.push(path); }
async function openModule(page, name) {
  await page.getByRole('button', { name: 'بخش‌ها', exact: true }).click();
  await page.locator(`[data-open-module="${name}"]:visible`).first().click();
  await page.locator(`.page-visit[data-route="${name}"]:not([hidden])`).waitFor();
}
async function session(viewport = { width: 390, height: 844 }, serviceWorkers = 'block') {
  const context = await browser.newContext({ viewport, timezoneId: 'Asia/Tehran', serviceWorkers });
  await context.addInitScript(() => { localStorage.setItem('khaneyar.intro.seen', '1'); localStorage.setItem('khaneyar.a2hs.installed', '1'); });
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (['http:', 'https:'].includes(url.protocol) && url.origin !== base) { result.externalRequests.push(url.origin); await route.abort(); }
    else await route.continue();
  });
  const page = await context.newPage(); lastPage = page; page.setDefaultTimeout(15000);
  page.on('pageerror', error => result.errors.push(error.message));
  page.on('response', async response => {
    if (!response.url().endsWith('/household/mutations')) return;
    try {
      const request = response.request().postDataJSON(), value = await response.json();
      result.network.push({ method: request.method, resource: request.resource, entity: request.entity_id,
        status: response.status(), returnedRows: Array.isArray(value.value) ? value.value.length : value.value?.[request.resource]?.length,
        error: value.error });
    } catch { /* An interrupted test response has no retained body. */ }
  });
  await page.goto(base, { waitUntil: 'domcontentloaded' });
  await page.getByPlaceholder('شماره موبایل', { exact: true }).first().fill('09000000001');
  await page.getByPlaceholder('رمز عبور', { exact: true }).fill('Test12345!');
  const response = page.waitForResponse(response => response.url().endsWith('/auth/login'));
  await page.locator('form').filter({ has: page.getByPlaceholder('رمز عبور', { exact: true }) }).locator('button[type=submit]').click();
  const authResponse = await response; assert.equal(authResponse.status(), 200);
  const auth = await authResponse.json(); page.token = auth.session_token;
  await page.locator('.hub-page:visible').waitFor();
  return page;
}
async function exposeOutbox(page) {
  return page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => { const open = indexedDB.open('mali-man-secure', 1); open.onsuccess = () => resolve(open.result); open.onerror = () => reject(open.error); });
    const read = key => new Promise((resolve, reject) => { const request = db.transaction('kv').objectStore('kv').get(key); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
    const key = await read('__crypto_key__');
    const decrypt = async name => { const value = await read(name); return value ? JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: new Uint8Array(value.iv) }, key, value.ct))) : null; };
    const active = await decrypt('shopping-offline-active'), state = active && await decrypt(active.key); db.close();
    return state ? { pending: state.pending.length, issues: state.pending.filter(entry => entry.status !== 'pending').length, version: state.version } : null;
  });
}
async function waitUntil(read, matches, message) {
  const deadline = Date.now() + 12000;
  let last;
  do {
    last = await read();
    if (matches(last)) return last;
    await new Promise(resolve => setTimeout(resolve, 100));
  } while (Date.now() < deadline);
  assert.fail(message + ': ' + JSON.stringify(last));
}
async function waitOutbox(page, pending) {
  return waitUntil(() => exposeOutbox(page), state => state?.pending === pending, 'Durable outbox did not reach expected size');
}
async function api(page, path) {
  const response = await fetch(base + '/api/v1' + path, { headers: { Authorization: `Bearer ${page.token}`, 'X-Khaneyar-Money-Contract': 'decimal-v1' } });
  assert.equal(response.status, 200); const value = await response.json();
  result.network.push({ read: path, returnedRows: Array.isArray(value) ? value.length : value?.pets?.length });
  return value;
}
async function waitLedger(page, note, amount, count = 1) {
  return waitUntil(async () => (await api(page, '/transactions')).filter(tx => tx.note === note),
    rows => rows.length === count && (count === 0 || rows[0].amount === amount), 'Canonical ledger did not reach expected value');
}
async function newTransaction(page, type, method = 'manual') {
  await active(page).getByRole('button', { name: 'افزودن تراکنش', exact: true }).click();
  await sheet(page).getByRole('button', { name: method === 'sms' ? 'ثبت از طریق پیامک بانکی' : 'ثبت دستی', exact: true }).click();
  if (method === 'manual') await sheet(page).getByRole('tab', { name: type, exact: true }).click();
  else assert.equal(await sheet(page).getByRole('tablist', { name: 'نوع تراکنش', exact: true }).count(), 0);
}
async function fillIncome(page, note, sms = false) {
  if (sms) {
    await sheet(page).getByLabel('متن پیامک بانکی', { exact: true }).fill('واریز مبلغ 1005 ریال; 1405/09/03-14:37:52; ' + note);
    await sheet(page).getByRole('button', { name: 'پردازش و تکمیل فیلدها', exact: true }).click();
  } else await sheet(page).getByLabel('مبلغ درآمد', { exact: true }).fill('100.51');
  const select = sheet(page).getByLabel('حساب تراکنش', { exact: true });
  const option = await select.locator('option:not([value=""]):not([disabled])').first().getAttribute('value');
  assert.ok(option); await select.selectOption(option);
  await sheet(page).getByRole('button', { name: 'دسته‌بندی تراکنش', exact: true }).click();
  await page.locator('.expense-category-sheet:visible').getByRole('button', { name: 'حقوق', exact: true }).click();
  await sheet(page).locator('details').evaluate(element => { element.open = true; });
  await sheet(page).getByLabel('توضیح تراکنش', { exact: true }).fill(note);
}
async function assertLayout(page) {
  await sheet(page).evaluate(element => Promise.all(element.getAnimations()
    .map(animation => animation.finished.catch(() => undefined))));
  const viewport = page.viewportSize(), bounds = await sheet(page).boundingBox();
  assert.ok(bounds && bounds.y >= -1 && bounds.y + bounds.height <= viewport.height + 1, JSON.stringify({ viewport, bounds }));
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
  const footer = await sheet(page).locator('.modal-layout-footer').boundingBox();
  assert.ok(footer && footer.y >= 0 && footer.y + footer.height <= viewport.height + 1, 'Footer inside viewport');
}
async function check(name, work) {
  if (process.env.KY037_CHECK && !process.env.KY037_CHECK.split(',').some(part => name.includes(part))) return;
  try { await work(); result.checks.push(name); console.log('PASS ' + name); }
  catch (error) { result.errors.push(name + ': ' + error.stack); console.error('FAIL ' + name + ': ' + error.message);
    if (lastPage && !lastPage.isClosed()) { await capture(lastPage, 'failure-' + result.errors.length); await writeFile(resolve(output, 'failure.txt'), await lastPage.locator('body').innerText()); } }
}
try {
  if (process.env.KY037_INSPECT) {
    const page = await session(); console.log(await page.locator('body').innerText());
    await openModule(page, 'transactions'); await newTransaction(page, 'درآمد'); console.log(await sheet(page).innerText());
    await capture(page, 'inspect'); await page.context().close();
  } else {
    await check('ordinary expense and transfer share the method picker and keep edit/delete on the same ledger', async () => {
      const page = await session(); await openModule(page, 'transactions');
      const stamp = Date.now(), accounts = await api(page, '/accounts'); assert.ok(accounts.length >= 2);
      for (const [kind, label, amount, category] of [['expense', 'هزینه', '12.35', 'مواد غذایی'], ['transfer', 'انتقال', '21.25', null]]) {
        const note = `${kind} KY037 ${stamp}`;
        await newTransaction(page, label);
        await sheet(page).getByLabel(`مبلغ ${label}`, { exact: true }).fill(amount);
        await sheet(page).getByLabel(kind === 'transfer' ? 'حساب مبدأ' : 'حساب تراکنش', { exact: true }).selectOption(accounts[0].id);
        if (kind === 'transfer') await sheet(page).getByLabel('حساب مقصد', { exact: true }).selectOption(accounts[1].id);
        else {
          await sheet(page).getByRole('button', { name: 'دسته‌بندی تراکنش', exact: true }).click();
          const picker = page.locator('.expense-category-sheet:visible');
          const exact = picker.getByRole('button', { name: category, exact: true });
          if (await exact.count()) await exact.click(); else await picker.locator('[data-category-id="food"] .expense-category-parent').click();
        }
        await sheet(page).locator('details').evaluate(element => { element.open = true; });
        await sheet(page).getByLabel('توضیح تراکنش', { exact: true }).fill(note);
        await sheet(page).getByRole('button', { name: `ثبت ${label}`, exact: true }).click(); await sheet(page).waitFor({ state: 'hidden', timeout: 3000 });
        const item = active(page).locator('.tx-item').filter({ hasText: note }); await item.waitFor();
        await waitLedger(page, note, amount);
        let rows = (await api(page, '/transactions')).filter(tx => tx.note === note); assert.equal(rows.length, 1); assert.equal(rows[0].amount, amount);
        await item.click(); await sheet(page).getByRole('button', { name: 'بازکردن تراکنش', exact: true }).click();
        await sheet(page).getByLabel(`مبلغ ${label}`, { exact: true }).fill('15.55');
        await sheet(page).getByRole('button', { name: 'ذخیرهٔ تغییرات', exact: true }).click(); await sheet(page).waitFor({ state: 'hidden', timeout: 3000 });
        await waitLedger(page, note, '15.55');
        rows = (await api(page, '/transactions')).filter(tx => tx.note === note); assert.equal(rows.length, 1); assert.equal(rows[0].amount, '15.55');
        await item.click(); await sheet(page).getByRole('button', { name: 'بازکردن تراکنش', exact: true }).click();
        page.once('dialog', dialog => dialog.accept()); await sheet(page).getByRole('button', { name: 'حذف تراکنش', exact: true }).click();
        await sheet(page).waitFor({ state: 'hidden', timeout: 3000 }); await item.waitFor({ state: 'hidden' });
        await waitLedger(page, note, null, 0);
      }
      await page.context().close();
    });
    await check('durable offline transaction appears immediately and survives reload before one background delivery', async () => {
      const page = await session(); await openModule(page, 'transactions');
      const note = 'آفلاین KY037 ' + Date.now();
      await newTransaction(page, 'درآمد'); await fillIncome(page, note); await assertLayout(page);
      await page.context().setOffline(true);
      await sheet(page).getByRole('button', { name: 'ثبت درآمد', exact: true }).click();
      await sheet(page).waitFor({ state: 'hidden', timeout: 3000 });
      await active(page).locator('.tx-item').filter({ hasText: note }).waitFor();
      assert.equal((await api(page, '/transactions')).filter(tx => tx.note === note).length, 0);
      // Restore only the static document; API calls remain unavailable during reload.
      await page.context().setOffline(false);
      await page.context().route('**/api/v1/**', route => route.abort('internetdisconnected'));
      await page.reload(); await page.locator('.application-shell').waitFor();
      await page.locator('.tx-item:visible').filter({ hasText: note }).waitFor();
      await capture(page, 'offline-reload');
      await page.context().unroute('**/api/v1/**');
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      await page.waitForFunction(() => !document.querySelector('.tx-item [role="status"]'), { timeout: 12000 });
      assert.equal((await api(page, '/transactions')).filter(tx => tx.note === note).length, 1);
      await page.context().close();
    });
    await check('SMS prefill keeps exact source amount and records through the same form', async () => {
      const page = await session({ width: 1280, height: 900 }); await openModule(page, 'transactions');
      const note = 'پیامک KY037 ' + Date.now(); await newTransaction(page, 'درآمد', 'sms'); await fillIncome(page, note, true);
      assert.match(await sheet(page).getByLabel('مبلغ درآمد', { exact: true }).inputValue(), /۱۰۰[.٫]۵/);
      await sheet(page).getByRole('button', { name: 'ثبت درآمد', exact: true }).click(); await sheet(page).waitFor({ state: 'hidden', timeout: 3000 });
      await active(page).locator('.tx-item').filter({ hasText: note }).waitFor();
      await page.waitForFunction(() => !document.querySelector('.tx-item [role="status"]'));
      const rows = (await api(page, '/transactions')).filter(tx => tx.note === note); assert.equal(rows.length, 1); assert.equal(rows[0].amount, '100.5');
      assert.match(await active(page).locator('.tx-item').filter({ hasText: note }).innerText(), /۱۰۱/);
      await capture(page, 'sms-income'); await page.context().close();
    });
    await check('SMS expense and income auto-detect direction and retain canonical edit delete and duplicate protection', async () => {
      const page = await session(); await openModule(page, 'transactions');
      const accounts = await api(page, '/accounts');
      for (const [kind, label] of [['expense', 'هزینه'], ['income', 'درآمد']]) {
        const note = `SMS ${kind} KY037 ${Date.now()}`;
        const raw = (kind === 'expense' ? 'برداشت' : 'واریز') + ' مبلغ 1099 ریال; 1405/09/03-14:37:52; ' + note;
        async function fill() {
          await newTransaction(page, label, 'sms');
          await sheet(page).getByLabel('متن پیامک بانکی', { exact: true }).fill(raw);
          await sheet(page).getByRole('button', { name: 'پردازش و تکمیل فیلدها', exact: true }).click();
          await sheet(page).getByLabel('حساب تراکنش', { exact: true }).selectOption(accounts[0].id);
          await sheet(page).getByRole('button', { name: 'دسته‌بندی تراکنش', exact: true }).click();
          if (kind === 'expense') await page.locator('.expense-category-sheet:visible [data-category-id="food"] .expense-category-parent').click();
          else await page.locator('.expense-category-sheet:visible').getByRole('button', { name: 'حقوق', exact: true }).click();
          await sheet(page).locator('details').evaluate(element => { element.open = true; });
          await sheet(page).getByLabel('توضیح تراکنش', { exact: true }).fill(note);
        }
        await fill();
        await sheet(page).getByRole('button', { name: `ثبت ${label}`, exact: true }).click();
        await sheet(page).waitFor({ state: 'hidden', timeout: 3000 }); await waitLedger(page, note, '109.9');
        const item = active(page).locator('.tx-item').filter({ hasText: note }); await item.click();
        await sheet(page).getByRole('button', { name: 'بازکردن تراکنش', exact: true }).click();
        await sheet(page).getByLabel(`مبلغ ${label}`, { exact: true }).fill('110.1');
        await sheet(page).getByRole('button', { name: 'ذخیرهٔ تغییرات', exact: true }).click();
        await sheet(page).waitFor({ state: 'hidden', timeout: 3000 }); await waitLedger(page, note, '110.1');
        await item.click(); await sheet(page).getByRole('button', { name: 'بازکردن تراکنش', exact: true }).click();
        page.once('dialog', dialog => dialog.accept()); await sheet(page).getByRole('button', { name: 'حذف تراکنش', exact: true }).click();
        await sheet(page).waitFor({ state: 'hidden', timeout: 3000 }); await waitLedger(page, note, null, 0);
        await fill();
        await sheet(page).getByRole('button', { name: `ثبت ${label}`, exact: true }).click();
        await sheet(page).waitFor({ state: 'hidden', timeout: 3000 });
        await waitUntil(() => exposeOutbox(page), value => value?.issues === 1, 'Repeated SMS must remain a recoverable conflict');
        assert.equal((await api(page, '/transactions')).filter(tx => tx.note === note).length, 0);
        await page.getByRole('button', { name: /تغییر نیازمند بررسی/ }).click();
        page.once('dialog', dialog => dialog.accept());
        await sheet(page).getByRole('button', { name: 'کنارگذاشتن تغییر محلی', exact: true }).click();
        await waitOutbox(page, 0); await sheet(page).getByRole('button', { name: 'بستن پنجره', exact: true }).click();
      }
      await page.context().close();
    });
    await check('visible viewport keeps footer reachable, focus stable and draft intact in portrait and landscape', async () => {
      const page = await session(); await openModule(page, 'transactions'); await newTransaction(page, 'درآمد'); await fillIncome(page, 'متن فارسی English');
      for (const viewport of [{ width: 375, height: 450 }, { width: 844, height: 390 }, { width: 390, height: 844 }]) {
        await page.setViewportSize(viewport); await sheet(page).getByLabel('توضیح تراکنش', { exact: true }).focus();
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        await assertLayout(page); assert.equal(await sheet(page).getByLabel('توضیح تراکنش', { exact: true }).inputValue(), 'متن فارسی English');
        const bounds = await sheet(page).getByLabel('توضیح تراکنش', { exact: true }).boundingBox();
        assert.ok(bounds.y >= 0 && bounds.y + bounds.height <= viewport.height + 1, 'Focused field visible');
        await capture(page, `viewport-${viewport.width}-${viewport.height}`);
      }
      await page.context().close();
    });
    await check('runtime theme changes only the active bulb color and preserves geometry', async () => {
      const page = await session();
      const colors = await page.evaluate(() => {
        const spot = document.querySelector('.navigation-spotlight'), root = document.documentElement;
        const original = root.dataset.theme;
        const measure = () => { const style = getComputedStyle(spot, '::before'); const rect = spot.getBoundingClientRect(); return { color: style.backgroundColor, w: rect.width, h: rect.height }; };
        root.dataset.theme = 'light'; const light = measure(); root.dataset.theme = 'dark'; const dark = measure();
        if (original === undefined) delete root.dataset.theme; else root.dataset.theme = original;
        return { light, dark };
      });
      assert.equal(colors.light.color, 'rgb(255, 255, 255)'); assert.equal(colors.dark.color, 'rgb(255, 213, 79)');
      assert.equal(colors.light.w, colors.dark.w); assert.equal(colors.light.h, colors.dark.h);
      await page.context().close();
    });
    await check('pet profile commits offline without waiting for a slow delivery, preserving form data and footer', async () => {
      const page = await session(); await openModule(page, 'pets');
      await active(page).getByRole('button', { name: 'ثبت حیوان جدید', exact: true }).waitFor();
      await active(page).getByRole('button', { name: 'ثبت حیوان جدید', exact: true }).click();
      const name = 'حیوان KY037 ' + Date.now(); await sheet(page).getByLabel('نام حیوان', { exact: true }).fill(name);
      await sheet(page).getByLabel('نوع حیوان', { exact: true }).fill('گربه'); await assertLayout(page);
      await page.context().setOffline(true);
      assert.equal(await sheet(page).getByLabel('نام حیوان', { exact: true }).inputValue(), name);
      await sheet(page).getByRole('button', { name: 'ذخیرهٔ مشخصات حیوان', exact: true }).click();
       await sheet(page).waitFor({ state: 'hidden', timeout: 3000 }); await active(page).getByRole('button', { name: `جزئیات ${name}`, exact: true }).waitFor();
       await waitOutbox(page, 1);
      assert.equal((await api(page, '/pets')).pets.filter(pet => pet.name === name).length, 0);
      await page.context().setOffline(false); await page.evaluate(() => window.dispatchEvent(new Event('online')));
      await waitOutbox(page, 0); assert.equal((await api(page, '/pets')).pets.filter(pet => pet.name === name).length, 1);
      await capture(page, 'pet-offline'); await page.context().close();
    });
    await check('calendar event stays visible and its form survives disconnection', async () => {
      const page = await session(); await openModule(page, 'calendar');
      await active(page).getByRole('button', { name: '+ افزودن', exact: true }).click();
      const name = 'رویداد KY037 ' + Date.now(); await sheet(page).getByLabel('عنوان رویداد', { exact: true }).fill(name);
      await page.context().setOffline(true); await sheet(page).getByRole('button', { name: 'ثبت', exact: true }).click();
      await sheet(page).waitFor({ state: 'hidden', timeout: 3000 }); await active(page).getByText(name, { exact: true }).first().waitFor();
      assert.equal((await api(page, '/events')).filter(event => event.title === name).length, 0);
      await capture(page, 'calendar-offline'); await page.context().close();
    });
    await check('vehicle and equipment save locally while document reads are delayed', async () => {
      const page = await session(); let release;
      const delayed = new Promise(resolve => { release = resolve; });
      await page.context().route('**/api/v1/documents', async route => { await delayed; await route.continue().catch(() => undefined); });
      try {
        for (const [resource, openLabel, fieldLabel, saveLabel] of [
          ['vehicles', 'ثبت خودروی جدید', 'نام خودرو', 'ذخیرهٔ خودرو'],
          ['equipment', 'ثبت وسیلهٔ جدید', 'نام وسیله', 'ذخیرهٔ وسیله'],
        ]) {
          await openModule(page, resource); await active(page).getByRole('button', { name: openLabel, exact: true }).click();
          const title = resource + ' KY037 ' + Date.now(); await sheet(page).getByLabel(fieldLabel, { exact: true }).fill(title);
          await assertLayout(page); await page.context().setOffline(true);
          await sheet(page).getByRole('button', { name: saveLabel, exact: true }).click();
          await sheet(page).waitFor({ state: 'hidden', timeout: 3000 }); await active(page).getByText(title, { exact: true }).first().waitFor();
          await waitOutbox(page, 1);
          await page.context().setOffline(false); await page.evaluate(() => window.dispatchEvent(new Event('online'))); await waitOutbox(page, 0);
          const value = await api(page, '/' + resource), rows = Array.isArray(value) ? value : value[resource];
          assert.equal(rows.filter(row => row.title === title).length, 1);
        }
      } finally { release(); await page.context().close(); }
    });
    await check('own profile preserves an unsaved draft through a background refresh and commits offline', async () => {
      const page = await session();
      await page.getByRole('button', { name: 'پروفایل و تنظیمات', exact: true }).click();
      await page.locator('.set-row-profile:visible').click();
      const input = active(page).getByPlaceholder('نام شما', { exact: true }); await input.waitFor();
      const draft = 'پروفایل KY037 ' + Date.now(); await input.fill(draft);
      const refreshed = page.waitForResponse(response => response.url().endsWith('/auth/session'));
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      await refreshed;
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert.equal(await input.inputValue(), draft, 'Background refresh must not reset entered profile data');
      await page.context().setOffline(true);
      await active(page).getByRole('button', { name: 'ذخیره پروفایل', exact: true }).click();
      await waitOutbox(page, 1);
      assert.equal((await api(page, '/auth/members')).some(member => member.name === draft), false);
      await page.context().setOffline(false); await page.evaluate(() => window.dispatchEvent(new Event('online')));
      await waitOutbox(page, 0);
      assert.equal((await api(page, '/auth/members')).filter(member => member.name === draft).length, 1);
      await page.context().close();
    });
    await check('a real service worker restores the offline shell and two tabs deliver a queued transaction once', async () => {
      const page = await session({ width: 390, height: 844 }, 'allow');
      await waitUntil(() => page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.active?.state),
        state => state === 'activated', 'Candidate service worker did not activate');
      await page.reload(); await page.locator('.application-shell').waitFor();
      await waitUntil(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)), Boolean, 'Candidate worker does not control page');
      await openModule(page, 'transactions');
      const note = 'SW دو تب KY037 ' + Date.now(); await newTransaction(page, 'درآمد'); await fillIncome(page, note);
      await page.context().setOffline(true);
      await sheet(page).getByRole('button', { name: 'ثبت درآمد', exact: true }).click(); await sheet(page).waitFor({ state: 'hidden', timeout: 3000 });
      await waitOutbox(page, 1); await page.reload();
      await active(page).locator('.tx-item').filter({ hasText: note }).waitFor();
      const peer = await page.context().newPage(); await peer.goto(base); await peer.locator('.application-shell').waitFor();
      peer.token = page.token;
      assert.equal((await exposeOutbox(peer)).pending, 1);
      const apiCaches = await page.evaluate(async () => {
        const urls = (await Promise.all((await caches.keys()).map(async key => (await (await caches.open(key)).keys()).map(request => request.url)))).flat();
        return urls.filter(url => new URL(url).pathname.startsWith('/api/'));
      });
      assert.deepEqual(apiCaches, []);
      await page.context().setOffline(false);
      await Promise.all([page, peer].map(tab => tab.evaluate(() => window.dispatchEvent(new Event('online')))));
      await waitOutbox(page, 0); await waitOutbox(peer, 0); await waitLedger(page, note, '100.51');
      await capture(page, 'service-worker-offline'); await page.context().close();
    });
    await check('a rejected local transaction retains its original input and exposes recovery without a fake server success', async () => {
      const page = await session(); await openModule(page, 'transactions');
      const note = 'رد شدن KY037 ' + Date.now(); await newTransaction(page, 'درآمد'); await fillIncome(page, note);
      await page.context().route('**/api/v1/household/mutations', route => route.fulfill({ status: 422, json: { error: 'INVALID_INPUT', message: 'خطای کنترل‌شدهٔ دادهٔ آزمایشی' } }));
      await sheet(page).getByRole('button', { name: 'ثبت درآمد', exact: true }).click(); await sheet(page).waitFor({ state: 'hidden', timeout: 3000 });
      await page.getByRole('button', { name: /تغییر نیازمند بررسی/ }).click();
      await sheet(page).getByText('خطای کنترل‌شدهٔ دادهٔ آزمایشی', { exact: true }).waitFor();
      assert.equal((await api(page, '/transactions')).filter(tx => tx.note === note).length, 0);
      const state = await exposeOutbox(page); assert.equal(state.pending, 1); assert.equal(state.issues, 1); assert.equal(state.version, 2);
      const download = page.waitForEvent('download'); await sheet(page).getByRole('button', { name: 'دریافت نسخهٔ تغییر', exact: true }).click();
      const file = await download; const saved = resolve(output, 'rejected-change.json'); await file.saveAs(saved);
      const change = JSON.parse(await readFile(saved, 'utf8')); assert.equal(change.change.payload.body.note, note);
      await capture(page, 'recoverable-rejection'); await page.context().close();
    });
  }
  assert.deepEqual(result.externalRequests, []); assert.deepEqual(result.errors, []); result.passed = true;
} catch (error) { result.errors.push(error.stack); result.passed = false; }
finally { await browser.close(); await writeFile(resolve(output, 'browser.json'), JSON.stringify(result, null, 2)); }
console.log(JSON.stringify(result, null, 2)); if (!result.passed) process.exitCode = 1;
