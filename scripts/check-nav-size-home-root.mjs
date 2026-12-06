import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const preview = resolve(process.env.KHANEHYAR_DESIGN_PREVIEW_OUTPUT || '.local-test/nav-home/final');
const output = resolve(process.env.KHANEHYAR_NAV_HOME_OUTPUT || '.local-test/nav-home/checks');
const build = JSON.parse(await readFile(resolve(preview, 'build.json'), 'utf8'));
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const result = { buildId: build.buildId, checks: [], errors: [], externalRequests: [], screenshots: [], geometry: [] };
const frame = page => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
const current = (page, route) => page.locator(`.page-visit[data-route="${route}"]:not([hidden])`).waitFor();
async function navigate(page, route) {
  await page.evaluate(route => window.dispatchEvent(new CustomEvent('copy-workbench:navigate', { detail: { route } })), route);
  await current(page, route);
}
async function start(width, height, ios = false) {
  const context = await browser.newContext({ viewport: { width, height }, isMobile: width < 900, hasTouch: width < 900, offline: true, reducedMotion: 'reduce' });
  context.on('request', request => { if (/^https?:/.test(request.url())) result.externalRequests.push(request.url()); });
  if (ios) await context.addInitScript(() => {
    Object.defineProperty(navigator, 'standalone', { configurable: true, value: true });
    const viewport = new EventTarget();
    Object.assign(viewport, { width: 390, height: 813, offsetTop: 0, offsetLeft: 0, scale: 1 });
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: viewport });
    // Emulate the reported CSS unit mismatch independently of this engine's
    // viewport. The app still selects its height and compensation expressions.
    const originalSet = CSSStyleDeclaration.prototype.setProperty;
    CSSStyleDeclaration.prototype.setProperty = function (name, value, priority) {
      if (this === document.documentElement.style && name.startsWith('--app-viewport-')) {
        value = value.replaceAll('100lvh', '843.984375px').replaceAll('100dvh', '813px');
      }
      return originalSet.call(this, name, value, priority);
    };
  });
  const page = await context.newPage(); page.setDefaultTimeout(15000);
  page.on('pageerror', error => result.errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') result.errors.push(message.text()); });
  await page.goto(pathToFileURL(build.path).href);
  await page.waitForFunction(() => window.__COPY_PREVIEW_OBSERVED__ === true);
  await page.locator('.floating-assistant').waitFor(); await current(page, 'hub');
  return { page, context };
}
async function noHomeBack(page, reason) {
  assert.equal(await page.locator('.page-visit[data-route="hub"] .shared-page-back').count(), 0, reason + ': cached home never has a page Back');
  assert.equal(await page.locator('.mobile-page-back:visible').count(), 0, reason + ': no outer Back on home');
}
async function measure(page) {
  return page.evaluate(() => {
    const rect = node => { const r = node.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height, width: r.width }; };
    const dock = document.querySelector('.floating-access'), nav = document.querySelector('.floating-navigation');
    const controls = document.querySelector('.floating-access-controls'), glass = getComputedStyle(nav);
    const assistant = document.querySelector('.floating-assistant'), a = assistant.getBoundingClientRect(), n = nav.getBoundingClientRect();
    const assistantStyle = getComputedStyle(assistant), canvas = document.createElement('canvas'); canvas.width = 1; canvas.height = 1;
    const ctx = canvas.getContext('2d'); ctx.fillStyle = assistantStyle.backgroundColor; ctx.fillRect(0, 0, 1, 1);
    return { shell: rect(document.querySelector('.application-shell')), dock: rect(dock), nav: rect(nav), controls: rect(controls),
      assistant: rect(assistant), assistantBackground: [...ctx.getImageData(0, 0, 1, 1).data],
      gap: n.top - a.bottom, gapHit: document.elementFromPoint(a.left + a.width / 2, (n.top + a.bottom) / 2)?.closest('.floating-access')?.className ?? null,
      commonBackground: getComputedStyle(controls).backgroundColor, commonFilter: getComputedStyle(controls).backdropFilter,
      offset: parseFloat(getComputedStyle(dock).bottom), radius: parseFloat(glass.borderRadius), blur: glass.backdropFilter,
      webkitBlur: glass.webkitBackdropFilter, glassBackground: glass.backgroundColor, shadow: glass.boxShadow,
      padding: parseFloat(getComputedStyle(dock).paddingBottom), visibleBottom: visualViewport.height + visualViewport.offsetTop,
      overflow: document.documentElement.scrollWidth > innerWidth + 1,
      robotIcon: rect(assistant.querySelector('svg')),
      items: [...nav.querySelectorAll('button')].map(button => ({
        box: rect(button), icon: rect(button.querySelector('svg')), label: rect(button.querySelector(':scope > span:last-child')),
      })) };
  });
}
function verifyGeometry(row, visibleBottom = row.shell.bottom) {
  assert.ok(Math.abs(row.shell.bottom - row.dock.bottom - row.offset) < .5);
  assert.equal(row.padding, 0); assert.equal(row.overflow, false);
  assert.equal(row.nav.height, 80);
  assert.ok(visibleBottom - row.controls.bottom >= 11.5, JSON.stringify(row));
  assert.ok(row.controls.left >= row.shell.left + 16 && row.controls.right <= row.shell.right - 16);
  assert.ok(row.controls.width <= 520); assert.ok(row.radius >= row.nav.height / 2);
  assert.match(row.blur || row.webkitBlur, /blur\(10px\)/); assert.match(row.shadow, /inset/);
  assert.match(row.glassBackground, /rgba\(/);
  assert.equal(row.gap, 12); assert.equal(row.gapHit, null);
  assert.equal(row.commonBackground, 'rgba(0, 0, 0, 0)'); assert.equal(row.commonFilter, 'none');
  assert.equal(row.assistant.width, 48); assert.equal(row.assistant.height, 48);
  assert.equal(row.assistant.left, row.nav.left);
  assert.equal(row.robotIcon.width, 40); assert.equal(row.robotIcon.height, 40);
  assert.ok(row.assistantBackground[2] > row.assistantBackground[0] + 25 && row.assistantBackground[0] > row.assistantBackground[1] + 25, JSON.stringify(row.assistantBackground));
  for (const item of row.items) {
    assert.ok(item.box.width >= 44 && item.box.height >= 44, JSON.stringify(item));
    assert.equal(item.icon.width, 28); assert.equal(item.icon.height, 28);
    assert.ok(item.label.height > 0 && item.label.bottom <= visibleBottom + .5 && item.icon.bottom <= visibleBottom + .5, JSON.stringify(item));
    assert.ok(item.label.left >= item.box.left - .5 && item.label.right <= item.box.right + .5);
  }
}
async function screenshot(page, name) {
  const path = resolve(output, name + '.png'); await page.screenshot({ path, animations: 'disabled' }); result.screenshots.push(path);
}
try {
  for (const [width, height] of [[320, 844], [390, 844], [768, 1024], [1440, 900], [844, 390]]) for (const theme of ['light', 'dark']) {
    const { page, context } = await start(width, height);
    try {
      await navigate(page, 'settings');
      await page.getByRole('radio', { name: theme === 'dark' ? 'تیره' : 'روشن', exact: true }).click();
      await page.waitForFunction(theme => document.documentElement.dataset.theme === theme, theme);
      await navigate(page, 'hub'); await frame(page); await noHomeBack(page, `${width}/${theme}`);
      const row = await measure(page); verifyGeometry(row); result.geometry.push({ width, height, theme, row });
      const scroller = page.locator('.page-visit[data-route="hub"] .page-scroll');
      await scroller.evaluate(node => { node.scrollTop = node.scrollHeight; }); await frame(page);
      const clearance = await scroller.evaluate(node => ({ last: node.lastElementChild.getBoundingClientRect().bottom,
        add: document.querySelector('.floating-quick-zone').getBoundingClientRect().top }));
      assert.ok(clearance.last <= clearance.add + 1, JSON.stringify(clearance));
      await scroller.evaluate(node => { node.scrollTop = 0; }); await frame(page);
      if (width === 390) await screenshot(page, `home-nav-${theme}`);
      result.checks.push(`${width}x${height}/${theme}: clear glossy80px capsule/10px backdrop blur,above-nav purple48px robot/12px pass-through gap,28px navigation icons,full labels,reachable content,no home Back`);
    } finally { await context.close(); }
  }
  for (const theme of ['light', 'dark']) {
    // Actual reported portrait: dynamic/visible813,large843.984. The whole
    // floating bar now sits above the covered area with its80px content intact.
    const { page, context } = await start(390, 813, true);
    try {
      await navigate(page, 'settings'); await page.getByRole('radio', { name: theme === 'dark' ? 'تیره' : 'روشن', exact: true }).click();
      await navigate(page, 'hub'); await frame(page);
      const row = await measure(page); verifyGeometry(row, 813); result.geometry.push({ mode: 'reported-ios-813-visible-844-large', theme, row });
      await noHomeBack(page, 'reported iOS');
      await screenshot(page, `reported-ios-visible-${theme}`);
      result.checks.push(`reported iOS/${theme}: full80px floating bar/28px icons above813px visible edge; covered31px only affects external position`);
    } finally { await context.close(); }
  }
  {
    const { page, context } = await start(390, 844);
    try {
      await noHomeBack(page, 'first entry');
      for (const route of ['sections', 'notifications', 'dashboard', 'transactions', 'reports', 'accounts', 'budgets', 'bills', 'calendar',
        'shopping', 'inventory', 'tasks', 'documents', 'meals', 'equipment', 'vehicles', 'market', 'goals', 'activities', 'children', 'pets', 'settings', 'sms']) {
        await navigate(page, route);
        await noHomeBack(page, 'cached home while on ' + route);
        assert.equal(await page.locator(`.page-visit[data-route="${route}"] .shared-page-back:visible`).count(), 1, route + ' retains Back');
        await page.locator('.shared-page-back:visible').click(); await current(page, 'hub'); await noHomeBack(page, 'return from ' + route);
        await navigate(page, route);
        await navigate(page, 'hub'); await noHomeBack(page, 'explicit home from ' + route);
      }
      await page.evaluate(() => history.back()); await current(page, 'sms');
      await page.evaluate(() => history.forward()); await current(page, 'hub'); await noHomeBack(page, 'browser Forward');
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => window.__COPY_PREVIEW_OBSERVED__ === true); await current(page, 'hub'); await noHomeBack(page, 'reload at positive history depth');
      await page.evaluate(() => { Object.defineProperty(navigator, 'onLine', { configurable: true, value: false }); window.dispatchEvent(new Event('offline')); });
      await current(page, 'hub'); await noHomeBack(page, 'offline home');
      await navigate(page, 'shopping'); await navigate(page, 'hub'); await noHomeBack(page, 'offline home from shopping');
      result.checks.push('home never shows page Back on initial/explicit/23cached routes/native Forward/reload/offline; other routes retain real Back');
    } finally { await context.close(); }
  }
  assert.deepEqual(result.errors, []); assert.deepEqual(result.externalRequests, []); result.passed = true;
  console.log(JSON.stringify({ passed: true, buildId: build.buildId, groups: result.checks.length, screenshots: result.screenshots.length }));
} catch (error) { result.failure = error.stack; throw error; }
finally { await writeFile(resolve(output, 'nav-size-home-root.json'), JSON.stringify(result, null, 2)); await browser.close(); }
