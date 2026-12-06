import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const previewDir = resolve(process.env.KHANEHYAR_DESIGN_PREVIEW_OUTPUT || '.local-test/design-system/preview');
const artifactDir = resolve(process.env.KHANEHYAR_SETTINGS_REFRESH_OUTPUT || '.local-test/settings-refresh');
const build = JSON.parse(await readFile(resolve(previewDir, 'build.json'), 'utf8'));
const version = JSON.parse(await readFile(resolve('package.json'), 'utf8')).version;
const versionText = version.replace(/\d/g, digit => '۰۱۲۳۴۵۶۷۸۹'[Number(digit)]);
const versionPattern = new RegExp('نسخه\\s+' + versionText.replaceAll('.', '\\.'));
await mkdir(artifactDir, { recursive: true });
const result = { buildId: build.buildId, checks: [], screenshots: [], errors: [], externalRequests: [] };
const browser = await chromium.launch({ channel: 'msedge', headless: true });

async function navigate(page, route) {
  await page.evaluate(route => window.dispatchEvent(new CustomEvent('copy-workbench:navigate', { detail: { route } })), route);
  const root = page.locator(`.page-visit[data-route="${route}"]:not([hidden])`);
  await root.waitFor();
  await page.waitForFunction(() => !document.querySelector('.page-visit:not([hidden]) [aria-busy="true"], .page-visit:not([hidden]) .spinner'));
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  return root;
}

async function dispatchPull(page, { x = 160, endX = x, startY = 120, endY = 190, startScrollTop = 0 } = {}) {
  return page.evaluate(({ x, endX, startY, endY, startScrollTop }) => {
    const scroller = document.querySelector('.notifications-page .page-scroll');
    const indicator = scroller?.querySelector('[data-pull-refresh-indicator]');
    if (!scroller || !indicator || typeof Touch !== 'function') throw new Error('Touch preview is unavailable');
    const id = 712;
    const filler = startScrollTop > 0 ? document.createElement('div') : null;
    if (filler) { filler.style.blockSize = '1200px'; scroller.append(filler); }
    const target = scroller.querySelector('.notifications-overview, .notifications-note');
    const touch = (clientX, clientY) => new Touch({ identifier: id, target, clientX, clientY, screenX: clientX, screenY: clientY });
    const fire = (type, clientX, clientY, touches) => {
      const point = touch(clientX, clientY);
      const changedTouches = type === 'touchend' ? [point] : [point];
      const event = new TouchEvent(type, { bubbles: true, cancelable: type === 'touchmove', touches, changedTouches });
      target.dispatchEvent(event);
      return event;
    };
    scroller.scrollTop = startScrollTop;
    const first = touch(x, startY);
    fire('touchstart', x, startY, [first]);
    const moved = touch(endX, endY);
    const moveEvent = new TouchEvent('touchmove', { bubbles: true, cancelable: true, touches: [moved], changedTouches: [moved] });
    target.dispatchEvent(moveEvent);
    const ready = indicator.dataset.pulling ?? null;
    const scrollTopAfterMove = scroller.scrollTop;
    const ended = touch(endX, endY);
    target.dispatchEvent(new TouchEvent('touchend', { bubbles: true, cancelable: false, touches: [], changedTouches: [ended] }));
    filler?.remove();
    scroller.scrollTop = 0;
    return { prevented: moveEvent.defaultPrevented, ready, scrollTopAfterMove, indicator: indicator.dataset.refreshing ?? null };
  }, { x, endX, startY, endY, startScrollTop });
}

