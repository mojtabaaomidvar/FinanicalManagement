import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { expect } from 'playwright/test';
import { createWorkbench } from './copy-workbench/server.mjs';

const output = resolve('.local-test/notification-openings-browser');
await mkdir(output, { recursive: true });
const workbench = await createWorkbench({ port: 0 });
await workbench.initialized;
assert.equal(workbench.status().ready, true, workbench.status().message);
const base = workbench.origin;
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const result = { checks: [], screenshots: [], errors: [], externalRequests: [] };
const editor = await browser.newPage();
await editor.goto(base);
const token = await editor.evaluate(() => window.__COPY_WORKBENCH__.csrfToken);
await editor.close();
let lastPage;

async function session({ scenario = 'full-owner', width = 360, theme = 'light', reducedMotion = 'no-preference', configure, waitForSummaries = true } = {}) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, timezoneId: 'Asia/Tehran', reducedMotion });
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (['http:', 'https:'].includes(url.protocol) && url.origin !== base) {
      result.externalRequests.push(url.origin + url.pathname);
      return route.abort();
    }
    if (url.pathname.includes('/__copy/apply')) throw new Error('Source editing is forbidden in this check');
    return route.continue();
  });
  await context.route('**/__copy/ui/preview-bridge.js', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: (await response.text())
      .replace("location.port !== '5701'", `location.port !== '${new URL(base).port}'`)
      .replaceAll("document.querySelector('.hub-page')", "document.querySelector('.page-visit:not([hidden])')") });
  });
  const response = await context.request.post(base + '/__copy/preview', {
    headers: { Origin: base, 'X-Copy-Workbench-Token': token }, data: { scenarioId: scenario, route: 'notifications' },
  });
  assert.equal(response.status(), 200);
  const page = await context.newPage();
  lastPage = page;
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => result.errors.push(error.message));
  if (configure) await configure(page);
  await page.goto(base + (await response.json()).url);
  await page.waitForFunction(() => window.__COPY_PREVIEW_OBSERVED__ === true);
  await page.locator('.notifications-page').waitFor();
  if (waitForSummaries) await expect(page.getByText('در حال دریافت اعلان‌ها…', { exact: true })).toHaveCount(0);
  await page.evaluate(theme => document.documentElement.dataset.theme = theme, theme);
  return page;
}

async function api(page, path) {
  return page.evaluate(async path => {
    const response = await fetch('/api/v1' + path);
    if (!response.ok) throw new Error('Fixture API ' + response.status);
    return response.json();
  }, path);
}
async function navigate(page, route = 'notifications') {
  await page.evaluate(route => window.dispatchEvent(new CustomEvent('copy-workbench:navigate', { detail: { route } })), route);
  await page.locator('.page-visit:not([hidden]) .notifications-page').waitFor();
}
async function capture(page, name) {
  const path = resolve(output, name + '.png');
  await page.screenshot({ path, fullPage: true, animations: 'disabled' });
  result.screenshots.push(path);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'horizontal overflow');
}
async function check(name, run) {
  if (process.env.NOTIFICATION_CHECK && !name.includes(process.env.NOTIFICATION_CHECK)) return;
  await run();
  result.checks.push(name);
  console.log('PASS ' + name);
}
const cards = page => page.locator('.page-visit:not([hidden]) .notif-item');

