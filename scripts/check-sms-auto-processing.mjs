import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const output = resolve('.local-test/sms-auto-check');
await mkdir(output, { recursive: true });
const build = JSON.parse(await readFile('.local-test/instant-release/portable-preview/build.json', 'utf8'));
const result = { buildId: build.buildId, sourceHash: build.sourceHash, checks: [], errors: [], externalRequests: [], productionWrites: 0, physicalPhone: false };
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const sheet = page => page.locator('.modal-sheet:visible');
const active = page => page.locator('.page-visit:not([hidden])');
const smsText = page => sheet(page).getByLabel('متن پیامک بانکی', { exact: true });
const amount = page => sheet(page).locator('.tx-amount');
const submit = page => sheet(page).locator('button[type="submit"]');
const transactionCards = page => page.locator('.tx-item');
const review = page => sheet(page).getByRole('group', { name: 'تعیین نوع پیامک', exact: true });
const sample = `*بانک تجارت*
حساب: 0012345678901
برداشت: 8,771,000 ریال
از طريق: شتاب
مانده: ......ریال
1405/09/18
19:39`;
const numeric = raw => raw.replace(/[۰-۹]/g, value => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(value))).replace(/[,٬]/g, '').replace(/٫/g, '.');
let currentPage;

async function openEntry(page, method = 'sms') {
  await active(page).getByRole('button', { name: 'افزودن تراکنش', exact: true }).click();
  await sheet(page).getByRole('button', { name: method === 'sms' ? 'ثبت از طریق پیامک بانکی' : 'ثبت دستی', exact: true }).click();
}

// Send the same single input event a paste produces, with synthetic SMS data only.
async function paste(page, raw) {
  await smsText(page).evaluate((element, value) => {
    element.focus();
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    setter.call(element, value);
    element.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertFromPaste', data: value }));
  }, raw);
}

async function flush(page) {
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve())));
}

