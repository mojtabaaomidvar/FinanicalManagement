// Real form and reports, only against the local in-memory Copy Studio fixture.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createWorkbench } from './copy-workbench/server.mjs';

const workbench = await createWorkbench();
const base = workbench.origin;
let browser;
try {
  await workbench.initialized;
  assert.ok(workbench.status().ready, workbench.status().message);
  browser = await chromium.launch({ channel: 'msedge', headless: true });
  const root = await browser.newPage();
  await root.goto(base);
  const token = await root.evaluate(() => window.__COPY_WORKBENCH__.csrfToken);
  await root.close();
  for (const width of [375, 1280]) {
    const context = await browser.newContext({ viewport: { width, height: 812 }, reducedMotion: 'reduce' });
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      return /^https?:/.test(url.protocol) && url.origin !== base ? route.abort() : route.continue();
    });
    const response = await context.request.post(base + '/__copy/preview', {
      headers: { Origin: base, 'X-Copy-Workbench-Token': token }, data: { scenarioId: 'full-owner', route: 'transactions' },
    });
    assert.equal(response.status(), 200, (await response.text()).slice(0, 180));
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.setDefaultTimeout(60000);
    await page.goto(base + (await response.json()).url);
    const form = page.locator('.tx-simple:visible');
    const save = form.locator('[type=submit]');
    const amount = form.locator('.tx-amount');
    const fields = form.locator('.tx-share-input input');
    const note = 'آزمون تقسیم هزینه';
    const navigate = route => page.evaluate(route => window.dispatchEvent(new CustomEvent('copy-workbench:navigate', { detail: { route } })), route);
    const active = page.locator('.page-visit:not([hidden])');
    try {
      await active.locator('.tx-item').first().waitFor({ timeout: 90000 });
      await active.getByRole('button', { name: 'افزودن تراکنش', exact: true }).click();
      await page.getByRole('button', { name: 'ثبت دستی', exact: true }).click();
      await form.getByRole('tab', { name: 'درآمد' }).click();
      assert.equal(await form.locator('.tx-shares').count(), 0);
      await form.getByRole('tab', { name: 'هزینه' }).click();
      await amount.fill('100.25');
      const wallet = await page.evaluate(async () => (await (await fetch('/api/v1/accounts')).json()).find(row => row.kind === 'wallet').id);
      await form.getByLabel('حساب تراکنش', { exact: true }).selectOption(wallet);
      await form.locator('.expense-category-trigger').click();
      await page.locator('.expense-category-sheet:visible [data-category-id="food"] .expense-category-parent').click();
      await form.locator('summary').click();
      await form.getByLabel('توضیح تراکنش').fill(note);
      await form.locator('summary').click();
      await form.locator('.tx-shares button').click();
      const select = form.locator('.tx-shares select');
      const ids = [];
      for (const [i, kind] of ['vehicle', 'equipment'].entries()) {
        const key = await select.locator(`option[value^="${kind}:"]`).first().getAttribute('value');
        ids.push(key.split(':')[1]);
        await select.selectOption(key);
        assert.equal(await select.locator(`option[value="${key}"]`).count(), 0);
        assert.ok(await save.isDisabled());
        await fields.nth(i).fill(i === 0 ? '60.10' : '40.15');
      }
      assert.ok(await save.isEnabled());
      assert.ok(await form.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
      await form.locator('.tx-currency-btn').click();
      assert.ok(await save.isEnabled());
      await form.locator('.tx-currency-btn').click();
      await save.click();
      await form.waitFor({ state: 'hidden' });
      const row = active.locator('.tx-item').filter({ hasText: note });
      await row.waitFor();
      await row.locator('[role=status]').waitFor({ state: 'detached' });
      const saved = await page.evaluate(async note => (await (await fetch('/api/v1/transactions')).json()).filter(tx => tx.note === note), note);
      assert.equal(saved.length, 1);
      assert.deepEqual(saved[0].allocations.map(share => share.amount), ['60.1', '40.15']);
      await row.click();
      await page.locator('.tx-detail-sheet .asset-cost-line').nth(1).waitFor();
      await page.getByRole('button', { name: 'بازکردن تراکنش' }).click();
      await amount.fill('110.25');
      assert.ok(await save.isDisabled());
      await fields.first().fill('70.10');
      assert.ok(await save.isEnabled());
      // Move the split outside the default month, then reopen it from both asset reports.
      const details = form.locator('.tx-simple-details');
      if (!await details.evaluate(el => el.open)) await details.locator('summary').click();
      await details.getByLabel('تاریخ و ساعت تراکنش').click();
      const picker = page.locator('.dp-box:visible');
      await picker.getByLabel('ماه قبل').click();
      await picker.locator('button.dp-day').filter({ hasText: /^۱۰$/ }).click();
      await picker.getByRole('button', { name: 'تایید', exact: true }).click();
      await save.click();
      await form.waitFor({ state: 'hidden' });
      await active.locator('.tx-overview').waitFor();
      await row.waitFor({ state: 'hidden' });
      await active.locator('.tx-month-controls').getByLabel('ماه قبل').click();
      await row.waitFor();
      await row.locator('[role=status]').waitFor({ state: 'detached' });
      await active.locator('.tx-current-month').click();
      await row.waitFor({ state: 'hidden' });
      for (const [i, kind] of ['vehicle', 'equipment'].entries()) {
        await navigate(i ? 'equipment' : 'vehicles');
        await page.locator(`#${kind}-${ids[i]} .${kind}-details`).click();
        const link = page.locator('button.asset-cost-line:visible').filter({ hasText: note });
        assert.match(await link.innerText(), i ? /۴۰\.۱۵/ : /۷۰\.۱/);
        await link.click();
        await fields.nth(1).waitFor();
        await form.getByRole('button', { name: 'بستن', exact: true }).click();
        await form.waitFor({ state: 'hidden' });
      }
      assert.deepEqual(errors, []);
      console.log(`PASS ${width}px: split, exact sum, currency, edit review, both cost reports and links`);
    } catch (error) {
      console.error(errors, (await page.locator('body').innerText()).slice(-650));
      throw error;
    } finally { await context.close(); }
  }
} finally { await browser?.close(); await workbench.close(); }
