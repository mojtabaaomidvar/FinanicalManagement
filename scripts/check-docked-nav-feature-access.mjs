import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const output = resolve(process.env.KHANEHYAR_DOCKED_OUTPUT || '.local-test/postinstall/spotlight');
const preview = resolve(process.env.KHANEHYAR_DESIGN_PREVIEW_OUTPUT || output);
await mkdir(output, { recursive: true });
const build = JSON.parse(await readFile(resolve(preview, 'build.json'), 'utf8'));
const result = { buildId: build.buildId, checks: [], errors: [], externalRequests: [], screenshots: [] };
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const navigate = async (page, route) => {
  await page.evaluate(route => window.dispatchEvent(new CustomEvent('copy-workbench:navigate', { detail: { route } })), route);
  await page.locator(`.page-visit[data-route="${route}"]:not([hidden])`).waitFor();
};
async function start(width, theme) {
  const context = await browser.newContext({ viewport: { width, height: 844 }, isMobile: width < 768, hasTouch: width < 768, offline: true, reducedMotion: 'reduce' });
  context.on('request', request => { if (/^https?:/.test(request.url())) result.externalRequests.push(request.url()); });
  const page = await context.newPage(); page.setDefaultTimeout(12000);
  page.on('pageerror', error => result.errors.push(error.message));
  await page.goto(pathToFileURL(build.path).href);
  await page.waitForFunction(() => window.__COPY_PREVIEW_OBSERVED__ === true);
  await page.locator('.application-shell').waitFor();
  await page.waitForFunction(() => !document.body.textContent.includes('در حال دریافت اطلاعات خانه…'));
  await page.getByRole('button', { name: 'پروفایل و تنظیمات', exact: true }).click();
  await page.getByRole('radio', { name: theme === 'dark' ? 'تیره' : 'روشن', exact: true }).click();
  await page.waitForFunction(theme => document.documentElement.dataset.theme === theme, theme);
  await navigate(page, 'hub');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), theme);
  return { page, context };
}
async function capture(page, name) {
  const path = resolve(output, name + '.png'); await page.screenshot({ path, animations: 'disabled' }); result.screenshots.push(path);
}
try {
  for (const width of [320, 390, 768, 1440]) for (const theme of ['light', 'dark']) {
    const { page, context } = await start(width, theme);
    const bounds = await page.evaluate(() => {
      const shell = document.querySelector('.application-shell').getBoundingClientRect();
      const dock = document.querySelector('.floating-access'), r = dock.getBoundingClientRect();
       return { bottom: r.bottom, shellBottom: shell.bottom, left: r.left, right: r.right, shellLeft: shell.left, shellRight: shell.right,
         offset: parseFloat(getComputedStyle(dock).bottom),
        avatar: getComputedStyle(document.querySelector('.hub-avatar')).borderRadius };
    });
    assert.equal(bounds.bottom + bounds.offset, bounds.shellBottom); assert.equal(bounds.left, bounds.shellLeft); assert.equal(bounds.right, bounds.shellRight);
    assert.equal(bounds.avatar, '50%');
    await page.getByRole('button', { name: 'پروفایل و تنظیمات', exact: true }).click();
    await page.locator('.page-visit[data-route="settings"]:not([hidden])').waitFor();
    assert.equal(await page.locator('.floating-access:visible').count(), 0);
    assert.equal(await page.getByRole('button', { name: 'افزودن سریع', exact: true }).count(), 0);
    const inset = await page.locator('.page-visit[data-route="settings"] .page-scroll').first().evaluate(n => parseFloat(getComputedStyle(n).paddingBottom));
    assert.ok(inset < 40);
    await navigate(page, 'hub');
    await page.locator('.floating-navigation').waitFor();
    const inactive = page.locator('.floating-navigation button').nth(1);
    await inactive.hover(); await page.mouse.down();
    const held = await page.locator('.floating-navigation').evaluate(n => {
      const selected = n.querySelector('button[aria-current]').getBoundingClientRect(), beam = n.querySelector('.navigation-spotlight').getBoundingClientRect();
      const other = n.querySelectorAll('button')[1], s = getComputedStyle(other);
      return { delta: Math.abs(selected.x + selected.width / 2 - beam.x - beam.width / 2), background: s.backgroundColor, shadow: s.boxShadow };
    });
    assert.ok(held.delta < 1); assert.equal(held.background, 'rgba(0, 0, 0, 0)'); assert.equal(held.shadow, 'none');
    await page.mouse.up();
    await navigate(page, 'hub');
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), theme);
    await capture(page, `docked-${width}-${theme}`);
    result.checks.push(`${width}/${theme}: floating nav, circular avatar, settings hides nav/add, inactive hold/hover has no halo`);
    await context.close();
  }
  {
    const { page, context } = await start(390, 'light');
    await page.evaluate(() => {
      const original = window.fetch;
      window.__featureTest = { mode: 'disabled', sources: ['/api/v1/transactions', '/api/v1/documents', '/api/v1/equipment'], calls: [] };
      window.fetch = async (input, init) => {
        const path = new URL(String(input), 'https://portable.invalid').pathname;
        const test = window.__featureTest; test.calls.push(path);
        if (test.sources.includes(path) && test.mode !== 'enabled') return new Response(JSON.stringify({
          error: test.mode === 'disabled' ? 'FEATURE_DISABLED' : 'SERVER', message: 'fixture-private-policy-detail',
        }), { status: 503, headers: { 'Content-Type': 'application/json' } });
        const response = await original(input, init);
        if (path === '/api/v1/documents' && response.ok) {
          const rows = await response.json();
          rows[0].expiry_date = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
          return new Response(JSON.stringify(rows), { headers: { 'Content-Type': 'application/json' } });
        }
        if (path === '/api/v1/accounts' && response.ok) {
          const rows = await response.json(); rows[0].title = 'حساب سالم تازه';
          return new Response(JSON.stringify(rows), { headers: { 'Content-Type': 'application/json' } });
        }
        return response;
      };
    });
    await navigate(page, 'notifications');
    await page.locator('.notifications-refresh-action').focus();
    await page.keyboard.press('Enter');
    await page.locator('.notifications-disabled').waitFor();
    await page.locator('.notifications-error').waitFor({ state: 'hidden' });
    assert.equal(await page.locator('.notif-item[data-domain="documents"], .notif-item[data-domain="equipment"]:visible').count(), 0);
    assert.ok(await page.locator('.notif-item:visible').count() > 0);
    assert.equal(await page.getByText('fixture-private-policy-detail', { exact: false }).count(), 0);
    await navigate(page, 'accounts');
    await page.getByText('حساب سالم تازه', { exact: true }).first().waitFor();
    await navigate(page, 'hub');
    await page.locator('[data-billboard-card="transaction"] .home-billboard-status').getByText('این بخش موقتاً توسط مدیر سامانه غیرفعال است؛ اطلاعات قبلی حفظ می‌شود.', { exact: true }).waitFor();
    assert.equal(await page.locator('[data-billboard-card="transaction"] .home-billboard-primary').isDisabled(), true);
    await capture(page, 'feature-disabled-home');
    await navigate(page, 'sections');
    await page.locator('.page-visit[data-route="sections"] [data-home-module="finance"]').getByText('موقتاً توسط مدیر سامانه غیرفعال است', { exact: true }).waitFor();
    await navigate(page, 'hub');
    result.checks.push('disabled transactions/documents/equipment preserve fresh healthy account reads/reminders; disabled data removed, no generic incomplete warning or private text');

    await page.evaluate(() => { window.__featureTest.mode = 'enabled'; });
    await navigate(page, 'notifications');
    await page.locator('.notifications-refresh-action').focus();
    await page.keyboard.press('Enter');
    await page.locator('.notifications-disabled').waitFor({ state: 'hidden' });
    await page.locator('.notif-item[data-domain="documents"]').first().waitFor();
    assert.equal(await page.locator('.notifications-error:visible').count(), 0);
    await navigate(page, 'hub');
    await page.locator('[data-billboard-card="transaction"] .home-billboard-primary:not([disabled])').waitFor();
    await navigate(page, 'notifications');
    result.checks.push('re-enabling modules restores fresh reminders without reload or duplicated writes');

    await page.evaluate(() => { window.__featureTest.mode = 'failure'; });
    await page.locator('.notifications-refresh-action').focus();
    await page.keyboard.press('Enter');
    await page.locator('.notifications-error').waitFor();
    assert.equal(await page.locator('.notifications-disabled:visible').count(), 0);
    assert.ok(await page.locator('.notif-item:visible').count() > 0);
    await capture(page, 'actual-server-error-still-visible');
    result.checks.push('ordinary503 remains an explicit error while successful sources remain visible');
    await context.close();
  }
  assert.deepEqual(result.errors, []); assert.deepEqual(result.externalRequests, []);
  result.passed = true;
  console.log(JSON.stringify({ passed: true, groups: result.checks.length, screenshots: result.screenshots.length }));
} finally {
  await writeFile(resolve(output, 'docked-feature-access-result.json'), JSON.stringify(result, null, 2));
  await browser.close();
}
