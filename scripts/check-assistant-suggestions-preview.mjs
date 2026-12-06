import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { chromium } from 'playwright';

const output = resolve(process.env.KHANEHYAR_SUGGESTIONS_PREVIEW_OUTPUT || '.local-test/assistant-suggestions/preview');
const build = JSON.parse(await readFile(resolve(output, 'build.json'), 'utf8'));
const artifact = resolve('prototypes/ky-003-assistant-suggestions', build.buildId.replace('-dev-', '-') + '.html');
assert.equal(createHash('sha256').update(await readFile(artifact)).digest('hex'), build.sha256);
const result = { feature: 'KY-003', buildId: build.buildId, sha256: build.sha256, artifact, checks: [], screenshots: [], errors: [], externalRequests: [] };
const browser = await chromium.launch({ channel: 'msedge', headless: true });
try {
  for (const width of [390, 1440]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, offline: true, reducedMotion: 'reduce' });
    const page = await context.newPage(); page.setDefaultTimeout(20000);
    page.on('request', request => { if (/^https?:/.test(request.url())) result.externalRequests.push(request.url()); });
    page.on('pageerror', error => result.errors.push(error.message));
    await page.goto(pathToFileURL(artifact).href);
    await page.waitForFunction(() => window.__COPY_PREVIEW_OBSERVED__ === true);
    assert.equal(await page.evaluate(() => window.__COPY_PREVIEW__.buildId), build.buildId);
    assert.equal(await page.locator('meta[name="khaneyar-test-source"]').getAttribute('content'), build.sourceHash);
    const home = page.locator('.page-visit:not([hidden]) .assistant-suggestions-home');
    await home.locator('button:enabled').first().click();
    const sheet = page.locator('.household-assistant-sheet'), field = sheet.locator('textarea');
    await sheet.waitFor(); assert.ok((await field.inputValue()).length > 0);
    await field.fill('متن قابل ویرایشِ تست'); assert.equal(await field.inputValue(), 'متن قابل ویرایشِ تست');
    await sheet.getByRole('button', { name: 'بستن دستیار', exact: true }).click();
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('copy-workbench:navigate', { detail: { route: 'transactions' } })));
    await page.locator('.page-visit[data-route="transactions"]:not([hidden])').waitFor();
    await page.locator('.floating-assistant').click(); await sheet.waitFor();
    assert.equal(await field.inputValue(), '');
    const starter = sheet.locator('.assistant-suggestion').first();
    assert.equal(await starter.innerText(), 'مرور هزینه‌های ثبت‌شدهٔ من');
    await starter.click(); assert.match(await field.inputValue(), /هیچ تراکنشی ثبت یا تغییر نده/);
    assert.equal(await sheet.locator('.assistant-results').count(), 0);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    const path = resolve(output, `delivered-${width}.png`); await page.screenshot({ path, animations: 'disabled' }); result.screenshots.push(path);
    result.checks.push(`exact offline artifact ${width}: home draft, edit, route starter, no automatic report`);
    await context.close();
  }
  assert.deepEqual(result.errors, []); assert.deepEqual(result.externalRequests, []);
  console.log(JSON.stringify({ buildId: result.buildId, checks: result.checks, externalRequests: result.externalRequests.length }));
} finally {
  await browser.close(); await writeFile(resolve(output, 'delivery-check.json'), JSON.stringify(result, null, 2));
}
