import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { chromium } from 'playwright';
import { expect } from 'playwright/test';

const output = resolve('.local-test/notification-release');
const metadata = JSON.parse(await readFile(resolve(output, 'test-build.json'), 'utf8'));
const bytes = await readFile(resolve(output, metadata.file));
assert.equal(metadata.version, '0.20.0');
assert.equal(metadata.api_source_contract, '0.15.0');
assert.equal(metadata.database_revision, '0043_notification_openings');
assert.equal(createHash('sha256').update(bytes).digest('hex'), metadata.sha256);
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const result = { build_id: metadata.build_id, source_commit: metadata.source_commit,
  checks: [], screenshots: [], errors: [], external_requests: [] };
try {
  const modes = [360, 1440].flatMap(width => ['light', 'dark'].map(theme => ({ width, theme, reducedMotion: 'no-preference' })));
  modes.push({ width: 360, theme: 'light', reducedMotion: 'reduce' });
  for (const { width, theme, reducedMotion } of modes) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, timezoneId: 'Asia/Tehran',
      serviceWorkers: 'block', reducedMotion });
    await context.route('**/*', route => {
      if (/^https?:/i.test(route.request().url())) { result.external_requests.push(route.request().url()); return route.abort(); }
      return route.continue();
    });
    const page = await context.newPage();
    page.on('pageerror', error => result.errors.push(error.message));
    page.setDefaultTimeout(30000);
    await page.goto(pathToFileURL(resolve(output, metadata.file)).href);
    await page.waitForFunction(() => window.__COPY_PREVIEW_OBSERVED__ === true);
    await page.locator('.notifications-page .notif-item').first().waitFor();
    await page.evaluate(themeName => document.documentElement.dataset.theme = themeName, theme);
    assert.equal(await page.locator('meta[name="khaneyar-test-source"]').getAttribute('content'), metadata.source_tree_sha256);
    assert.equal(await page.locator('meta[name="khaneyar-release-version"]').getAttribute('content'), '0.20.0');
    assert.equal(await page.locator('.sms-inbox-link, .notif-group-title').count(), 0);
    const card = page.locator('.notif-item').filter({ has: page.locator('.notif-domain', { hasText: 'عضویت' }) }).first();
    const id = await card.getAttribute('data-notification-id');
    await card.locator('.notif-main').click();
    await page.locator('.floating-navigation').getByRole('button', { name: /اعلان‌ها/ }).click();
    await expect(page.locator(`[data-notification-id="${id}"]`)).toHaveAttribute('data-opened', 'true');
    assert.ok(await page.locator('.is-unopened').count() > 0);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.evaluate(themeName => document.documentElement.dataset.theme = themeName, theme);
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await page.waitForFunction(themeName => {
      const color = getComputedStyle(document.body).backgroundColor.match(/[\d.]+/g).slice(0, 3).map(Number);
      return themeName === 'dark' ? Math.max(...color) < 100 : Math.min(...color) > 180;
    }, theme);
    const image = resolve(output, `notifications-${width}-${theme}-${reducedMotion}.png`);
    await page.screenshot({ path: image, animations: 'disabled' });
    result.screenshots.push(image);
    await page.getByRole('button', { name: 'افزودن سریع', exact: true }).click();
    await expect(page.locator('#quick-add-menu')).toBeVisible();
    await expect(page.locator('#quick-add-menu button').first()).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.locator('#quick-add-menu')).toBeHidden();
    result.checks.push(`release HTML ${width}px ${theme} ${reducedMotion}: source, cards, opened state, quick-add focus`);
    await context.close();
  }
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.external_requests, []);
  result.passed = true;
} catch (error) {
  result.errors.push(error.stack || String(error));
  result.passed = false;
  process.exitCode = 1;
} finally {
  await browser.close();
  await writeFile(resolve(output, 'test-browser-result.json'), JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify(result, null, 2));
}
