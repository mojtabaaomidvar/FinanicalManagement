import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const output = resolve('.local-test/visual-release');
await mkdir(output, { recursive: true });
const metadata = JSON.parse(await readFile(resolve(output, 'test-build.json'), 'utf8'));
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const result = { version: metadata.version, source_commit: metadata.source_commit, checks: [], errors: [], externalRequests: [],
  real_mobile_test: 'not performed; owner test file supplied separately' };
try {
  for (const width of [360, 1440]) for (const theme of ['light', 'dark']) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, isMobile: width === 360, hasTouch: width === 360, timezoneId: 'Asia/Tehran' });
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      if (['http:', 'https:'].includes(url.protocol)) { result.externalRequests.push(url.origin + url.pathname); return route.abort(); }
      return route.continue();
    });
    const page = await context.newPage();
    page.on('pageerror', error => result.errors.push(error.message));
    await page.goto(pathToFileURL(resolve(output, metadata.file)).href);
    await page.waitForFunction(() => window.__COPY_PREVIEW_OBSERVED__ === true, { timeout: 30000 });
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    assert.equal(await page.locator('meta[name="khaneyar-test-source"]').getAttribute('content'), metadata.source_commit);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
    await page.getByRole('button', { name: 'افزودن سریع', exact: true }).click();
    await page.locator('#quick-add-menu').getByRole('button', { name: 'تراکنش مالی', exact: true }).click();
    await page.locator('#quick-add-menu').getByRole('button', { name: 'هزینه', exact: true }).click();
    await page.locator('.tx-simple').waitFor();
    await page.getByRole('button', { name: 'دسته‌بندی تراکنش', exact: true }).click();
    const picker = page.locator('.expense-category-sheet');
    await picker.getByRole('searchbox').fill('دندان');
    await picker.getByRole('button', { name: 'دندان‌پزشکی', exact: true }).click();
    await picker.waitFor({ state: 'hidden' });
    assert.match(await page.getByRole('button', { name: 'دسته‌بندی تراکنش', exact: true }).innerText(), /دندان/);
    const sheet = page.locator('.modal-sheet').last();
    const geometry = await sheet.boundingBox();
    assert.ok(geometry.y >= 15 && geometry.y + geometry.height <= 893);
    await page.screenshot({ path: resolve(output, `test-${width}-${theme}.png`) });
    result.checks.push(`standalone ${width} ${theme}: fixture login, home, expense search and selection, safe geometry, no external requests`);
    await context.close();
  }
  assert.equal(result.errors.length, 0, result.errors.join('\n'));
  assert.equal(result.externalRequests.length, 0);
} finally {
  await browser.close();
  await writeFile(resolve(output, 'portable-check.json'), JSON.stringify(result, null, 2));
}
console.log(JSON.stringify(result, null, 2));