try {
  for (const [viewport, theme] of [[{ width: 1440, height: 1000 }, 'light'], [{ width: 375, height: 844 }, 'dark'], [{ width: 844, height: 390 }, 'light']]) {
    const context = await browser.newContext({ viewport, timezoneId: 'Asia/Tehran', reducedMotion: 'reduce' });
    await context.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (['http:', 'https:'].includes(url.protocol)) { result.externalRequests.push(url.origin + url.pathname); await route.abort(); }
      else await route.continue();
    });
    const page = await context.newPage(); currentPage = page;
    page.setDefaultTimeout(15000); page.on('pageerror', error => result.errors.push(error.message));
    await page.clock.install({ time: new Date('2030-01-01T00:00:00Z') });
    await page.goto(pathToFileURL(build.path).href, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__COPY_PREVIEW_OBSERVED__ === true);
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    await page.locator('.floating-navigation button[data-nav-group="money"]').click();
    await page.locator('[data-open-module="transactions"]').click();
    await openEntry(page);
    assert.equal(await sheet(page).getByRole('button', { name: 'پردازش و تکمیل فیلدها', exact: true }).count(), 0);
    await page.clock.pauseAt(await page.evaluate(() => Date.now()) + 60000);

    const before = await transactionCards(page).count();
    await paste(page, sample);
    await page.clock.runFor(999);
    assert.equal(await amount(page).inputValue(), '');
    assert.equal(await submit(page).isDisabled(), true);
    await page.clock.runFor(1);
    await page.clock.resume(); await flush(page);
    assert.equal(numeric(await amount(page).inputValue()), '877100');
    assert.equal(await sheet(page).getByLabel('مبلغ هزینه', { exact: true }).count(), 1);
    assert.equal(await transactionCards(page).count(), before);
    assert.equal(await smsText(page).evaluate(element => document.activeElement === element), true);
    result.checks.push(`${viewport.width}/${theme}: paste stays unresolved at999ms, auto-fills877100toman at1000ms, keeps focus and writes nothing`);

    await page.clock.pauseAt(await page.evaluate(() => Date.now()) + 60000);
    await paste(page, sample.replace('8,771,000', '1005'));
    await page.clock.runFor(600);
    await paste(page, sample.replace('برداشت: 8,771,000', 'واریز: 2005'));
    await page.clock.runFor(999);
    assert.equal(await submit(page).isDisabled(), true);
    assert.equal(numeric(await amount(page).inputValue()), '877100');
    await page.clock.runFor(1); await page.clock.resume(); await flush(page);
    assert.equal(numeric(await amount(page).inputValue()), '200.5');
    assert.equal(await sheet(page).getByLabel('مبلغ درآمد', { exact: true }).count(), 1);
    result.checks.push(`${viewport.width}/${theme}: later input cancels old timer and only latest direction/amount fills after a new1s`);

    await page.clock.pauseAt(await page.evaluate(() => Date.now()) + 60000);
    await paste(page, sample);
    await page.clock.runFor(500);
    await paste(page, ' ');
    await page.clock.runFor(1500); await page.clock.resume(); await flush(page);
    assert.equal(await submit(page).isDisabled(), true);
    assert.equal(await review(page).count(), 0);
    assert.equal(numeric(await amount(page).inputValue()), '200.5');
    result.checks.push(`${viewport.width}/${theme}: clearing text cancels scheduled processing and cannot submit a stale message`);

    await page.clock.pauseAt(await page.evaluate(() => Date.now()) + 60000);
    await paste(page, sample);
    await page.clock.runFor(500); await page.clock.resume();
    await sheet(page).getByRole('button', { name: 'بستن', exact: true }).click();
    await openEntry(page, 'manual');
    await page.clock.runFor(1500); await flush(page);
    assert.equal(await amount(page).inputValue(), '');
    assert.equal(await sheet(page).getByRole('tablist', { name: 'نوع تراکنش', exact: true }).count(), 1);
    await sheet(page).getByRole('button', { name: 'بستن', exact: true }).click();
    result.checks.push(`${viewport.width}/${theme}: close/reopen in manual entry cancels the old paste without filling another form`);

    await openEntry(page);
    await paste(page, sample.replace('برداشت: 8,771,000', 'مبلغ: 3005'));
    await review(page).waitFor();
    assert.equal(await submit(page).isDisabled(), true);
    await review(page).getByRole('button', { name: 'درآمد', exact: true }).click();
    assert.equal(numeric(await amount(page).inputValue()), '300.5');
    await amount(page).fill('401');
    await page.clock.runFor(1600);
    assert.equal(numeric(await amount(page).inputValue()), '401');
    result.checks.push(`${viewport.width}/${theme}: ambiguous SMS still needs a direction; manual corrections persist without repeated processing`);

    await paste(page, 'بانک تجارت\nحساب: 0012345678901\nبرداشت\nمانده: ......ریال\n1405/09/18\n19:39');
    await sheet(page).locator('.tx-sms-entry > p[role="status"]').waitFor();
    assert.equal(await amount(page).inputValue(), '');
    await submit(page).click();
    assert.equal(await transactionCards(page).count(), before);
    await sheet(page).getByRole('button', { name: 'بستن', exact: true }).click();
    result.checks.push(`${viewport.width}/${theme}: missing amount clears stale parsed money and failed validation writes nothing`);

    await openEntry(page);
    const batch = sample.replace('8,771,000', '1005') + '\n' + sample.replace('برداشت: 8,771,000', 'واریز: 2005');
    await paste(page, batch);
    await sheet(page).locator('.tx-sms-batch').waitFor();
    assert.match(await sheet(page).locator('.tx-sms-batch').innerText(), /۱ از ۲/);
    assert.equal(numeric(await amount(page).inputValue()), '100.5');
    const wallet = await page.evaluate(async () => (await (await fetch('/api/v1/accounts')).json()).find(item => item.kind === 'wallet')?.id);
    await sheet(page).getByLabel('حساب تراکنش', { exact: true }).selectOption(wallet);
    await sheet(page).getByRole('button', { name: 'دسته‌بندی تراکنش', exact: true }).click();
    await page.locator('.expense-category-sheet:visible [data-category-id="food"] .expense-category-parent').click();
    await sheet(page).locator('details').evaluate(element => { element.open = true; });
    await sheet(page).getByLabel('توضیح تراکنش', { exact: true }).fill('KY037 SMS auto batch first');
    await submit(page).click();
    await page.waitForFunction(() => document.querySelector('.tx-sms-batch')?.textContent.includes('۲ از ۲'));
    const notice = page.locator('.toast:not(.hidden) > span'); await notice.waitFor();
    assert.equal(await notice.innerText(), 'ثبت شد');
    const firstSaved = transactionCards(page).filter({ hasText: 'KY037 SMS auto batch first' });
    assert.equal(await firstSaved.count(), 1);
    assert.equal(await firstSaved.locator('.tx-type-label.expense').count(), 1);
    assert.match(numeric(await firstSaved.locator('.tx-amount').innerText()), /101/);
    assert.equal(await transactionCards(page).count(), before + 1);
    assert.equal(numeric(await amount(page).inputValue()), '200.5');
    assert.equal(await sheet(page).getByLabel('حساب تراکنش', { exact: true }).inputValue(), '');
    await page.clock.runFor(1500);
    assert.equal(await transactionCards(page).count(), before + 1);
    assert.equal(await transactionCards(page).filter({ hasText: 'KY037 SMS auto batch' }).count(), 1);
    await page.screenshot({ path: resolve(output, `auto-${viewport.width}.png`), animations: 'disabled' });
    result.checks.push(`${viewport.width}/${theme}: starred bank batch splits, only explicit save writes one item, exact ثبت شد toast and next item stays unrecorded`);
    await context.close();
  }
  assert.deepEqual(result.externalRequests, []); assert.deepEqual(result.errors, []); result.passed = true;
} catch (error) {
  result.passed = false; result.errors.push(error.stack);
  if (currentPage && !currentPage.isClosed()) await writeFile(resolve(output, 'failure-auto.txt'), await currentPage.locator('body').innerText());
} finally {
  await browser.close();
  await writeFile(resolve(output, 'browser-auto.json'), JSON.stringify(result, null, 2));
}
console.log(JSON.stringify(result, null, 2));
if (!result.passed) process.exitCode = 1;
