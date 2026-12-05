import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const output = resolve('.local-test/postinstall/spotlight');
const build = JSON.parse(await readFile(resolve(output, 'build.json'), 'utf8'));
const base = await readFile(build.path, 'utf8');
const result = { buildId: build.buildId, checks: [], errors: [], consoleErrors: [], externalRequests: [], requests: [] };
const browser = await chromium.launch({ channel: 'msedge', headless: true });
async function load(scenario = 'full-owner', standalone = false) {
  const text = base.replace(/"scenario":\{[^}]+\}/, '"scenario":{"id":' + JSON.stringify(scenario) + '}');
  assert.notEqual(text, base);
  const path = resolve(output, 'state-' + scenario + '.html'); await writeFile(path, text);
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, offline: true, reducedMotion: 'reduce' });
  context.on('request', r => { if (/^https?:/.test(r.url())) result.externalRequests.push(r.url()); });
  if (standalone) await context.addInitScript(() => {
    const match = window.matchMedia.bind(window);
    window.matchMedia = query => query === '(display-mode: standalone)' ? { ...match(query), matches: true, media: query, addEventListener() {}, removeEventListener() {} } : match(query);
  });
  const page = await context.newPage(); page.setDefaultTimeout(12000);
  page.on('pageerror', e => result.errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') result.consoleErrors.push(m.text()); });
  await page.goto(pathToFileURL(path).href);
  await page.waitForFunction(() => window.__COPY_PREVIEW_OBSERVED__ === true);
  await page.locator('.application-shell').waitFor();
  await page.locator('.floating-navigation button').nth(2).click();
  await page.locator('.page-visit[data-route="notifications"]:not([hidden])').waitFor();
  return { page, context };
}
try {
  for (const scenario of ['empty-owner', 'errors']) {
    const { page, context } = await load(scenario);
    if (scenario === 'empty-owner') {
      await page.locator('.notifications-empty').waitFor(); assert.equal(await page.locator('.notifications-error:visible').count(), 0);
    } else {
      await page.locator('.notifications-failures li').first().waitFor(); assert.equal(await page.locator('.notifications-empty:visible').count(), 0);
      await page.getByRole('button', { name: 'تلاش دوباره', exact: true }).click();
      await page.locator('.notifications-failures li').first().waitFor(); assert.equal(await page.locator('.notifications-empty:visible').count(), 0);
    }
    result.checks.push(scenario + ': final bundle retains truthful empty/failure and explicit retry');
    await context.close();
  }
  {
    const { page, context } = await load();
    await page.evaluate(() => {
      const fetch = window.fetch;
      window.__restoreFetch = () => { window.fetch = fetch; };
      window.__fixtureCalls = [];
      window.fetch = (input, init) => {
        const path = new URL(String(input), 'https://portable.invalid').pathname;
        window.__fixtureCalls.push(path);
        if (path === '/api/v1/documents') return Promise.resolve(new Response(JSON.stringify({ error: { code: 'DOCUMENTS_NOT_CONFIGURED', message: 'fixture-private-detail-never-display' } }), { status: 503, headers: { 'Content-Type': 'application/json' } }));
        return fetch(input, init);
      };
    });
    await page.getByRole('button', { name: 'دریافت دوباره اعلان‌ها', exact: true }).click();
    await page.locator('.notifications-failures li').filter({ hasText: 'اسناد خانه' }).waitFor();
    assert.equal(await page.locator('.notifications-empty:visible').count(), 0);
    assert.ok(await page.locator('.notif-item:visible').count() > 0);
    assert.equal(await page.getByText('fixture-private-detail-never-display', { exact: false }).count(), 0);
    result.requests = await page.evaluate(() => window.__fixtureCalls);
    assert.equal(result.requests.filter(p => p === '/api/v1/documents').length, 1);
    await page.evaluate(() => window.__restoreFetch());
    await page.getByRole('button', { name: 'تلاش دوباره', exact: true }).click();
    await page.locator('.notifications-error').waitFor({ state: 'hidden' });
    result.checks.push('single failed source preserves other reminders, hides raw server text, one call per explicit refresh, retry recovers');
    // A delayed response from before disconnect must not reintroduce online-only
    // reminder data after the offline invalidation event.
    await page.evaluate(() => {
      const fetch = window.fetch;
      window.__restoreFetch = () => { window.fetch = fetch; };
      window.fetch = async (input, init) => {
        const response = await fetch(input, init);
        if (new URL(String(input), 'https://portable.invalid').pathname === '/api/v1/vehicles') {
          window.__awaitingOldVehicle = true;
          await new Promise(resolve => { window.__releaseOldVehicle = resolve; });
        }
        return response;
      };
    });
    await page.getByRole('button', { name: 'دریافت دوباره اعلان‌ها', exact: true }).click();
    await page.waitForFunction(() => window.__awaitingOldVehicle === true);
    await page.evaluate(() => { Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false }); window.dispatchEvent(new Event('offline')); window.__releaseOldVehicle(); });
    await page.waitForFunction(() => !document.querySelector('.notif-item[data-domain="vehicles"]'));
    assert.equal(await page.getByText('نمونه: خودروی خانواده', { exact: false }).count(), 0);
    await page.evaluate(() => { window.__restoreFetch(); Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true }); window.dispatchEvent(new Event('online')); });
    await page.locator('.notif-item:visible').first().waitFor();
    await page.locator('.notifications-error').waitFor({ state: 'hidden' });
    result.checks.push('disconnect invalidates delayed vehicle response; reconnect reads a fresh allowed summary');
    await context.close();
  }
  {
    const { page, context } = await load('full-member', true);
    await page.evaluate(() => {
      window.__fixtureCalls = []; const fetch = window.fetch;
      window.fetch = (input, init) => { window.__fixtureCalls.push(new URL(String(input), 'https://portable.invalid').pathname); return fetch(input, init); };
    });
    await page.getByRole('button', { name: 'دریافت دوباره اعلان‌ها', exact: true }).click();
    await page.locator('.notif-item:visible').first().waitFor();
    await page.locator('.notifications-error').waitFor({ state: 'hidden' });
    assert.equal(await page.evaluate(() => window.__fixtureCalls.some(p => p.endsWith('/join-requests'))), false);
    assert.equal(await page.getByText('متقاضی عضویت نمونه', { exact: false }).count(), 0);
    await page.screenshot({ path: resolve(output, 'member-standalone.png'), animations: 'disabled' });
    const gap = await page.locator('.floating-access').evaluate(n => innerHeight - n.getBoundingClientRect().bottom);
    assert.equal(gap, 0);
    result.checks.push('member refresh excludes owner join requests; simulated standalone attaches nav to bottom');
    await context.close();
  }
  assert.deepEqual(result.errors, []); assert.deepEqual(result.consoleErrors, []); assert.deepEqual(result.externalRequests, []);
  result.passed = true;
  console.log(JSON.stringify({ passed: true, checks: result.checks.length }));
} finally {
  await writeFile(resolve(output, 'states-result.json'), JSON.stringify(result, null, 2));
  await browser.close();
}
