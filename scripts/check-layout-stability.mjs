// Layout stability across data-heavy sections using the isolated in-memory fixture app.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { createWorkbench } from './copy-workbench/server.mjs';

const output = resolve('.local-test/layout-stability');
await mkdir(output, { recursive: true });
const workbench = await createWorkbench({ port: 0 });
await workbench.initialized;
assert.equal(workbench.status().ready, true, workbench.status().message);
const base = workbench.origin;
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const errors = [];
const shifts = [];
try {
  const editor = await browser.newPage();
  await editor.goto(base);
  const token = await editor.evaluate(() => window.__COPY_WORKBENCH__.csrfToken);
  await editor.close();
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'Asia/Tehran', isMobile: true, hasTouch: true });
  await context.route('**/*', interception => {
    const url = new URL(interception.request().url());
    if (['http:', 'https:'].includes(url.protocol) && url.origin !== base) return interception.abort();
    return interception.continue();
  });
  await context.route('**/__copy/ui/preview-bridge.js', async interception => {
    const response = await interception.fetch();
    await interception.fulfill({ response, body: (await response.text())
      .replace("location.port !== '5701'", `location.port !== '${new URL(base).port}'`) });
  });
  const response = await context.request.post(base + '/__copy/preview', {
    headers: { Origin: base, 'X-Copy-Workbench-Token': token },
    data: { route: 'hub', scenarioId: 'full-owner' },
  });
  assert.equal(response.status(), 200);
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(base + (await response.json()).url);
  await page.waitForFunction(() => window.__COPY_PREVIEW_OBSERVED__ === true, undefined, { timeout: 30000 });
  await page.locator('.page-visit[data-route="hub"]:not([hidden])').waitFor();
  await page.evaluate(() => document.fonts.ready);
  // Measure navigation stability after the initial boot read and its startup
  // invalidation refresh have finished; those loading updates are not route shifts.
  await page.waitForFunction(() => !document.querySelector('.courtyard-loader'), undefined, { timeout: 30000 });
  await page.waitForFunction(() => !document.querySelector('.page-visit:not([hidden]) .loading-block .spinner'), undefined, { timeout: 30000 });
  await page.waitForTimeout(1200);
  await page.evaluate(() => {
    window.__stability = { route: 'hub', shifts: [] };
    new PerformanceObserver(list => {
      for (const entry of list.getEntries()) {
        if (entry.hadRecentInput) continue;
        window.__stability.shifts.push({
          route: window.__stability.route,
          value: Number(entry.value.toFixed(4)),
          sources: entry.sources?.map(source => ({
            node: source.node ? `${source.node.tagName}.${String(source.node.className || '').slice(0, 60)}` : null,
            previous: source.previousRect && [source.previousRect.x, source.previousRect.y, source.previousRect.width, source.previousRect.height],
            current: source.currentRect && [source.currentRect.x, source.currentRect.y, source.currentRect.width, source.currentRect.height],
          })),
        });
      }
    }).observe({ type: 'layout-shift', buffered: false });
  });
  async function navigate(route, wait) {
    const before = await page.evaluate(() => window.__stability.shifts.length);
    await page.evaluate(route => {
      window.__stability.route = route;
      window.dispatchEvent(new CustomEvent('copy-workbench:navigate', { detail: { route } }));
    }, route);
    await page.locator(`.page-visit[data-route="${route}"]:not([hidden])`).waitFor();
    await page.waitForTimeout(wait);
    const observed = await page.evaluate(count => window.__stability.shifts.slice(count), before);
    shifts.push(...observed);
    console.log(route, JSON.stringify(observed));
  }
  for (const [route, wait] of [
    ['dashboard', 3000], ['reports', 1500], ['accounts', 1500],
    ['calendar', 3000], ['tasks', 1500], ['sections', 5000],
  ]) await navigate(route, wait);
  for (const route of ['dashboard', 'reports', 'accounts', 'calendar', 'tasks', 'sections']) {
    const routeShifts = shifts.filter(item => item.route === route);
    const total = routeShifts.reduce((sum, item) => sum + item.value, 0);
    assert.ok(total <= 0.001, `${route} should not shift after load: ${JSON.stringify(routeShifts)}`);
  }
  assert.deepEqual(errors, []);
  await writeFile(resolve(output, 'layout-stability.json'), JSON.stringify({ passed: true, shifts, errors }, null, 2));
  console.log('PASS layout stability across 6 sections');
} finally {
  await browser.close();
  await workbench.close();
}
