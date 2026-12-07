import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';

const directory = resolve('.local-test/family-savings-candidate');
const state = JSON.parse(await readFile(resolve(directory, 'state.json'), 'utf8'));
const base = `http://127.0.0.1:${state.web_port}`;
const meta = await (await fetch(base + '/__candidate/meta')).json();
assert.equal(meta.id, state.id); assert.equal(meta.production, false);
const output = resolve('.local-test/savings-release'); await mkdir(output, { recursive: true });
const result = { candidate: meta.id, sourceCommit: meta.source_commit, applicationFingerprint: meta.application_fingerprint,
  checks: [], errors: [], externalRequests: [], screenshots: [], physicalPhoneTest: false, inferenceCalls: 0 };
const browser = await chromium.launch({ channel: 'msedge', headless: true });
try {
  for (const viewport of [{ width: 375, height: 844 }, { width: 1440, height: 1000 }, { width: 844, height: 390 }]) {
    const context = await browser.newContext({ viewport, timezoneId: 'Asia/Tehran' });
    await context.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (['http:', 'https:'].includes(url.protocol) && url.origin !== base) { result.externalRequests.push(url.origin); await route.abort(); }
      else await route.continue();
    });
    const page = await context.newPage(); page.setDefaultTimeout(20000);
    page.on('pageerror', error => result.errors.push(error.message));
    await page.goto(base, { waitUntil: 'domcontentloaded' });
    if (!(await page.getByPlaceholder('شماره موبایل', { exact: true }).count())) await page.getByRole('button', { name: 'ورود', exact: true }).click();
    await page.getByPlaceholder('شماره موبایل', { exact: true }).first().fill('09000000001');
    await page.getByPlaceholder('رمز عبور', { exact: true }).fill('Test12345!');
    const login = page.waitForResponse(response => response.url().endsWith('/auth/login'));
    await page.locator('form').filter({ has: page.getByPlaceholder('رمز عبور', { exact: true }) }).locator('button[type=submit]').click();
    const auth = await login; assert.equal(auth.status(), 200);
    await page.locator('.hub-page:visible').waitFor();
    await page.getByRole('button', { name: 'بخش‌ها', exact: true }).click();
    await page.locator('[data-open-module="goals"]').click();
    const savings = page.locator('.page-visit:not([hidden]) .family-savings');
    await savings.locator('.savings-goal').filter({ hasText: 'خرید بزرگ آزمایشی' }).click();
    const dialog = page.locator('.modal-sheet:visible');
    await dialog.getByText('۱۵۰.۲۵ تومان', { exact: true }).first().waitFor();
    await dialog.getByText('۵۰.۲۵ تومان', { exact: true }).waitFor();
    const path = resolve(output, `candidate-${viewport.width}x${viewport.height}.png`);
    await page.screenshot({ path, animations: 'disabled' }); result.screenshots.push(path);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
    const bounds = await dialog.boundingBox(); assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= viewport.width + 1);
    result.checks.push('real login/API savings and surplus, viewport ' + viewport.width + 'x' + viewport.height);
    await context.close();
  }
  assert.deepEqual(result.externalRequests, []); assert.deepEqual(result.errors, []);
  result.passed = true;
} catch (error) { result.errors.push(error.stack); result.passed = false; }
finally { await browser.close(); await writeFile(resolve(output, 'candidate-browser.json'), JSON.stringify(result, null, 2)); }
console.log(JSON.stringify(result, null, 2));
if (!result.passed) process.exitCode = 1;
