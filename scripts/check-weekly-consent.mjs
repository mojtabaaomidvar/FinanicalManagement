import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createWorkbench } from './copy-workbench/server.mjs';

const browser = await chromium.launch({ channel: 'msedge', headless: true });
const workbench = await createWorkbench();
const origin = workbench.origin;
try {
  await workbench.initialized;
  assert.ok(workbench.status().ready, workbench.status().message);
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const page = await context.newPage();
  const external = [];
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === origin) return route.continue();
    external.push(url.origin);
    return route.abort();
  });
  const catalog = await (await context.request.get(origin + '/__copy/catalog')).json();
  const labels = catalog.entries.filter(e => e.file.endsWith('/WeeklyConsent.tsx'));
  assert.ok(labels.some(e => e.text.includes('وضعیت مشارکت تأیید نشد')));
  assert.ok(labels.some(e => e.text.includes('لغو مشارکت')));
  await page.goto(origin);
  const token = await page.evaluate(() => window.__COPY_WORKBENCH__.csrfToken);
  for (const [scenarioId, width] of [['full-owner', 375], ['minor-member', 320], ['missing-birth', 844], ['full-owner', 1440]]) {
    const response = await context.request.post(origin + '/__copy/preview', {
      headers: { Origin: origin, 'X-Copy-Workbench-Token': token }, data: { scenarioId, route: 'settings/profile' },
    });
    assert.equal(response.status(), 200);
    const preview = await context.newPage();
    await preview.setViewportSize({ width, height: width === 844 ? 390 : 844 });
    await preview.goto(origin + (await response.json()).url);
    await preview.waitForFunction(() => window.__COPY_PREVIEW_OBSERVED__ === true);
    const enable = preview.getByRole('button', { name: 'با مشارکت اختیاری موافقم' });
    if (scenarioId === 'full-owner') {
      await enable.click();
      await preview.getByText(/رضایت شما ثبت شد/).waitFor({ timeout: 5000 });
      await preview.getByRole('button', { name: 'لغو مشارکت' }).click();
      await enable.waitFor();
      await context.setOffline(true);
      await enable.click();
      const retry = preview.getByRole('button', { name: 'بررسی دوبارهٔ وضعیت' });
      await retry.waitFor();
      await context.setOffline(false);
      await retry.click();
      await enable.waitFor();
    } else {
      await preview.getByText(/مشارکت فقط برای حساب‌های بزرگسال/).waitFor();
      assert.equal(await enable.count(), 0);
    }
    assert.ok(await preview.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await preview.close();
  }
  assert.deepEqual(external, []);
  console.log(`PASS consent, withdrawal, offline retry, age gates; ${labels.length} editable texts`);
} finally {
  await browser.close();
  await workbench.close();
}
