// Exercise the real Settings page without opening the OS share sheet or writing to the clipboard.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { createWorkbench } from './copy-workbench/server.mjs';

const publicUrl = 'https://khaanehyar.ir/';
const folder = '.local-test/share-app';
await mkdir(folder, { recursive: true });
const browser = await chromium.launch({ channel: 'msedge' });
const studio = await createWorkbench();
try {
  await studio.initialized;
  assert.ok(studio.status().ready, studio.status().message);
  const { origin } = studio;
  const context = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce' });
  const errors = [];
  await context.route('**/*', route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin === origin && !url.pathname.includes('/auth/invite') &&
        !(url.pathname.startsWith('/api/') && req.method() !== 'GET' && url.pathname.includes('/family'))) return route.continue();
    errors.push(url.pathname);
    return route.abort();
  });
  const catalog = await (await context.request.get(origin + '/__copy/catalog', { timeout: 120000 })).json();
  const registration = catalog.entries.filter(e => e.file.endsWith('/AuthFeature.tsx')).map(e => e.text);
  assert.ok(registration.some(t => t.includes('کد معرف (اختیاری)')));
  assert.ok(registration.some(t => t.includes('با نگه‌داشتن کد')));
  const texts = catalog.entries.filter(e => e.file.endsWith('/ShareAppRow.tsx')).map(e => e.text);
  for (const label of ['معرفی خانه‌یار به دوستان', 'خانه‌یار', 'با خانه‌یار', 'دوستانتان', 'لینک عمومی خانه‌یار',
    'لینک اختصاصی شما', 'لینک کپی شد.', 'کپی خودکار', 'اشتراک‌گذاری در دسترس', 'اشتراک‌گذاری', 'کپی لینک']) {
    assert.ok(texts.some(text => text.startsWith(label)), label);
  }
  assert.ok(!texts.some(text => text.includes(publicUrl)));
  console.log('PASS editable content:', texts.length);
  const editor = await context.newPage();
  await editor.goto(origin);
  const token = await editor.evaluate(() => window.__COPY_WORKBENCH__.csrfToken);
  for (const [scenarioId, width, height, mode] of [
    ['full-owner', 375, 812, 'success'], ['full-member', 320, 620, 'cancel'],
    ['minor-member', 844, 390, 'blocked'], ['full-member', 1280, 800, 'manual'],
  ]) {
    const response = await context.request.post(origin + '/__copy/preview', {
      headers: { Origin: origin, 'X-Copy-Workbench-Token': token }, data: { scenarioId, route: 'settings' },
    });
    assert.equal(response.status(), 200);
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.on('pageerror', e => errors.push(e.message));
    await page.setViewportSize({ width, height });
    await page.goto(origin + (await response.json()).url);
    const row = page.getByRole('button', { name: 'معرفی خانه‌یار به دوستان' });
    try {
      await page.waitForFunction(() => window.__COPY_PREVIEW_OBSERVED__ === true);
      await row.waitFor();
    } catch (error) {
      console.error(errors, (await page.locator('body').innerText()).slice(0, 550));
      throw error;
    }
    await page.evaluate(mode => {
      if (mode === 'cancel') document.documentElement.dataset.theme = 'dark';
      window.calls = [];
      Object.defineProperty(navigator, 'share', { value: mode === 'manual' ? undefined : async data => {
        window.calls.push(data);
        if (mode === 'cancel') throw new DOMException('Cancelled', 'AbortError');
        if (mode === 'blocked') throw new DOMException('Denied', 'NotAllowedError');
      }});
      Object.defineProperty(navigator, 'clipboard', { value: mode === 'manual' ? undefined : {
        writeText: async value => { window.calls.push(value); },
      }});
    }, mode);
    const calls = () => page.evaluate(() => window.calls);
    await row.click();
    const dialog = page.getByRole('dialog', { name: 'معرفی خانه‌یار به دوستان' });
    const minor = scenarioId === 'minor-member';
    const url = minor ? publicUrl : publicUrl + '?ref=KY-ABCDEF123456';
    if (minor) await dialog.getByText(/کد معرفی برای بزرگسالان/).waitFor();
    else {
      await dialog.getByText('ساخت لینک اختصاصی').click();
      await dialog.locator('#my-referral').waitFor();
      assert.equal(await dialog.locator('#my-referral').inputValue(), 'KY-ABCDEF123456');
      assert.equal(await dialog.locator('#friend-referral').count(), scenarioId === 'full-owner' ? 1 : 0);
    }
    const field = dialog.locator('#share-app-url');
    assert.equal(await field.inputValue(), url);
    assert.deepEqual(await calls(), []);
    assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().bottom <= innerHeight + 1));
    await page.screenshot({ path: `${folder}/dialog-${width}.png` });
    const share = dialog.getByRole('button', { name: 'اشتراک‌گذاری', exact: true });
    if (mode === 'manual') assert.equal(await share.count(), 0);
    else {
      await share.click();
      assert.deepEqual(await calls(), [{ title: 'خانه‌یار', text: 'با خانه‌یار می‌تونی خرید، کارهای خونه و خرج‌ودخل رو با خانواده‌ات مدیریت کنی.', url }]);
      if (mode === 'blocked') await dialog.getByText(/اشتراک‌گذاری در دسترس نیست/).waitFor();
      else assert.equal(await dialog.getByRole('status').first().innerText(), '');
    }
    await dialog.getByRole('button', { name: 'کپی لینک' }).click();
    if (mode === 'manual') {
      await dialog.getByText(/کپی خودکار انجام نشد/).waitFor();
      assert.deepEqual(await calls(), []);
      await field.focus();
      assert.ok(await field.evaluate(el => el.selectionStart === 0 && el.selectionEnd === el.value.length));
    } else {
      await dialog.getByText('لینک کپی شد.').waitFor();
      assert.equal((await calls()).at(-1), url);
    }
    if (mode === 'success') {
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' });
      await row.click();
      assert.equal(await field.inputValue(), url);
      await dialog.getByText('غیرفعال کردن کد من').click();
      await dialog.getByText('تأیید حذف ارتباط').click();
      await dialog.getByText('ساخت لینک اختصاصی').waitFor();
      assert.equal(await field.count(), 0);
    }
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    await page.waitForFunction(() => document.activeElement?.textContent.includes('معرفی خانه‌یار به دوستان'));
    if (mode === 'success') await page.screenshot({ path: `${folder}/settings.png` });
    await page.getByRole('button', { name: /اعضای خانواده/ }).click();
    await page.getByRole('heading', { name: 'خانواده', exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'ساخت لینک دعوت' }).count(), scenarioId === 'full-owner' ? 1 : 0);
    await page.close();
    assert.deepEqual(errors, []);
    console.log('PASS', scenarioId, width, mode);
  }
} finally {
  await browser.close();
  await studio.close();
}
