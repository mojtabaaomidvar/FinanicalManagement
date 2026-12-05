import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const output = resolve('.local-test/postinstall/spotlight');
const build = JSON.parse(await readFile(resolve(output, 'build.json'), 'utf8'));
const source = build.path;
const result = { buildId: build.buildId, checks: [], images: [], errors: [], externalRequests: [] };
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, offline: true, reducedMotion: 'reduce' });
context.on('request', r => { if (/^https?:/.test(r.url())) result.externalRequests.push(r.url()); });
const page = await context.newPage(); page.setDefaultTimeout(12000);
page.on('pageerror', error => result.errors.push(error.message));
const shot = async name => { const path = resolve(output, name + '.png'); await page.screenshot({ path, animations: 'disabled' }); result.images.push(path); };
const navigate = async route => {
  await page.evaluate(route => window.dispatchEvent(new CustomEvent('copy-workbench:navigate', { detail: { route } })), route);
  await page.locator(`.page-visit[data-route="${route}"]:not([hidden])`).waitFor();
};
async function transaction(type) {
  await page.getByRole('button', { name: 'افزودن سریع', exact: true }).click();
  await page.locator('#quick-add-menu').getByRole('button', { name: 'تراکنش مالی', exact: true }).click();
  await page.locator('#quick-add-menu').getByRole('button', { name: type === 'expense' ? 'هزینه' : 'درآمد', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'تراکنش', exact: true }); await form.waitFor(); return form;
}
try {
  await page.goto(pathToFileURL(source).href);
  await page.waitForFunction(() => window.__COPY_PREVIEW_OBSERVED__ === true);
  await page.locator('.application-shell').waitFor();
  await page.waitForFunction(() => !document.body.textContent.includes('در حال دریافت اطلاعات خانه…'));
  await page.evaluate(() => {
    const root = document.documentElement;
    root.style.setProperty('--safe-top', '47px'); root.style.setProperty('--safe-bottom', '34px');
    root.style.setProperty('--app-viewport-top', '32px'); root.style.setProperty('--app-viewport-height', '650px');
  });
  // Headless mobile emulation can retain pre-render geometry even after a
  // forced layout read. Capture the rendered frame before measuring it.
  await shot('safe-area-home');
  const geometry = await page.evaluate(() => {
    const bounds = s => { const n = document.querySelector(s), r = n.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, paddingTop: parseFloat(getComputedStyle(n).paddingTop) }; };
    return { shell: bounds('.application-shell'), nav: bounds('.floating-access'), header: bounds('.page-visit:not([hidden]) .shared-page-header') };
  });
  result.geometry = geometry;
  assert.equal(geometry.shell.top, 32); assert.equal(geometry.shell.bottom, 682);
  assert.equal(geometry.shell.bottom - geometry.nav.bottom, 0); assert.equal(geometry.header.paddingTop, 67);
  assert.equal(await page.locator('.floating-access').evaluate(n => parseFloat(getComputedStyle(n).paddingBottom)), 34);
  result.checks.push('simulated safe top47/bottom34 and viewport offset32/height650: no duplicated nav inset');
  await navigate('accounts');
  await page.locator('.page-visit:not([hidden]) [role="button"][aria-label^="جزئیات "]').first().click();
  const sheet = page.locator('.wallet-account-sheet'); await sheet.waitFor();
  // Opening a dialog legitimately focuses it and refreshes visualViewport. Set
  // the synthetic viewport again after that real focus event, before measuring.
  await page.evaluate(() => {
    document.documentElement.style.setProperty('--app-viewport-top', '32px');
    document.documentElement.style.setProperty('--app-viewport-height', '650px');
  });
  await shot('safe-area-account');
  const inset = await sheet.evaluate(n => {
    const r = n.getBoundingClientRect(), button = [...n.querySelectorAll('button')].at(-1).getBoundingClientRect();
    return { top: r.top, bottom: r.bottom, buttonBottom: button.bottom, padding: parseFloat(getComputedStyle(n).paddingBottom) };
  });
  assert.equal(inset.bottom, 674); assert.ok(inset.padding >= 26); assert.ok(inset.buttonBottom <= 648);
  result.checks.push('sheet edge8 with bottom safe area reserved once inside content');
  await page.keyboard.press('Escape');
  await page.evaluate(() => {
    for (const key of ['--safe-top', '--safe-bottom', '--app-viewport-top', '--app-viewport-height']) document.documentElement.style.removeProperty(key);
    const original = window.fetch;
    window.__postinstallWrites = [];
    window.fetch = async (input, init = {}) => {
      const path = String(input).split('?')[0];
      if (init.method === 'POST' && /\/(transactions|subcategories)$/.test(path)) window.__postinstallWrites.push({ path, body: JSON.parse(init.body) });
      return original(input, init);
    };
  });
  for (const type of ['expense', 'income']) {
    const form = await transaction(type);
    await form.locator('.tx-amount').fill('1200');
    const account = form.getByLabel('حساب تراکنش', { exact: true });
    const available = await account.locator('option').evaluateAll(options => options.find(o => o.value && !o.disabled)?.value);
    assert.ok(available); await account.selectOption(available);
    if (type === 'expense') await form.getByRole('button', { name: 'کارت کشیدم', exact: true }).click();
    await form.getByRole('button', { name: 'دسته‌بندی تراکنش', exact: true }).click();
    const picker = page.getByRole('dialog', { name: type === 'expense' ? 'دسته‌بندی هزینه' : 'دسته‌بندی درآمد', exact: true });
    await picker.getByRole('searchbox').fill(type === 'expense' ? 'کلاس موسیقی' : 'اضافه کاری');
    await picker.getByRole('button', { name: type === 'expense' ? 'کلاس موسیقی' : 'اضافه‌کاری', exact: true }).click();
    if (type === 'income') {
      await page.setViewportSize({ width: 390, height: 430 });
      await form.locator('.tx-amount').focus();
      await page.locator('.application-shell.keyboard-open').waitFor();
      await shot('keyboard-income');
      assert.equal(await page.locator('.floating-access:visible').count(), 0);
      const rect = await form.boundingBox(); assert.ok(rect.y >= 0 && rect.y + rect.height <= 430);
      await page.setViewportSize({ width: 390, height: 844 });
    }
    await form.getByRole('button', { name: type === 'expense' ? 'ثبت هزینه' : 'ثبت درآمد', exact: true }).click();
    try { await form.waitFor({ state: 'hidden' }); }
    catch (error) {
      await shot(type + '-save-attempt');
      result.saveAttempt = { type, form: await form.innerText(), alerts: await page.locator('[role="alert"],.toast').allTextContents(), writes: await page.evaluate(() => window.__postinstallWrites) };
      throw error;
    }
    const writes = await page.evaluate(() => window.__postinstallWrites);
    const txs = writes.filter(row => row.path.endsWith('/transactions') && row.body.type === type);
    assert.equal(txs.length, 1);
    assert.equal(txs[0].body.category, type === 'expense' ? 'edu' : 'salary');
    assert.ok(txs[0].body.subcategory_id);
    const tag = writes.find(row => row.path.endsWith('/subcategories') && row.body.name === (type === 'expense' ? 'کلاس موسیقی' : 'اضافه‌کاری'));
    assert.ok(tag); assert.equal(tag.body.category, type === 'expense' ? 'edu' : 'salary');
    result.checks.push(type + ': correct existing parent/detail and exactly one synthetic transaction');
  }
  assert.deepEqual(result.errors, []); assert.deepEqual(result.externalRequests, []);
  result.passed = true;
  console.log(JSON.stringify({ passed: true, checks: result.checks.length, screenshots: result.images.length }));
} finally {
  await writeFile(resolve(output, 'save-and-insets.json'), JSON.stringify(result, null, 2));
  await context.close(); await browser.close();
}
