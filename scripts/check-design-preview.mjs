import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

// همان فایل تحویلی در یک نشست آفلاین باز می‌شود؛ هیچ پاسخ شبکه‌ای جعل نمی‌شود.
const output = resolve('.local-test/design-system/preview');
const build = JSON.parse(await readFile(resolve(output, 'build.json'), 'utf8'));
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const result = { buildId: build.buildId, checks: [], screenshots: [], errors: [], externalRequests: [] };
try {
  for (const width of [360, 1440]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, offline: true, reducedMotion: 'reduce' });
    context.on('request', request => { if (/^https?:/.test(request.url())) result.externalRequests.push(request.url()); });
    const page = await context.newPage();
    page.setDefaultTimeout(20000);
    page.on('pageerror', error => result.errors.push(error.message));
    await page.goto(pathToFileURL(build.path).href);
    await page.waitForFunction(() => window.__COPY_PREVIEW_OBSERVED__ === true);
    assert.equal(await page.evaluate(() => window.__COPY_PREVIEW__.buildId), build.buildId);
    for (const route of ['hub', 'sections', 'children', 'transactions', 'notifications', 'dashboard', 'reports']) {
      await page.evaluate(route => window.dispatchEvent(new CustomEvent('copy-workbench:navigate', { detail: { route } })), route);
      await page.locator(`.page-visit[data-route="${route}"]:not([hidden])`).waitFor();
      if (['dashboard', 'reports'].includes(route)) {
        const charts = page.locator('.page-visit:not([hidden]) canvas[role="img"]');
        await charts.first().waitFor();
        for (const chart of await charts.all()) {
          assert.ok(await chart.getAttribute('aria-label'));
          assert.ok(await chart.evaluate(node => document.getElementById(node.getAttribute('aria-describedby'))?.textContent?.trim()));
        }
      }
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      const path = resolve(output, `${route}-${width}.png`);
      await page.screenshot({ path, animations: 'disabled' }); result.screenshots.push(path);
    }
    await page.getByRole('button', { name: 'افزودن سریع', exact: true }).click();
    await page.locator('#quick-add-menu').getByRole('button', { name: 'کار خانه', exact: true }).click();
    await page.getByRole('dialog', { name: 'کار جدید', exact: true }).waitFor();
    await page.keyboard.press('Escape');
    result.checks.push(`offline file ${width}: seven routes, chart text alternatives and existing task sheet`);
    await context.close();
  }
  assert.deepEqual(result.errors, []); assert.deepEqual(result.externalRequests, []);
  console.log(JSON.stringify({ buildId: result.buildId, checks: result.checks, externalRequests: result.externalRequests.length }));
} finally {
  await writeFile(resolve(output, 'result.json'), JSON.stringify(result, null, 2));
  await browser.close();
}
