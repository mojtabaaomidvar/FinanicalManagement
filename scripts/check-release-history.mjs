import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import { once } from 'node:events';
import { chromium } from 'playwright';
import { createWorkbench } from './copy-workbench/server.mjs';
import { createPreviewSession, handlePreviewRequest } from './copy-workbench/fixtures.mjs';

const output = resolve('.local-test/history-browser');
const { version: pwaVersion } = JSON.parse(await readFile('package.json', 'utf8'));
const { version: managementVersion } = JSON.parse(await readFile('management-version.json', 'utf8'));
await mkdir(output, { recursive: true });
const results = { checks: [], errors: [], externalRequests: [], screenshots: [], productionWrites: 0, manualWrites: 0 };
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
const server = createServer(async (request, response) => {
  try {
    const path = new URL(request.url, 'http://local.invalid').pathname;
    const isManagement = path.startsWith('/management/');
    const root = resolve(isManagement ? '.local-test/management-web' : 'dist');
    const relative = isManagement ? path.slice('/management'.length) : path;
    const file = resolve(root, '.' + (relative === '/' ? (isManagement ? '/management.html' : '/index.html') : relative));
    assert.ok(file.startsWith(root + '\\') || file.startsWith(root + '/'));
    response.setHeader('Content-Type', mime[extname(file)] ?? 'application/octet-stream');
    response.setHeader('Cache-Control', 'no-cache');
    response.end(await readFile(file));
  } catch { response.writeHead(404).end(); }
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ channel: 'msedge', headless: true });
let workbench;
const record = text => { results.checks.push(text); console.log('PASS ' + text); };
const capture = async (page, name) => {
  const path = resolve(output, name + '.png');
  await page.screenshot({ path, fullPage: true }); results.screenshots.push(path);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
};
try {
  const context = await browser.newContext({ viewport: { width: 360, height: 840 } });
  const fixture = createPreviewSession('full-owner', 'hub');
  await context.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.pathname.startsWith('/api/v1')) {
      const result = handlePreviewRequest(fixture, { path: url.pathname + url.search, method: request.method(), body: request.postDataJSON() });
      return route.fulfill({ status: result.status, contentType: 'application/json',
        headers: { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': '*' }, body: result.status === 204 ? undefined : JSON.stringify(result.body) });
    }
    if (url.origin !== origin && ['http:', 'https:'].includes(url.protocol)) {
      results.externalRequests.push(url.origin + url.pathname); return route.abort();
    }
    return route.continue();
  });
  await context.addInitScript(() => {
    localStorage.setItem('khaneyar.intro.seen', '1');
    localStorage.setItem('khaneyar.a2hs.installed', '1');
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  page.on('pageerror', error => results.errors.push(error.message));
  await page.goto(origin);
  const login = page.locator('.auth-track > form').first();
  await login.getByPlaceholder('شماره موبایل', { exact: true }).fill('09121234567');
  await login.getByPlaceholder('رمز عبور', { exact: true }).fill('FixtureOnly123!');
  await login.getByRole('button', { name: 'ورود', exact: true }).click();
  await page.locator('.floating-navigation').waitFor();
  await page.getByRole('button', { name: 'پروفایل و تنظیمات', exact: true }).click();
  await page.getByRole('button', { name: /درباره/ }).click();
  await page.getByRole('button', { name: 'تاریخچهٔ نسخه‌ها', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'تاریخچهٔ نسخه‌ها', exact: true });
  await dialog.waitFor();
   const currentRelease = dialog.locator(`[data-release-id="pwa-${pwaVersion}"]`);
   assert.equal(await currentRelease.locator('small').innerText(), 'نسخهٔ این برنامه');
   assert.equal(await dialog.locator('details, summary, h4').count(), 0);
   const source = JSON.parse(await readFile('release-history.json', 'utf8'));
   const checkDomainFilter = async (root, component) => {
     const filter = root.locator('.release-domain-filter select');
     const rows = root.locator('[data-release-id]');
     const original = await rows.evaluateAll(nodes => nodes.map(node => node.dataset.releaseId));
     assert.ok(original.length > 0 && original.every(id => id.startsWith(component + '-')));
     assert.equal(await filter.locator('option').count(), source.domain_catalog.length + 1);
     for (const { id } of source.domain_catalog) {
       const expected = original.filter(key => source.releases.find(item => item.id === key).domains?.includes(id));
       await filter.selectOption(id);
       assert.deepEqual(await rows.evaluateAll(nodes => nodes.map(node => node.dataset.releaseId)), expected);
       assert.equal(await root.locator('[data-release-id] [data-domain="' + id + '"]').count(), expected.length);
       if (!expected.length) await root.getByText('برای این حوزه نسخه‌ای ثبت نشده است.', { exact: true }).waitFor();
     }
     await filter.selectOption('');
     assert.equal(await rows.count(), original.length);
   };
   await checkDomainFilter(dialog, 'pwa');
   for (const release of source.releases.filter(release => release.component === 'pwa' && release.version.startsWith('0.'))) {
     const entry = dialog.locator(`[data-release-id="${release.id}"]`);
     assert.equal(await entry.getByRole('heading', { level: 3 }).count(), 1);
     assert.equal(await entry.locator('ul').count(), 1);
     const notes = release.user_notes;
      assert.deepEqual(await entry.locator('li').allTextContents(), [notes.summary,
        ...['features', 'improvements', 'fixes'].flatMap(group => notes[group].map(note => note.text))]);
      if (release.released_on) {
        assert.equal(await entry.locator('time').getAttribute('datetime'), release.released_on);
        assert.equal(await entry.locator('time').innerText(), new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium', timeZone: 'UTC' })
          .format(new Date(release.released_on + 'T12:00:00Z')));
      } else {
        assert.equal(release.id, 'pwa-0.3.0');
        assert.equal(await entry.locator('time').count(), 0);
        await entry.getByText('تاریخ دقیق این انتشار قدیمی در دسترس نیست', { exact: true }).waitFor();
      }
    }
   await dialog.locator('[data-release-id="pwa-0.18.0"]').getByText(/قابلیت‌های نسخهٔ ۱۷.*ادغام/).waitFor();
   await dialog.locator('[data-release-id="pwa-0.17.0"]').getByText(/نسخهٔ ترکیبی ۱۸/).waitFor();
   record('Published release dates render in the Persian calendar; version 17 and 18 notes explain the combined delivery without inventing the legacy date');
  assert.equal(await dialog.locator('[data-release-id^="management-"]').count(), 0);
  assert.equal(await dialog.getByText('یادداشت فنی', { exact: true }).count(), 0);
   for (const width of [320, 360, 390, 768, 1440]) {
     await page.setViewportSize({ width, height: 840 });
     assert.equal(await currentRelease.locator('li').first().evaluate(node => getComputedStyle(node).fontSize), '13px');
     assert.equal(await currentRelease.locator('h3').evaluate(node => getComputedStyle(node).fontSize), '14px');
     await capture(page, 'pwa-' + width);
   }
   await page.setViewportSize({ width: 360, height: 840 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await capture(page, 'pwa-dark');
  await dialog.getByRole('button', { name: 'بستن تاریخچه', exact: true }).focus();
  await page.keyboard.press('Shift+Tab');
  assert.ok(await dialog.evaluate(node => node.contains(document.activeElement)));
   await page.keyboard.press('Escape'); await dialog.waitFor({ state: 'hidden' });
    record('Continuous public history retains every note in one compact bullet list per version, at 320–1440 pixels, with keyboard close');
   const updateDialog = page.getByRole('dialog', { name: 'تغییرات نسخهٔ جدید', exact: true });
   assert.equal(await updateDialog.count(), 0, 'first launch must not invent an update notice');
   assert.equal(await page.getByRole('button', { name: 'دیدن تغییرات نسخه', exact: true }).count(), 0);
    await page.evaluate(() => localStorage.setItem('khaneyar:release-history:pending-update', '0.16.1'));
   await page.reload();
   await updateDialog.waitFor();
   assert.equal(await updateDialog.locator('select').count(), 0);
   assert.deepEqual(await updateDialog.locator('[data-release-id]').evaluateAll(nodes => nodes.map(node => node.dataset.releaseId)), [`pwa-${pwaVersion}`]);
   assert.equal(await updateDialog.getByText(/پنل مدیریت/).count(), 0);
   for (const width of [320, 360, 390, 768, 1440]) {
     await page.setViewportSize({ width, height: 840 });
     const geometry = await updateDialog.evaluate(node => {
       const sheet = node.closest('.modal-sheet');
       for (const animation of sheet.getAnimations()) animation.finish();
       const bounds = sheet.getBoundingClientRect();
       return { middle: bounds.top + bounds.height / 2, expected: innerHeight / 2,
         left: bounds.left, right: bounds.right, width: innerWidth };
     });
     assert.ok(Math.abs(geometry.middle - geometry.expected) < 2, 'update dialog is centered');
     assert.ok(geometry.left >= 15 && geometry.right <= geometry.width - 15, 'update dialog fits viewport');
     await capture(page, 'update-popup-' + width);
   }
   await page.keyboard.press('Escape'); await updateDialog.waitFor({ state: 'hidden' });
    await page.reload(); await page.locator('.application-shell').waitFor();
   assert.equal(await updateDialog.count(), 0, 'dismissed update notice must not reopen');
   assert.equal(await page.getByRole('button', { name: 'دیدن تغییرات نسخه', exact: true }).count(), 0);
   record('Accepted update opens one centered popup for the current release only; first install and subsequent reload do not open it');
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.reload();
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await context.setOffline(true);
  await page.reload();
  await page.getByRole('button', { name: 'تاریخچهٔ نسخه‌ها', exact: true }).last().click();
  await dialog.waitFor();
   await dialog.locator(`[data-release-id="pwa-${pwaVersion}"]`).waitFor();
   await checkDomainFilter(dialog, 'pwa');
  await capture(page, 'offline-reload');
  record('Actual service worker serves history after offline reload');
  await context.close();

  if (!process.env.KY_HISTORY_PWA_ONLY) {
  const managementContext = await browser.newContext({ viewport: { width: 360, height: 900 }, serviceWorkers: 'block' });
  let status = 'waiting';
  let role = 'viewer';
  const held = [];
  await managementContext.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin && ['http:', 'https:'].includes(url.protocol)) {
      results.externalRequests.push(url.origin + url.pathname); return route.abort();
    }
    if (!url.pathname.startsWith('/management/api/')) return route.continue();
    if (url.pathname.endsWith('/session')) return route.fulfill({ json: {
      authenticated: true, mode: 'production', username: 'fixture-' + role, role, csrf: 'fixture', mfa: false, expires_at: null,
    } });
    if (url.pathname.endsWith('/state/overview')) {
      if (status === 'waiting') await new Promise(done => held.push(done));
      if (status === 'current') return route.fulfill({ json: { software_version: '0.18.0', management_version: managementVersion, api_version: '0.1.0' } });
      if (status === 'missing') return route.fulfill({ json: { software_version: '9.0.0', management_version: managementVersion, api_version: '0.1.0' } });
    }
    return route.fulfill({ status: 503, json: { message: 'Fixture status unavailable' } }).catch(() => {});
  });
  const managementPage = await managementContext.newPage();
  managementPage.on('pageerror', error => results.errors.push(error.message));
  await managementPage.goto(origin + '/management/');
  await managementPage.getByRole('navigation').getByRole('button', { name: 'نسخه‌ها', exact: true }).click();
  await managementPage.getByText('در حال بررسی نسخهٔ فعال؛ تاریخچه قابل‌مشاهده است.', { exact: true }).waitFor();
  assert.ok(await managementPage.locator('[data-release-id]').count() > 0);
  status = 'failed'; held.forEach(done => done());
  await managementPage.getByText('نسخهٔ فعال دریافت نشد؛ یادداشت‌های محلی همچنان در دسترس‌اند.', { exact: true }).waitFor();
  await capture(managementPage, 'management-status-error');
   status = 'current';
   await managementPage.getByRole('button', { name: 'بررسی دوباره', exact: true }).click();
   const management18 = managementPage.locator('[data-release-id="pwa-0.18.0"]');
   await management18.locator('small').waitFor();
   assert.equal(await management18.locator('time').getAttribute('datetime'), '2026-11-28');
    await management18.getByText(/قابلیت‌های نسخهٔ ۱۷.*ادغام/).waitFor();
    assert.equal(await managementPage.locator('.release-domain-editor').count(), 0);
    await checkDomainFilter(managementPage, 'pwa');
   assert.equal(await managementPage.getByText('یادداشت این نسخه در این ساخت موجود نیست.', { exact: true }).count(), 0);
   await capture(managementPage, 'management-version-18');
   await managementPage.setViewportSize({ width: 1440, height: 1000 });
   await capture(managementPage, 'management-version-18-desktop');
   await managementPage.setViewportSize({ width: 360, height: 900 });
   record('The production management bundle contains dated version 18 notes and the combined version 17 explanation while 0.18.0 is active');
   status = 'missing';
  await managementPage.getByRole('button', { name: 'بررسی دوباره', exact: true }).click();
  await managementPage.getByText('یادداشت این نسخه در این ساخت موجود نیست.', { exact: true }).waitFor();
  await managementPage.getByLabel('بخش نرم‌افزار', { exact: true }).selectOption('api');
  await managementPage.getByText('نامشخص', { exact: true }).waitFor();
  await checkDomainFilter(managementPage, 'api');
  assert.equal(await managementPage.locator('[data-release-id^="api-"] small').count(), 0);
  await managementPage.getByLabel('بخش نرم‌افزار', { exact: true }).selectOption('management');
   await managementPage.locator(`[data-release-id="management-${managementVersion}"] small`).waitFor();
  await capture(managementPage, 'management-current-version');
  record('Local management history survives loading/error, flags missing notes and never infers API release from health');
  // The overview stub below only models the history page, not the full dashboard.
  role = 'owner'; status = 'waiting';
  await managementPage.reload();
  await managementPage.getByRole('navigation').getByRole('button', { name: 'نسخه‌ها', exact: true }).click();
  const domains = managementPage.locator('.release-domain-editor');
  await domains.locator('summary').click();
  status = 'current'; held.splice(0).forEach(done => done());
  await domains.locator('select').selectOption(pwaVersion);
  const existing = source.releases.find(item => item.id === `pwa-${pwaVersion}`).domains ?? [];
  const selected = existing.length === 2 ? ['wallet', 'security', 'members'] : ['wallet', 'security'];
  for (const { id } of source.domain_catalog) {
    await domains.locator(`input[value="${id}"]`).setChecked(selected.includes(id));
  }
  assert.equal(await domains.locator('[data-domain]').count(), selected.length);
  await capture(managementPage, 'management-domain-draft');
  const download = managementPage.waitForEvent('download');
  await domains.locator('button').click();
  const file = await download;
  const draft = JSON.parse(await readFile(await file.path(), 'utf8'));
  assert.deepEqual({ ...draft, domains: draft.domains.sort() }, {
    schema_version: 1, release_id: `pwa-${pwaVersion}`, previous: existing, domains: selected.sort(),
  });
  await domains.locator('select').selectOption('');
  await domains.locator('input[value="wallet"]').check();
  await domains.locator('input[dir="ltr"]').fill(pwaVersion);
  assert.ok(await domains.locator('button').isDisabled());
  await domains.locator('input[dir="ltr"]').fill('99.0.0');
  assert.ok(await domains.locator('button').isEnabled());
  record('Domain filters work offline and per component; only owners can export reviewed assignments for existing or new versions');
  await managementContext.close();

  workbench = await createWorkbench({ port: 0 });
  await workbench.initialized;
  assert.ok(workbench.status().ready, workbench.status().message);
  // Scan the actual source before opening the picker: cold Windows file scans
  // can exceed the editor's interactive request timeout on the release machine.
  const catalogResponse = await fetch(workbench.origin + '/__copy/catalog');
  assert.equal(catalogResponse.status, 200);
  const pickerCatalog = await catalogResponse.json();
  const copyContext = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block' });
  await copyContext.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== workbench.origin && ['http:', 'https:'].includes(url.protocol)) {
      results.externalRequests.push(url.origin + url.pathname); return route.abort();
    }
    return route.continue();
  });
  await copyContext.route('**/preview-bridge.js', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: (await response.text()).replace("location.port !== '5701'", `location.port !== '${new URL(workbench.origin).port}'`) });
  });
  await copyContext.route('**/__copy/catalog', route => route.fulfill({ json: pickerCatalog }));
  const editor = await copyContext.newPage(); editor.setDefaultTimeout(25000);
  editor.on('pageerror', error => results.errors.push(error.message));
  await editor.goto(workbench.origin);
  await editor.locator('#preview-route').selectOption('settings/about');
  await editor.locator('#copy-preview').scrollIntoViewIfNeeded();
  const frame = editor.frameLocator('#copy-preview');
  await frame.getByRole('button', { name: 'تاریخچهٔ نسخه‌ها', exact: true }).click();
   await frame.locator('[data-release-id="pwa-0.12.0"] h3').scrollIntoViewIfNeeded();
  const id = 'release-history.pwa-0.12.0.notes.wallet-cards';
  const note = frame.locator('span[data-copy-sources]').filter({ hasText: 'لمس کارت حساب، عملیات آن را باز می‌کند.' });
  await note.waitFor();
  await editor.locator('#pick-text').click();
  await note.click();
  await editor.locator('#catalog-list [data-copy-id="' + id + '"]').click();
  await editor.locator('#pick-text').click();
  await editor.locator('#copy-edit').fill('English release note');
  const picked = frame.locator('span[data-copy-sources*="' + id + '"]');
  await picked.getByText('English release note', { exact: true }).waitFor();
  await editor.locator('#copy-edit').fill('');
  await editor.waitForFunction(id => document.querySelector('#copy-preview')?.contentDocument
    ?.querySelector(`span[data-copy-sources*="${id}"]`)?.textContent === '', id);
  assert.ok(await picked.boundingBox());
  await editor.locator('#copy-edit').fill('Restored note');
  await picked.getByText('Restored note', { exact: true }).waitFor();
  await capture(editor, 'copy-english-empty-restored');
  record('JSON source picker preserves the exact note through English, empty and restored drafts');
  await copyContext.close();
  }
  assert.deepEqual(results.errors, []);
  assert.deepEqual(results.externalRequests, []);
} catch (error) {
  results.errors.push(error.stack); process.exitCode = 1;
  for (const context of browser.contexts()) for (const page of context.pages()) {
    await capture(page, 'failure-' + results.screenshots.length).catch(() => {});
  }
} finally {
  await browser.close();
  if (workbench) await workbench.close();
  await new Promise(done => server.close(done));
  await writeFile(resolve(output, 'result.json'), JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results, null, 2));
}