try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, reducedMotion: 'reduce' });
  context.on('request', request => { if (/^https?:/.test(request.url())) result.externalRequests.push(request.url()); });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  page.on('pageerror', error => result.errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') result.errors.push(message.text()); });
  await page.goto(pathToFileURL(build.path).href);
  await page.waitForFunction(() => window.__COPY_PREVIEW_OBSERVED__ === true);
  await page.evaluate(() => document.fonts.ready);

  let settings = await navigate(page, 'settings');
  const settingsText = await settings.innerText();
  assert.equal(await settings.getByRole('button', { name: /تشخیص تراکنش از پیامک/ }).count(), 0);
  assert.doesNotMatch(settingsText, /شناسهٔ ساخت|شناسه ساخت/);
  assert.equal(await settings.locator('.set-version').count(), 1);
  assert.match(await settings.locator('.set-version').innerText(), versionPattern);
  assert.equal((settingsText.match(new RegExp(versionPattern.source, 'g')) ?? []).length, 1);
  await settings.getByRole('button', { name: 'درباره', exact: true }).click();
  await page.locator('.settings-visit:not([hidden])').waitFor();
  assert.doesNotMatch(await page.locator('.settings-visit:not([hidden])').innerText(), /شناسهٔ ساخت|شناسه ساخت/);
  assert.doesNotMatch(await page.locator('.settings-visit:not([hidden])').innerText(), versionPattern);
  result.checks.push('settings: SMS entry hidden; app version appears once at the footer; no build ID in settings/about');

  await navigate(page, 'notifications');
  const header = page.locator('.notifications-page .shared-page-header');
  assert.equal(await header.locator('.header-title p').count(), 0);
  assert.equal(await header.getByRole('button', { name: 'دریافت دوباره اعلان‌ها' }).count(), 0);
  assert.equal(await page.locator('.notifications-page .notifications-refresh-button').count(), 0);
  assert.equal(await page.getByText('برای تازه‌سازی پایین بکشید', { exact: true }).count(), 0);
  const refreshButton = page.locator('.notifications-page .notifications-refresh-action');
  await refreshButton.waitFor();
  await page.waitForFunction(() => {
    const button = document.querySelector('.notifications-page .notifications-refresh-action');
    return button && !button.disabled;
  });
   assert.equal((await refreshButton.innerText()).trim(), 'تازه‌سازی…');
   assert.equal(await page.locator('[data-pull-refresh-indicator]').evaluate(node => node.getBoundingClientRect().height), 0,
     'idle refresh leaves no visible row or reserved space');
  assert.equal(await page.locator('.notifications-page .page-scroll [data-pull-refresh-indicator]').count(), 1);
  await page.evaluate(() => {
    const original = window.fetch.bind(window);
    window.__pullRefreshRequests = [];
    window.fetch = (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
       if (url.includes('/api/v1/') && !url.includes('/household/changes')) window.__pullRefreshRequests.push(url);
      return original(input, init);
    };
  });
  const horizontal = await dispatchPull(page, { x: 100, endX: 145, startY: 100, endY: 112 });
  assert.equal(horizontal.prevented, false, 'horizontal gestures are not captured by pull-to-refresh');
  assert.equal(horizontal.indicator, null);
  const short = await dispatchPull(page, { startY: 100, endY: 130 });
  assert.equal(short.prevented, true, 'vertical pull is claimed only after direction is established');
  assert.notEqual(short.ready, 'ready', 'short pull does not refresh');
  assert.equal(short.indicator, null, 'short pull never starts a refresh');
  const atBottom = await dispatchPull(page, { startY: 100, endY: 190, startScrollTop: 20 });
  assert.equal(atBottom.prevented, false, 'refresh cannot steal a gesture away from the top of the list');
  result.nonRefreshRequests = await page.evaluate(() => window.__pullRefreshRequests);
  assert.equal(result.nonRefreshRequests.length, 0, 'non-refresh gestures do not issue requests: ' + JSON.stringify(result.nonRefreshRequests));
  const refreshStarted = await page.evaluate(() => {
    const indicator = document.querySelector('.notifications-page [data-pull-refresh-indicator]');
    const scroller = document.querySelector('.notifications-page .page-scroll');
    if (!indicator || !scroller || typeof Touch !== 'function') throw new Error('Pull indicator unavailable');
    scroller.scrollTop = 0;
     const target = scroller.querySelector('.notifications-overview, .notifications-note');
     const point = y => new Touch({ identifier: 713, target, clientX: 160, clientY: y, screenX: 160, screenY: y });
    const start = point(100);
     target.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, cancelable: true, touches: [start], changedTouches: [start] }));
    const end = point(182);
    const move = new TouchEvent('touchmove', { bubbles: true, cancelable: true, touches: [end], changedTouches: [end] });
     target.dispatchEvent(move);
    const ready = indicator.dataset.pulling;
     target.dispatchEvent(new TouchEvent('touchend', { bubbles: true, cancelable: false, touches: [], changedTouches: [end] }));
    return { ready, prevented: move.defaultPrevented };
  });
  assert.equal(refreshStarted.ready, 'ready');
  assert.equal(refreshStarted.prevented, true);
  await page.waitForFunction(() => window.__pullRefreshRequests.length >= 2);
  assert.ok(await refreshButton.getAttribute('type') === 'button');
  await page.waitForFunction(() => !document.querySelector('.notifications-refresh-action')?.disabled);
   await refreshButton.focus();
   assert.ok(await page.locator('[data-pull-refresh-indicator]').evaluate(node => node.getBoundingClientRect().height) >= 44,
     'keyboard focus reveals an accessible non-gesture alternative');
  const beforeKeyboard = await page.evaluate(() => window.__pullRefreshRequests.length);
  await page.keyboard.press('Enter');
  await page.waitForFunction(count => window.__pullRefreshRequests.length > count, beforeKeyboard);
  await page.waitForFunction(() => !document.querySelector('.notifications-refresh-action')?.disabled);
   result.checks.push('notifications: hidden idle refresh supports pull direction/threshold/top guard and focus-only keyboard alternative; no footer button or pull instruction');
  await context.close();

  for (const width of [320, 390, 768, 1440]) for (const theme of ['light', 'dark']) {
    const responsive = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width < 768, reducedMotion: 'reduce' });
    responsive.on('request', request => { if (/^https?:/.test(request.url())) result.externalRequests.push(request.url()); });
    const billboardPage = await responsive.newPage();
    billboardPage.setDefaultTimeout(12000);
    billboardPage.on('pageerror', error => result.errors.push(error.message));
    billboardPage.on('console', message => { if (message.type() === 'error') result.errors.push(message.text()); });
    await billboardPage.goto(pathToFileURL(build.path).href);
    await billboardPage.waitForFunction(() => window.__COPY_PREVIEW_OBSERVED__ === true);
    const appearance = await navigate(billboardPage, 'settings');
    await appearance.getByRole('radio', { name: theme === 'dark' ? 'تیره' : 'روشن', exact: true }).click();
    await billboardPage.waitForFunction(theme => document.documentElement.dataset.theme === theme, theme);
    await navigate(billboardPage, 'hub');
    const deck = billboardPage.locator('.home-billboard-deck');
    const tabs = deck.locator('.home-billboard-controls');
    await tabs.waitFor();
    const geometry = await tabs.evaluate(node => {
      const deck = node.parentElement;
      const parent = deck.getBoundingClientRect(), rect = node.getBoundingClientRect();
      const buttons = [...node.querySelectorAll('button')].map(button => {
        const box = button.getBoundingClientRect();
        return { width: box.width, height: box.height, left: box.left, right: box.right, top: box.top, bottom: box.bottom,
          active: button.getAttribute('aria-selected') === 'true' };
      });
      return { inside: deck.contains(node), bounds: rect.toJSON(), parent: parent.toJSON(), buttons,
        rtl: getComputedStyle(node).direction, overflow: document.documentElement.scrollWidth > innerWidth + 1 };
    });
    assert.equal(geometry.inside, true);
    assert.equal(geometry.rtl, 'rtl');
    assert.equal(geometry.overflow, false, `${width}/${theme} must not overflow`);
    assert.ok(geometry.bounds.bottom <= geometry.parent.bottom + 0.5 && geometry.bounds.top >= geometry.parent.top - 0.5,
      `${width}/${theme} tablist must remain inside the banner`);
    assert.equal(geometry.buttons.length, 4);
    assert.ok(geometry.buttons.every(button => button.width >= 43.5 && button.height >= 43.5));
    assert.ok(geometry.buttons.every(button => button.left >= geometry.parent.left - 0.5 && button.right <= geometry.parent.right + 0.5));
    await tabs.getByRole('tab', { name: 'بودجه', exact: true }).click();
    assert.equal(await tabs.getByRole('tab', { name: 'بودجه', exact: true }).getAttribute('aria-selected'), 'true');
    await tabs.getByRole('tab', { name: 'بودجه', exact: true }).press('ArrowLeft');
    assert.equal(await tabs.getByRole('tab', { name: 'موعدها', exact: true }).getAttribute('aria-selected'), 'true');
    assert.equal(await tabs.getByRole('tab', { name: 'موعدها', exact: true }).evaluate(button => button === document.activeElement), true);
    const deckBox = await deck.boundingBox();
    const tabBox = await tabs.boundingBox();
    result.checks.push(`${width}/${theme}: in-banner billboard tabs,44px targets,keyboard semantics,RTL and overflow`);
    if (width === 390) {
      await billboardPage.screenshot({ path: resolve(artifactDir, `billboard-${theme}.png`), animations: 'disabled' });
      result.screenshots.push(resolve(artifactDir, `billboard-${theme}.png`));
      result.billboard = { ...(result.billboard ?? {}), [theme]: { deck: deckBox, tabs: tabBox, geometry } };
    }
    await navigate(billboardPage, 'notifications');
    const measureRefresh = async () => billboardPage.locator('[data-pull-refresh-indicator]').evaluate(node => {
      const button = node.querySelector('button'), overview = document.querySelector('.notifications-overview');
      const nextNode = overview ?? document.querySelector('.notifications-note');
      const row = node.getBoundingClientRect(), action = button.getBoundingClientRect(), next = nextNode.getBoundingClientRect();
      const style = getComputedStyle(button);
       return { rowTop: row.top, rowHeight: row.height, rowBottom: row.bottom, actionTop: action.top, actionBottom: action.bottom, overviewTop: next.top,
         position: getComputedStyle(node).position, transform: getComputedStyle(node).transform,
         background: style.backgroundColor, border: parseFloat(style.borderTopWidth), shadow: style.boxShadow,
          text: button.innerText.trim(), height: action.height, disabled: button.disabled, clip: style.clipPath, pointer: style.pointerEvents,
         hasOverview: Boolean(overview), margin: parseFloat(getComputedStyle(node).marginBlockEnd) };
     });
      const assertSeparate = bounds => {
       result.lastRefreshGeometry = bounds;
       assert.ok(bounds.actionBottom <= bounds.overviewTop && bounds.rowBottom <= bounds.overviewTop, JSON.stringify(bounds));
       assert.equal(bounds.position, 'relative'); assert.equal(bounds.transform, 'none');
       assert.equal(bounds.background, 'rgba(0, 0, 0, 0)'); assert.equal(bounds.border, 0); assert.equal(bounds.shadow, 'none');
        assert.ok(['تازه‌سازی…', 'برای تازه‌سازی رها کنید'].includes(bounds.text)); assert.ok(bounds.height >= 43.99, JSON.stringify(bounds));
        assert.equal(bounds.clip, 'none'); assert.equal(bounds.pointer, 'none');
     };
     const assertCollapsed = bounds => {
       assert.equal(bounds.rowHeight, 0, JSON.stringify(bounds));
       assert.equal(bounds.margin, 0, 'idle refresh leaves no reserved margin');
       if (bounds.hasOverview) assert.equal(bounds.rowTop, bounds.overviewTop, 'idle refresh leaves no gap above content');
       assert.notEqual(bounds.clip, 'none'); assert.equal(bounds.pointer, 'none');
     };
     assertCollapsed(await measureRefresh());
     if (width === 390) {
       const path = resolve(artifactDir, `notifications-idle-${theme}.png`);
       await billboardPage.screenshot({ path, animations: 'disabled' }); result.screenshots.push(path);
     }
     await billboardPage.evaluate(() => {
       const indicator = document.querySelector('[data-pull-refresh-indicator]');
       const target = document.querySelector('.notifications-overview');
       const point = y => new Touch({ identifier: 714, target, clientX: 150, clientY: y, screenX: 150, screenY: y });
       const first = point(120), end = point(205);
       target.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, touches: [first], changedTouches: [first] }));
       target.dispatchEvent(new TouchEvent('touchmove', { bubbles: true, cancelable: true, touches: [end], changedTouches: [end] }));
     });
    assert.equal(await billboardPage.locator('[data-pull-refresh-indicator]').getAttribute('data-pulling'), 'ready');
     assertSeparate(await measureRefresh());
      await billboardPage.locator('.notifications-overview').dispatchEvent('touchcancel');
      await billboardPage.waitForFunction(() => !document.querySelector('[data-settling]'));
      assertCollapsed(await measureRefresh());
      await dispatchPull(billboardPage, { startY: 100, endY: 130 });
      await billboardPage.waitForFunction(() => !document.querySelector('[data-settling]'));
     assertCollapsed(await measureRefresh());
     await billboardPage.evaluate(() => {
       const target = document.querySelector('.notifications-overview');
       const point = y => new Touch({ identifier: 714, target, clientX: 150, clientY: y, screenX: 150, screenY: y });
       const first = point(120), end = point(205);
       target.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, touches: [first], changedTouches: [first] }));
       target.dispatchEvent(new TouchEvent('touchmove', { bubbles: true, cancelable: true, touches: [end], changedTouches: [end] }));
     });
     await billboardPage.evaluate(() => {
       const nativeFetch = window.fetch.bind(window);
       window.__nativeRefreshFetch = nativeFetch;
      window.__refreshCalls = 0;
      let release;
      const held = new Promise(done => { release = done; });
      window.__releaseRefresh = release;
      window.fetch = async (input, init) => {
         if (String(input instanceof Request ? input.url : input).includes('/api/v1/') && !String(input instanceof Request ? input.url : input).includes('/household/changes')) {
          window.__refreshCalls++;
          await held;
        }
        return nativeFetch(input, init);
      };
      const indicator = document.querySelector('[data-pull-refresh-indicator]');
       const target = document.querySelector('.notifications-overview');
       const end = new Touch({ identifier: 714, target, clientX: 150, clientY: 205, screenX: 150, screenY: 205 });
       target.dispatchEvent(new TouchEvent('touchend', { bubbles: true, touches: [], changedTouches: [end] }));
    });
    await billboardPage.waitForFunction(() => document.querySelector('[data-pull-refresh-indicator]')?.dataset.refreshing === 'true');
    assertSeparate(await measureRefresh());
    assert.equal(await billboardPage.locator('.notifications-refresh-action').isDisabled(), true);
    const heldCount = await billboardPage.evaluate(() => window.__refreshCalls);
    await dispatchPull(billboardPage, { startY: 100, endY: 200 });
    assert.equal(await billboardPage.evaluate(() => window.__refreshCalls), heldCount, 'a pull during refresh does not create another request batch');
    if (width === 390) {
      const path = resolve(artifactDir, `notifications-refresh-${theme}.png`);
      await billboardPage.screenshot({ path, animations: 'disabled' }); result.screenshots.push(path);
    }
     await billboardPage.evaluate(() => window.__releaseRefresh());
     await billboardPage.waitForFunction(() => !document.querySelector('.notifications-refresh-action')?.disabled);
      await billboardPage.waitForFunction(() => !document.querySelector('[data-pull-refresh-indicator]')?.hasAttribute('data-refreshing'));
      await billboardPage.waitForFunction(() => !document.querySelector('[data-settling]'));
     assertCollapsed(await measureRefresh());
      await billboardPage.evaluate(() => {
        window.fetch = (input, init) => String(input instanceof Request ? input.url : input).includes('/api/v1/')
          ? Promise.resolve(new Response(JSON.stringify({ error: 'SERVER', message: 'Synthetic refresh failure' }),
            { status: 503, headers: { 'Content-Type': 'application/json' } })) : window.__nativeRefreshFetch(input, init);
      });
     await dispatchPull(billboardPage, { startY: 100, endY: 190 });
        await billboardPage.waitForFunction(() => document.querySelector('.notifications-refresh-action')?.getAttribute('aria-busy') !== 'true'
          && !document.querySelector('[data-pull-refresh-indicator]')?.hasAttribute('data-holding')
          && !document.querySelector('[data-pull-refresh-indicator]')?.hasAttribute('data-refreshing'));
      await billboardPage.waitForFunction(() => !document.querySelector('[data-settling]'));
     assertCollapsed(await measureRefresh());
     assert.ok(await billboardPage.locator('.notifications-error').count(), 'failed refresh retains an explicit retry state');
    assert.equal(await billboardPage.locator('.notifications-refresh-button').count(), 0);
     result.checks.push(`${width}/${theme}: no idle refresh/space; pull and loading reveal plain non-overlapping text; cancel/short/success/failure hide it; footer absent; no duplicate refresh`);
    await responsive.close();
  }
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.externalRequests, []);
  await writeFile(resolve(artifactDir, 'settings-refresh-billboard.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ buildId: result.buildId, checks: result.checks, screenshots: result.screenshots, errors: result.errors, externalRequests: result.externalRequests }, null, 2));
} catch (error) {
  result.failure = error.stack;
  await writeFile(resolve(artifactDir, 'settings-refresh-billboard-failure.json'), JSON.stringify(result, null, 2));
  throw error;
} finally {
  await browser.close();
}
