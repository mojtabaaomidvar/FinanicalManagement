import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const output = resolve('.local-test/design-release');
const metadata = JSON.parse(await readFile(resolve(output, 'test-build.json'), 'utf8'));
const result = { build_id: metadata.build_id, checks: [], errors: [], external_requests: [], screenshots: [] };
const browser = await chromium.launch({ channel: 'msedge', headless: true });
try {
  for (const width of [360, 1440]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, offline: true, reducedMotion: 'reduce' });
    context.on('request', request => { if (/^https?:/.test(request.url())) result.external_requests.push(request.url()); });
    const page = await context.newPage();
    page.setDefaultTimeout(20000);
    page.on('pageerror', error => result.errors.push(error.message));
    await page.goto(pathToFileURL(resolve(output, 'khaneyar-0.21.0-test.html')).href);
    await page.waitForFunction(() => window.__COPY_PREVIEW_OBSERVED__ === true);
    assert.equal(await page.evaluate(() => window.__COPY_PREVIEW__.buildId), metadata.build_id);
    for (const route of ['hub', 'sections', 'transactions', 'notifications', 'dashboard', 'reports', 'children']) {
      await page.evaluate(route => window.dispatchEvent(new CustomEvent('copy-workbench:navigate', { detail: { route } })), route);
      await page.locator(`.page-visit[data-route="${route}"]:not([hidden])`).waitFor();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      if (['dashboard', 'reports'].includes(route)) {
        const charts = page.locator('.page-visit:not([hidden]) canvas[role="img"]');
        await charts.first().waitFor();
        for (const chart of await charts.all()) assert.ok(await chart.getAttribute('aria-describedby'));
      }
    }
    await page.getByRole('button', { name: 'افزودن سریع', exact: true }).click();
    await page.locator('#quick-add-menu').getByRole('button', { name: 'کار خانه', exact: true }).click();
    await page.getByRole('dialog', { name: 'کار جدید', exact: true }).waitFor();
    await page.keyboard.press('Escape');
    const screenshot = resolve(output, `pwa-test-${width}.png`);
    await page.screenshot({ path: screenshot, animations: 'disabled' }); result.screenshots.push(screenshot);
    result.checks.push(`PWA exact offline preview ${width}: seven routes, chart descriptions and task sheet`);
    await page.goto(pathToFileURL(resolve(output, 'khaneyar-management-0.4.4-test.html')).href);
    await page.locator('.mg-shell').waitFor();
    assert.equal(await page.evaluate(() => window.__KHANEYAR_MANAGEMENT_TEST__.buildId), metadata.build_id);
    for (const label of ['نمای کلی', 'سرور و سرویس‌ها', 'کاربران', 'تنظیمات برنامه', 'نسخه‌ها', 'لاگ سرویس‌ها']) {
      await page.getByRole('button', { name: label, exact: true }).click();
      await page.waitForFunction(() => !document.querySelector('.mg-state[role="status"]'));
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    }
    const managementScreenshot = resolve(output, `management-test-${width}.png`);
    await page.screenshot({ path: managementScreenshot, animations: 'disabled' }); result.screenshots.push(managementScreenshot);
    result.checks.push(`Management exact offline preview ${width}: six pages, isolated demo and zero network`);
    await context.close();
  }
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.external_requests, []);
  result.passed = true;
  console.log(JSON.stringify(result));
} finally {
  await writeFile(resolve(output, 'test-browser-result.json'), JSON.stringify(result, null, 2));
  await browser.close();
}
