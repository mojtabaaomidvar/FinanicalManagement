import assert from 'node:assert/strict';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';

// Real built PWA and real isolated API. No fixtures, route fulfillment or model
// output mocks. The browser is forbidden from contacting any external origin.
const directory = resolve('.local-test/assistant-live-20261207');
const state = JSON.parse(await readFile(resolve(directory, 'state.json'), 'utf8'));
const base = process.env.KHANEHYAR_ASSISTANT_LIVE_URL || `http://127.0.0.1:${state.web_port}`;
const meta = await (await fetch(base + '/__candidate/meta')).json();
assert.equal(meta.id, state.id);
assert.equal(meta.production, false);
const output = resolve(directory, 'ui-' + Date.now());
await mkdir(output, { recursive: true });
const result = { candidate: meta.id, checks: [], errors: [], serverErrors: [], expectedUnavailableServices: [], externalBrowserRequests: [], screenshots: [],
  modelAnalysisRequests: 0, executionRequests: 0, physicalPhoneTest: false };
const browser = await chromium.launch({ channel: 'msedge', headless: true });
try {
  for (const viewport of [{ width: 375, height: 844 }, { width: 1440, height: 1000 }, { width: 844, height: 390 }]) {
    const context = await browser.newContext({ viewport, timezoneId: 'Asia/Tehran' });
    await context.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (['http:', 'https:'].includes(url.protocol) && url.origin !== base) {
        result.externalBrowserRequests.push(url.origin);
        await route.abort();
      } else await route.continue();
    });
    const page = await context.newPage();
    const responseChecks = [];
    page.setDefaultTimeout(30000);
    page.on('pageerror', error => result.errors.push(error.message));
    page.on('response', response => {
      if (response.url().includes('/api/v1/') && response.status() >= 500) {
        const path = new URL(response.url()).pathname;
        if (path === '/api/v1/market/prices' && response.status() === 503) {
          responseChecks.push(response.json().then(body => {
            if (body.error === 'SERVER_NOT_CONFIGURED') {
              result.expectedUnavailableServices.push({ path, status: 503, code: body.error });
            } else result.serverErrors.push({ path, status: response.status() });
          }).catch(() => result.serverErrors.push({ path, status: response.status() })));
        } else result.serverErrors.push({ path, status: response.status() });
      }
    });
    page.on('request', request => {
      if (request.url().endsWith('/assistant/report')) result.modelAnalysisRequests += 1;
      if (request.url().endsWith('/assistant/execute')) result.executionRequests += 1;
    });
    await page.goto(base, { waitUntil: 'domcontentloaded' });
    if (!(await page.getByPlaceholder('شماره موبایل', { exact: true }).count())) {
      await page.getByRole('button', { name: 'ورود', exact: true }).click();
    }
    await page.getByPlaceholder('شماره موبایل', { exact: true }).first().fill('09000000001');
    await page.getByPlaceholder('رمز عبور', { exact: true }).fill('Test12345!');
    const login = page.waitForResponse(response => response.url().endsWith('/auth/login'));
    await page.locator('form').filter({ has: page.getByPlaceholder('رمز عبور', { exact: true }) })
      .locator('button[type=submit]').click();
    const loginResponse = await login;
    assert.equal(loginResponse.status(), 200);
    const loginBody = await loginResponse.json();
    const capabilities = await (await fetch(base + '/api/v1/assistant/capabilities', {
      headers: { Authorization: 'Bearer ' + loginBody.session_token },
    })).json();
    const ready = capabilities.status === 'ready';
    await page.locator('.floating-assistant').waitFor();
    assert.equal(await page.locator('.home-assistant').count(), 0);
    await page.locator('.floating-assistant').click();
    const sheet = page.locator('.household-assistant-sheet');
    await sheet.waitFor();
    await sheet.locator('.assistant-suggestion').first().waitFor();
    const unavailable = sheet.locator('.assistant-unavailable');
    if (!ready) {
      await unavailable.waitFor();
      assert.match(await unavailable.innerText(), /درگاه.*نسخهٔ جدید/);
      await unavailable.evaluate(element => element.scrollIntoView({ block: 'center' }));
    }
    const shot = resolve(output, `assistant-${viewport.width}x${viewport.height}.png`);
    await page.screenshot({ path: shot, animations: 'disabled' });
    result.screenshots.push(shot);
    await sheet.locator('.assistant-suggestion').first().click();
    assert.ok((await sheet.locator('textarea').inputValue()).length > 0);
    assert.equal(await sheet.getByRole('button', { name: 'ارسال', exact: true }).isEnabled(), ready);
    const box = await sheet.boundingBox();
    assert.ok(box.x >= -1 && box.x + box.width <= viewport.width + 1);
    assert.ok(box.y >= -1 && box.y + box.height <= viewport.height + 1);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
    await sheet.getByRole('button', { name: 'بستن دستیار', exact: true }).click();
    await sheet.waitFor({ state: 'hidden' });
    result.checks.push(`real login/API, private suggestions, explicit gateway blocker, draft-only choice and viewport fit ${viewport.width}x${viewport.height}`);
    await Promise.all(responseChecks);
    await context.close();
  }
  assert.equal(result.modelAnalysisRequests, 0);
  assert.equal(result.executionRequests, 0);
  assert.deepEqual(result.externalBrowserRequests, []);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.serverErrors, []);
} catch (error) {
  result.errors.push(error.stack);
} finally {
  await browser.close();
  await writeFile(resolve(output, 'results.json'), JSON.stringify(result, null, 2) + '\n');
}
console.log(JSON.stringify({ output, ...result }, null, 2));
if (result.errors.length) process.exitCode = 1;
