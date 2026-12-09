import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const output = resolve('.local-test/instant-release');
const build = JSON.parse(await readFile(resolve(output, 'portable-preview/build.json'), 'utf8'));
const target = process.env.KY037_PREVIEW_URL || pathToFileURL(build.path).href;
const publicTest = target.startsWith('https:');
const result = { buildId: build.buildId, sourceHash: build.sourceHash, target, checks: [], errors: [], externalRequests: [], blockedWrapperRequests: [], physicalPhoneTest: false, productionWrites: 0 };
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const sheet = page => page.locator('.modal-sheet:visible');
const active = page => page.locator('.page-visit:not([hidden])');
let lastPage;
try {
  for (const viewport of [{ width: 1440, height: 1000 }, { width: 375, height: 844 }]) {
    const context = await browser.newContext({ viewport, timezoneId: 'Asia/Tehran' });
    let applicationLoaded = false;
    await context.route('**/*', async route => {
      const request = route.request(), url = new URL(request.url());
      if (['http:', 'https:'].includes(url.protocol) && (!publicTest || request.url() !== target || request.resourceType() !== 'document')) {
        const wrapperOrigins = ['https://rawcdn.githack.com', 'https://static.cloudflareinsights.com', 'https://cdn.carbonads.com', 'https://media.ethicalads.io'];
        const list = !applicationLoaded && publicTest && wrapperOrigins.includes(url.origin) ? result.blockedWrapperRequests : result.externalRequests;
        list.push(url.origin + url.pathname); await route.abort();
      } else await route.continue();
    });
    const page = await context.newPage(); lastPage = page; page.setDefaultTimeout(20000);
    page.on('pageerror', error => result.errors.push(error.message));
    let response = await page.goto(target, { waitUntil: 'domcontentloaded', timeout: 120000 });
    if ((await page.title()).includes('External Content Notice')) {
      const navigation = page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.getByRole('button', { name: 'Open the page', exact: true }).click();
      response = await navigation;
      await page.waitForFunction(() => document.querySelector('meta[name="khaneyar-test-build"]') !== null, { timeout: 30000 });
    }
    if (publicTest) {
      assert.equal(response.status(), 200);
      const source = (await response.body()).toString('utf8').replace(/\r\n/g, '\n');
      const local = (await readFile(build.path, 'utf8')).replace(/\r\n/g, '\n');
      assert.equal(createHash('sha256').update(source).digest('hex'), createHash('sha256').update(local).digest('hex'));
    }
    await page.waitForFunction(() => window.__COPY_PREVIEW_OBSERVED__ === true);
    applicationLoaded = true;
    assert.equal(await page.locator('meta[name="khaneyar-test-build"]').getAttribute('content'), build.buildId);
    await page.getByRole('button', { name: 'بخش‌ها', exact: true }).click();
    await page.locator('[data-open-module="transactions"]').click();
    await active(page).getByRole('button', { name: 'افزودن تراکنش', exact: true }).click();
    await sheet(page).getByRole('button', { name: 'ثبت از طریق پیامک بانکی', exact: true }).click();
    assert.equal(await sheet(page).getByRole('tablist', { name: 'نوع تراکنش', exact: true }).count(), 0);
    const note = 'آزمایش انتشار KY037 ' + viewport.width;
    await sheet(page).getByLabel('متن پیامک بانکی', { exact: true }).fill('واریز مبلغ 1005 ریال; 1405/09/03-14:37:52; ' + note);
    await sheet(page).getByRole('button', { name: 'پردازش و تکمیل فیلدها', exact: true }).click();
    assert.match(await sheet(page).getByLabel('مبلغ درآمد', { exact: true }).inputValue(), /۱۰۰[.٫]۵/);
    const account = sheet(page).getByLabel('حساب تراکنش', { exact: true });
    const option = await account.locator('option:not([value=""]):not([disabled])').first().getAttribute('value');
    await account.selectOption(option);
    await sheet(page).getByRole('button', { name: 'دسته‌بندی تراکنش', exact: true }).click();
    await page.locator('.expense-category-sheet:visible').getByRole('button', { name: 'حقوق', exact: true }).click();
    await sheet(page).locator('details').evaluate(element => { element.open = true; });
    await sheet(page).getByLabel('توضیح تراکنش', { exact: true }).fill(note);
    await sheet(page).evaluate(element => Promise.all(element.getAnimations().map(animation => animation.finished.catch(() => undefined))));
    const footer = await sheet(page).locator('.modal-layout-footer').boundingBox();
    assert.ok(footer.y >= 0 && footer.y + footer.height <= viewport.height + 1);
    await sheet(page).getByRole('button', { name: 'ثبت درآمد', exact: true }).click();
    await sheet(page).waitFor({ state: 'hidden' });
    const row = active(page).locator('.tx-item').filter({ hasText: note }); await row.waitFor();
    assert.match(await row.innerText(), /۱۰۱/);
    await page.waitForFunction(note => ![...document.querySelectorAll('.tx-item')].find(row => row.textContent.includes(note))?.querySelector('[role="status"]'), note);
    const rows = await page.evaluate(async note => (await (await fetch('/api/v1/transactions')).json()).filter(row => row.note === note), note);
    assert.equal(rows.length, 1); assert.equal(rows[0].amount, '100.5');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
    await page.screenshot({ path: resolve(output, `${publicTest ? 'public' : 'portable'}-${viewport.width}.png`), animations: 'disabled' });
    result.checks.push(`${viewport.width}: exact build, shared SMS income, exact 100.5 ledger/101 display, visible footer, fixture-only requests`);
    await context.close();
  }
  assert.deepEqual(result.errors, []); assert.deepEqual(result.externalRequests, []); result.passed = true;
} catch (error) {
  result.passed = false; result.errors.push(error.stack);
  if (lastPage && !lastPage.isClosed()) await writeFile(resolve(output, 'preview-failure.txt'), await lastPage.locator('body').innerText());
} finally {
  await browser.close();
  await writeFile(resolve(output, `${publicTest ? 'public' : 'portable'}-preview-browser.json`), JSON.stringify(result, null, 2));
}
console.log(JSON.stringify(result, null, 2));
if (!result.passed) process.exitCode = 1;
