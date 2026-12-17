// Run against a built web app on a fresh loopback origin. No production API calls.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { chromium } from 'playwright';

const root = resolve(process.argv[2] ?? 'dist');
const output = resolve('.local-test/ky039');
await mkdir(output, { recursive: true });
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
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === origin || ['data:', 'blob:'].includes(url.protocol)) return route.continue();
    return route.abort();
  });
  await context.addInitScript(() => {
    localStorage.setItem('khaneyar.intro.seen', '1');
    localStorage.setItem('khaneyar.a2hs.installed', '1');
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const login = page.locator('.auth-switch');
  const banner = page.locator('.update-banner button');
  const marker = () => page.locator('meta[name="fixture-build"]').getAttribute('content');
  await page.goto(origin);
  await login.waitFor();
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.reload();
  await login.waitFor();
  assert.equal(await banner.count(), 0);
  const arrows = await page.locator('.mobile-page-back').count();
  console.log('Login back buttons:', arrows);
  await page.screenshot({ path: resolve(output, 'login.png'), animations: 'disabled' });
  // Internal auth flows keep their own back control without the global arrow.
  await page.locator('.auth-forgot').click();
  await page.locator('.back-btn').waitFor();
  assert.equal(await page.locator('.mobile-page-back').count(), 0);
  assert.equal(await page.locator('.back-btn').count(), 1);
  await page.locator('.back-btn').click();
  await login.waitFor();
  for (generation of [2, 3]) {
    await page.evaluate(async () => (await navigator.serviceWorker.ready).update());
    await banner.waitFor();
    const visits = [];
    const record = frame => { if (frame === page.mainFrame()) visits.push(frame.url()); };
    page.on('framenavigated', record);
    await Promise.all([page.waitForEvent('load'), banner.click()]);
    await login.waitFor();
    await page.waitForFunction(async () => !(await navigator.serviceWorker.getRegistration())?.installing);
    const actual = await marker();
    console.log({ expected: generation, actual, navigations: visits.length, repeatPrompt: await banner.count() });
    assert.equal(actual, String(generation));
    assert.equal(await banner.count(), 0);
    assert.equal(visits.length, 1);
    page.off('framenavigated', record);
  }
  // If activation fails, the page must not reload on a timer and the update
  // must remain retryable.
  generation = 4;
  await page.evaluate(async () => (await navigator.serviceWorker.ready).update());
  await banner.waitFor();
  const retryVisits = [];
  const recordRetry = frame => { if (frame === page.mainFrame()) retryVisits.push(frame.url()); };
  page.on('framenavigated', recordRetry);
  await banner.click();
  await page.waitForTimeout(2500);
  console.log('Failed activation:', { marker: await marker(), navigations: retryVisits.length, prompt: await banner.count() });
  assert.equal(await marker(), '3');
  assert.equal(retryVisits.length, 0);
  assert.equal(await banner.count(), 1);
  await page.waitForTimeout(8000);
  await Promise.all([page.waitForEvent('load'), banner.click()]);
  await login.waitFor();
  await page.waitForFunction(async () => !(await navigator.serviceWorker.getRegistration())?.installing);
  console.log('Retried activation:', { marker: await marker(), navigations: retryVisits.length, repeatPrompt: await banner.count() });
  assert.equal(await marker(), '4');
  assert.equal(retryVisits.length, 1);
  assert.equal(await banner.count(), 0);
  page.off('framenavigated', recordRetry);
  assert.equal(arrows, 0);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  await new Promise(done => server.close(done));
}
