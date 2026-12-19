// Run against a built web app on a fresh loopback origin. No production API calls.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { chromium } from 'playwright';

const root = resolve(process.argv[2] ?? 'dist');
const output = resolve('.local-test/ky039');
await mkdir(output, { recursive: true });
const report = { passed: false, checks: [], errors: [], screenshots: [] };
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
let generation = 1;
const server = createServer(async (request, response) => {
  try {
    const path = new URL(request.url, 'http://localhost').pathname;
    if (path.startsWith('/api/')) {
      response.writeHead(path.endsWith('/auth/config') ? 200 : 401, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ password_reset_enabled: true }));
      return;
    }
    const file = resolve(root, '.' + (path === '/' ? '/index.html' : path));
    assert(file.startsWith(root + sep));
    let data = await readFile(file);
    if (file.endsWith('index.html')) data = data.toString().replace('<head>', `<head><meta name="fixture-build" content="${generation}">`);
    if (path === '/sw.js') {
      // Give each shell its own precache revision. Generation 2 delays activation
      // past the old 1.5s timer; generation 4 ignores the first request so the
      // retry path can be exercised.
      const worker = data.toString().replace(/"revision":"[a-f0-9]+","url":"index.html"/, `"revision":"fixture-${generation}","url":"index.html"`);
      assert(worker.includes(`fixture-${generation}`));
      if (generation === 2) {
        data = `self.addEventListener('message', event => {
          if (event.data?.type !== 'SKIP_WAITING') return;
          event.stopImmediatePropagation();
          event.waitUntil(new Promise(resolve => setTimeout(resolve, 3500)).then(() => self.skipWaiting()));
        });\n` + worker;
      } else if (generation === 4) {
        data = `let skipped = false;
        self.addEventListener('message', event => {
          if (event.data?.type !== 'SKIP_WAITING') return;
          event.stopImmediatePropagation();
          if (!skipped) { skipped = true; return; }
          event.waitUntil(self.skipWaiting());
        });\n` + worker;
      } else {
        data = worker;
      }
    }
    response.writeHead(200, { 'Content-Type': mime[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
    response.end(data);
  } catch { response.writeHead(404).end(); }
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ channel: 'msedge' });
const errors = [];
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    // The production bundle points API calls at the public API origin. Intercept
    // them locally so this check never touches production and works with either
    // a relative-URL or a VITE_API_URL build.
    if (url.pathname.startsWith('/api/')) {
      const authConfig = url.pathname.endsWith('/auth/config');
      return route.fulfill({
        status: authConfig ? 200 : 401,
        headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', Vary: 'Origin' },
        body: JSON.stringify(authConfig ? { password_reset_enabled: true } : { error: 'UNAUTHORIZED' }),
      });
    }
    if (url.origin === origin || ['data:', 'blob:'].includes(url.protocol)) return route.continue();
    return route.abort();
  });
  await context.addInitScript(() => {
    localStorage.setItem('khaneyar.intro.seen', '1');
    localStorage.setItem('khaneyar.a2hs.installed', '1');
  });
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  const login = page.locator('.auth-switch');
  const banner = page.locator('.update-banner button');
  const updateDialog = page.getByRole('dialog', { name: 'نسخهٔ جدید موجود است', exact: true });
  const updateNow = updateDialog.getByRole('button', { name: 'به‌روزرسانی', exact: true });
  const updateLater = updateDialog.getByRole('button', { name: 'فعلاً نه', exact: true });
  const marker = () => page.locator('meta[name="fixture-build"]').getAttribute('content');
  await page.goto(origin);
  await login.waitFor();
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.reload();
  await login.waitFor();
  assert.equal(await banner.count(), 0);
  assert.equal(await updateDialog.count(), 0);
  const arrows = await page.locator('.mobile-page-back').count();
  console.log('Login back buttons:', arrows);
  const loginShot = resolve(output, 'login.png');
  await page.screenshot({ path: loginShot, animations: 'disabled' });
  report.screenshots.push(loginShot);
  // Internal auth flows keep their own back control without the global arrow.
  await page.locator('.auth-forgot').click();
  await page.locator('.back-btn').waitFor();
  assert.equal(await page.locator('.mobile-page-back').count(), 0);
  assert.equal(await page.locator('.back-btn').count(), 1);
  await page.locator('.back-btn').click();
  await login.waitFor();
  report.checks.push('login and internal auth back control');
  for (generation of [2, 3]) {
    await page.evaluate(async () => (await navigator.serviceWorker.ready).update());
    await updateDialog.waitFor();
    assert.equal(await updateNow.count(), 1);
    assert.equal(await updateLater.count(), 1);
    if (generation === 2) {
      // Declining hides the dialog for this session, but the next app open asks again.
      await updateLater.click();
      await updateDialog.waitFor({ state: 'hidden' });
      await banner.waitFor();
      await page.reload();
      await login.waitFor();
      await updateDialog.waitFor();
      await page.waitForTimeout(250);
    }
    const visits = [];
    const record = () => { visits.push(page.url()); };
    page.on('load', record);
    await Promise.all([page.waitForEvent('load'), updateNow.click()]);
    await login.waitFor();
    await page.waitForFunction(async () => !(await navigator.serviceWorker.getRegistration())?.installing);
    const actual = await marker();
    console.log({ expected: generation, actual, navigations: visits.length, visits, repeatPrompt: await updateDialog.count(), banner: await banner.count() });
    assert.equal(actual, String(generation));
    assert.equal(await updateDialog.count(), 0);
    assert.equal(await banner.count(), 0);
    assert.equal(visits.length, 1);
    page.off('load', record);
    report.checks.push(`update dialog generation ${generation}${generation === 2 ? ' decline then re-prompt on reload' : ' apply update'}`);
  }
  // If activation fails, the page must not reload on a timer and the update
  // must remain retryable.
  generation = 4;
  await page.evaluate(async () => (await navigator.serviceWorker.ready).update());
  await updateDialog.waitFor();
  const retryVisits = [];
  const recordRetry = () => { retryVisits.push(page.url()); };
  page.on('load', recordRetry);
  await updateNow.click();
  await page.waitForTimeout(2500);
  console.log('Failed activation:', { marker: await marker(), navigations: retryVisits.length, dialog: await updateDialog.count(), prompt: await banner.count() });
  assert.equal(await marker(), '3');
  assert.equal(retryVisits.length, 0);
  assert.equal(await updateDialog.count(), 0);
  assert.equal(await banner.count(), 1);
  await page.waitForTimeout(8000);
  await Promise.all([page.waitForEvent('load'), banner.click()]);
  await login.waitFor();
  await page.waitForFunction(async () => !(await navigator.serviceWorker.getRegistration())?.installing);
  console.log('Retried activation:', { marker: await marker(), navigations: retryVisits.length, repeatPrompt: await updateDialog.count() });
  assert.equal(await marker(), '4');
  assert.equal(retryVisits.length, 1);
  assert.equal(await updateDialog.count(), 0);
  assert.equal(await banner.count(), 0);
  page.off('load', recordRetry);
  assert.equal(arrows, 0);
  assert.deepEqual(errors, []);
  report.checks.push('failed activation stays retryable without timed reload');
  report.passed = true;
} finally {
  report.errors = errors;
  await writeFile(resolve(output, 'result.json'), JSON.stringify(report, null, 2) + '\n');
  await browser.close();
  await new Promise(done => server.close(done));
}
