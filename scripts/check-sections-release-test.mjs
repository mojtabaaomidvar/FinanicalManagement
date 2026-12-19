import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const output = resolve('.local-test/sections-release/preview');
const metadata = JSON.parse(await readFile(resolve(output, 'test-build.json'), 'utf8'));
const result = { build_id: metadata.buildId, source_hash: metadata.sourceHash, checks: [], errors: [], external_requests: [], screenshots: [] };
const browser = await chromium.launch({ channel: 'msedge', headless: true });
try {
  for (const width of [360, 1440]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, offline: true, reducedMotion: 'reduce' });
    context.on('request', request => { if (/^https?:/.test(request.url())) result.external_requests.push(request.url()); });
    const page = await context.newPage();
    page.setDefaultTimeout(20000);
    page.on('pageerror', error => result.errors.push(error.message));

    await page.goto(pathToFileURL(resolve(output, 'index.html')).href);
    await page.waitForFunction(() => window.__COPY_PREVIEW_OBSERVED__ === true);
    assert.equal(await page.evaluate(() => window.__COPY_PREVIEW__.buildId), metadata.buildId);
    await page.locator('.floating-navigation').waitFor();
    assert.equal(await page.locator('.navigation-home').count(), 1);
    assert.equal(await page.locator('.floating-navigation button[data-nav-group]').count(), 5);
    assert.equal(await page.locator('.maintenance-page').count(), 0);
    assert.equal(await page.locator('.companion-launcher').count(), 1);
    const themes = new Set();
    for (const route of ['hub', 'sections', 'transactions', 'inventory', 'settings']) {
      await page.evaluate(route => window.dispatchEvent(new CustomEvent('copy-workbench:navigate', { detail: { route } })), route);
      await page.locator(`.page-visit[data-route="${route}"]:not([hidden])`).waitFor();
      const theme = await page.locator('.floating-access').getAttribute('data-section-theme');
      if (theme) themes.add(theme);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    }
    assert.ok(themes.size >= 2, 'Section themes should vary across sections');
    const mainShot = resolve(output, `pwa-test-${width}.png`);
    await page.screenshot({ path: mainShot, animations: 'disabled' });
    result.screenshots.push(mainShot);
    result.checks.push(`PWA preview ${width}: bottom navigation, five groups, section themes and assistant launcher`);

    await page.goto(pathToFileURL(resolve(output, 'maintenance.html')).href);
    await page.waitForFunction(() => window.__COPY_PREVIEW_OBSERVED__ === true);
    await page.locator('.maintenance-page').waitFor();
    assert.equal(await page.locator('.floating-navigation').count(), 0);
    assert.equal(await page.locator('.auth-switch').count(), 0);
    const maintenanceShot = resolve(output, `maintenance-${width}.png`);
    await page.screenshot({ path: maintenanceShot, animations: 'disabled' });
    result.screenshots.push(maintenanceShot);
    result.checks.push(`Maintenance preview ${width}: maintenance page replaces login and navigation`);

    await page.goto(pathToFileURL(resolve(output, 'assistant-disabled.html')).href);
    await page.waitForFunction(() => window.__COPY_PREVIEW_OBSERVED__ === true);
    await page.locator('.floating-navigation').waitFor();
    assert.equal(await page.locator('.companion-launcher').count(), 0);
    assert.equal(await page.locator('.household-assistant').count(), 0);
    assert.equal(await page.locator('.floating-navigation button[data-nav-group]').count(), 5);
    const disabledShot = resolve(output, `assistant-disabled-${width}.png`);
    await page.screenshot({ path: disabledShot, animations: 'disabled' });
    result.screenshots.push(disabledShot);
    result.checks.push(`Assistant-disabled preview ${width}: launcher hidden while navigation and add actions remain`);
    await context.close();
  }
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.external_requests, []);
  result.passed = true;
  console.log(`PASS: ${result.checks.length} preview checks; ${result.screenshots.length} screenshots; zero external requests.`);
} finally {
  await writeFile(resolve(output, 'test-browser-result.json'), JSON.stringify(result, null, 2) + '\n');
  await browser.close();
}
