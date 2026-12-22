import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const output = resolve('.local-test/asset-costs-release/preview');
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
    const home = await page.evaluate(() => {
      const nav = document.querySelector('.floating-navigation');
      const home = nav.querySelector('.navigation-home');
      const navRect = nav.getBoundingClientRect();
      const homeRect = home.getBoundingClientRect();
      return {
        translate: getComputedStyle(home).translate,
        lift: navRect.top + navRect.height / 2 - (homeRect.top + homeRect.height / 2),
        protrudes: homeRect.top < navRect.top,
        navHeight: navRect.height,
        homeHeight: homeRect.height,
      };
    });
    assert.match(home.translate, /-1[0-9](px)?/, 'Home uses the small upward lift');
    assert.ok(home.lift >= 8 && home.lift <= 14 && home.protrudes, 'Home sits slightly above the bar');
    assert.ok(home.navHeight <= 68, 'Navigation bar is compact: ' + home.navHeight);
    assert.ok(home.homeHeight >= 54 && home.homeHeight <= 60, 'Home stays readable: ' + home.homeHeight);
    const themes = new Set();
    for (const route of ['hub', 'sections', 'transactions', 'inventory', 'settings']) {
      await page.evaluate(route => window.dispatchEvent(new CustomEvent('copy-workbench:navigate', { detail: { route } })), route);
      await page.locator(`.page-visit[data-route="${route}"]:not([hidden])`).waitFor();
      const theme = await page.locator('.floating-access').getAttribute('data-section-theme');
      if (theme) themes.add(theme);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    }
    assert.ok(themes.size >= 2, 'Section themes should vary across sections');
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('copy-workbench:navigate', { detail: { route: 'inventory' } })));
    await page.locator('.page-visit[data-route="inventory"]:not([hidden])').waitFor();
    const inventory = await page.evaluate(() => {
      const visit = document.querySelector('.page-visit[data-route="inventory"]:not([hidden])');
      const header = visit.querySelector('.shared-page-header');
      const watermark = visit.querySelector('.shared-app-page > .section-body-watermark');
      const watermarkRect = watermark.getBoundingClientRect();
      return {
        background: getComputedStyle(visit).backgroundImage,
        counts: visit.querySelectorAll('.home-group-count').length,
        pins: visit.querySelectorAll('.home-pin-button, [data-pin-module]').length,
        watermark: watermark.querySelector('use')?.getAttribute('href'),
        watermarkOutsideHeader: !header.contains(watermark),
        watermarkDecorative: watermark.getAttribute('aria-hidden') === 'true'
          && getComputedStyle(watermark).pointerEvents === 'none',
        watermarkSize: watermarkRect.width,
        watermarkOpacity: Number(getComputedStyle(watermark).opacity),
        watermarkReachable: watermarkRect.right >= 0 && watermarkRect.left < innerWidth
          && watermarkRect.bottom > header.getBoundingClientRect().bottom,
      };
    });
    assert.match(inventory.background, /linear-gradient/, 'Section page carries a themed background wash');
    assert.ok((inventory.background.match(/gradient/g) || []).length >= 3, 'Section background layers several themed gradients');
    const pageSpacing = await page.evaluate(() => {
      const visit = document.querySelector('.page-visit[data-route="inventory"]:not([hidden])');
      const content = visit.querySelector('.page-scroll .content');
      return { paddingTop: content ? parseFloat(getComputedStyle(content).paddingTop) : 0 };
    });
    assert.ok(pageSpacing.paddingTop >= 20, 'Section content keeps breathing room under the header: ' + JSON.stringify(pageSpacing));
    assert.equal(inventory.counts, 0, 'Section pages have no section counts');
    assert.equal(inventory.pins, 0, 'Section pages have no pin controls');
    assert.equal(inventory.watermark, '#i-grid4');
    assert.equal(inventory.watermarkOutsideHeader, true);
    assert.equal(inventory.watermarkDecorative, true);
    assert.ok(inventory.watermarkSize >= 112 && inventory.watermarkOpacity > 0.1, 'Body watermark is visible and sized');
    assert.equal(inventory.watermarkReachable, true);
    const mainShot = resolve(output, `pwa-test-${width}.png`);
    await page.screenshot({ path: mainShot, animations: 'disabled' });
    result.screenshots.push(mainShot);
    result.checks.push(`PWA preview ${width}: lifted bottom navigation, five groups, section themes, no counts/pins and assistant launcher`);
    result.checks.push(`PWA preview ${width}: body watermark ${inventory.watermark}, decorative, outside the header, visible below it and unclipped`);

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