try {
  await check('notification copy and non-success states remain discoverable', async () => {
    const catalog = await (await fetch(base + '/__copy/catalog')).json();
    for (const text of ['بازنشده', 'تراکنش دوره‌ای', 'قبض', 'کار خانه', 'برنامهٔ خانواده',
      'در حال دریافت اعلان‌ها…', 'بخشی از اطلاعات اعلان‌ها دریافت نشد.', 'فعلاً یادآوری‌ای ندارید.']) {
      assert.ok(catalog.entries.some(entry => entry.text === text), text);
    }
  });
  for (const width of [320, 360, 390, 1440]) for (const theme of ['light', 'dark']) {
    await check('compact distinct notification cards at ' + width + ' ' + theme, async () => {
      const page = await session({ width, theme });
      await expect(cards(page).first()).toBeVisible();
      assert.equal(await page.locator('.notif-group-title, .sms-inbox-link').count(), 0);
      assert.equal(await cards(page).count(), await page.locator('.page-visit:not([hidden]) .notif-domain').count());
      assert.ok(await cards(page).locator('.notif-main').evaluateAll(nodes => nodes.every(node => node.getBoundingClientRect().height >= 44)));
      assert.ok((await api(page, '/notifications/prefs')).opened.length === 0, 'visiting must not open cards');
      await capture(page, `notifications-${width}-${theme}`);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      const background = await page.evaluate(() => getComputedStyle(document.body).backgroundColor.match(/[\d.]+/g).slice(0, 3).map(Number));
      assert.ok(theme === 'dark' ? Math.max(...background) < 100 : Math.min(...background) > 180, 'actual rendered theme matches the capture');
      await page.context().close();
    });
  }
  await check('only the selected reminder opens, survives reload, and remains independent from dismissal', async () => {
    const page = await session();
    const target = cards(page).filter({ has: page.locator('.notif-domain', { hasText: 'عضویت' }) }).first();
    const id = await target.getAttribute('data-notification-id');
    const before = await api(page, '/notifications/prefs');
    await target.locator('.notif-main').focus();
    await page.keyboard.press('Enter');
    await expect.poll(async () => (await api(page, '/notifications/prefs')).opened.length).toBe(1);
    const after = await api(page, '/notifications/prefs');
    assert.deepEqual(after.dismissed, before.dismissed);
    await navigate(page);
    await expect(page.locator(`[data-notification-id="${id}"]`)).toHaveAttribute('data-opened', 'true');
    assert.ok(await cards(page).locator('.notif-unopened').count() > 0);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__COPY_PREVIEW_OBSERVED__ === true);
    await navigate(page);
    await expect(page.locator(`[data-notification-id="${id}"]`)).toHaveAttribute('data-opened', 'true');
    await capture(page, 'one-opened-others-unopened');
    await page.context().close();
  });
  await check('failed opening keeps the local receipt and retries it on refresh', async () => {
    let reject = true;
    const page = await session({ configure: async page => {
      await page.route('**/api/v1/notifications/openings', route => reject
        ? route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'SERVER', message: 'Fixture opening failure' } }) })
        : route.continue());
    } });
    const target = cards(page).filter({ has: page.locator('.notif-domain', { hasText: 'عضویت' }) }).first();
    const id = await target.getAttribute('data-notification-id');
    await target.locator('.notif-main').click();
    assert.equal((await api(page, '/notifications/prefs')).opened.length, 0);
    await navigate(page);
    await expect(page.locator(`[data-notification-id="${id}"]`)).toHaveAttribute('data-opened', 'true');
    reject = false;
    await page.getByRole('button', { name: 'دریافت دوباره اعلان‌ها', exact: true }).click();
    await expect.poll(async () => (await api(page, '/notifications/prefs')).opened.length).toBe(1);
    await page.context().close();
  });
  await check('empty state has no phantom SMS or reminder cards', async () => {
    const page = await session({ scenario: 'empty-owner' });
    await expect(page.getByText('فعلاً یادآوری‌ای ندارید.', { exact: true })).toBeVisible();
    assert.equal(await cards(page).count(), 0);
    await capture(page, 'empty');
    await page.context().close();
  });
  await check('pending SMS remains in its inbox and does not inflate the notification badge', async () => {
    const page = await session({ scenario: 'sms-pending' });
    await expect(page.getByText('در حال دریافت اعلان‌ها…', { exact: true })).toHaveCount(0);
    assert.ok((await api(page, '/sms?status=pending')).length > 0);
    assert.equal(await page.locator('.sms-inbox-link').count(), 0);
    const badge = page.locator('.floating-bell b');
    const visibleCount = await cards(page).count();
    if (visibleCount) {
      const count = Number((await badge.innerText()).replace(/[۰-۹]/g, digit => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit))));
      assert.equal(count, visibleCount);
    } else {
      await expect(badge).toHaveCount(0);
    }
    await page.context().close();
  });
  await check('partial errors stay visible and recover without marking reminders opened', async () => {
    let reject = true;
    const page = await session({ configure: async page => {
      await page.route('**/api/v1/documents**', route => reject
        ? route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'SERVER', message: 'Fixture document failure' } }) })
        : route.continue());
    } });
    await expect(page.getByRole('alert').filter({ hasText: 'بخشی از اطلاعات اعلان‌ها دریافت نشد.' })).toBeVisible();
    await capture(page, 'partial-error');
    reject = false;
    await page.getByRole('button', { name: 'تلاش دوباره', exact: true }).focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('.notifications-error')).toHaveCount(0);
    assert.deepEqual((await api(page, '/notifications/prefs')).opened, []);
    await page.context().close();
  });
  await check('loading state remains readable until authorized summaries finish', async () => {
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const page = await session({ waitForSummaries: false, configure: async page => {
      await page.route('**/api/v1/documents**', async route => { await gate; await route.continue(); });
    } });
    try {
      await expect(page.getByRole('status').filter({ hasText: 'در حال دریافت اعلان‌ها…' })).toBeVisible();
      await capture(page, 'loading');
    } finally { release(); }
    await expect(page.getByText('در حال دریافت اعلان‌ها…', { exact: true })).toHaveCount(0);
    await page.context().close();
  });
  await check('quick-add animates upward and downward with inert closed controls and rapid reopen', async () => {
    const page = await session();
    const add = page.getByRole('button', { name: 'افزودن سریع', exact: true });
    const menu = page.locator('#quick-add-menu');
    await expect(menu).toBeHidden();
    assert.equal(await menu.evaluate(node => node.inert), true);
    await add.click();
    await expect(menu).toBeVisible();
    await menu.evaluate(async node => { await Promise.all(node.getAnimations().map(animation => animation.finished)); });
    const openY = await menu.evaluate(node => new DOMMatrixReadOnly(getComputedStyle(node).transform).m42);
    assert.equal(openY, 0);
    await page.keyboard.press('Escape');
    const closing = await menu.evaluate(node => ({
      inert: node.inert, opacity: Number(getComputedStyle(node).opacity),
      transitions: node.getAnimations().map(animation => animation.effect.getKeyframes()),
    }));
    assert.equal(closing.inert, true);
    assert.ok(closing.transitions.some(frames => frames.some(frame => String(frame.transform).includes('24'))), 'downward exit transition');
    await expect(add).toBeFocused();
    await add.click();
    await expect(menu).toHaveAttribute('aria-hidden', 'false');
    await menu.evaluate(async node => { await Promise.all(node.getAnimations().map(animation => animation.finished)); });
    assert.equal(await menu.evaluate(node => node.inert), false);
    await capture(page, 'quick-add-open');
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await page.context().close();
  });
  await check('reduced-motion disables the quick-add transition', async () => {
    const page = await session({ reducedMotion: 'reduce', configure: async page => {
      await page.addInitScript(() => {
        window.__NOTIFICATION_FOCUS_LOG__ = [];
        const original = HTMLElement.prototype.focus;
        HTMLElement.prototype.focus = function (...args) {
          window.__NOTIFICATION_FOCUS_LOG__.push({ tag: this.tagName, className: this.className,
            visibility: getComputedStyle(this).visibility, inert: Boolean(this.closest('[inert]')) });
          return original.apply(this, args);
        };
      });
    } });
      await page.getByRole('button', { name: 'افزودن سریع', exact: true }).click();
    await expect(page.locator('#quick-add-menu button').first()).toBeFocused();
    const durations = await page.locator('#quick-add-menu').evaluate(node => getComputedStyle(node).transitionDuration.split(',').map(value => parseFloat(value)));
    assert.ok(durations.every(seconds => seconds <= 0.001), 'reduced-motion transitions finish within one millisecond');
    await page.keyboard.press('Escape');
    await expect(page.locator('#quick-add-menu')).toBeHidden();
    await page.context().close();
  });
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.externalRequests, []);
  console.log('All notification-opening browser checks passed.');
} catch (error) {
  result.errors.push(error.stack || String(error));
  if (lastPage && !lastPage.isClosed()) result.focusState = await lastPage.evaluate(() => {
    const menu = document.querySelector('#quick-add-menu');
    const first = menu?.querySelector('button');
    return { focusLog: window.__NOTIFICATION_FOCUS_LOG__, active: document.activeElement?.outerHTML.slice(0, 500), menu: menu?.className,
      inert: menu?.inert, visibility: menu && getComputedStyle(menu).visibility,
      first: first && { rect: first.getBoundingClientRect().toJSON(), visibility: getComputedStyle(first).visibility } };
  }).catch(() => null);
  if (lastPage && !lastPage.isClosed()) await capture(lastPage, 'failure').catch(() => {});
  console.error(error);
  process.exitCode = 1;
} finally {
  await writeFile(resolve(output, 'result.json'), JSON.stringify(result, null, 2) + '\n');
  await browser.close();
  await workbench.close();
}
