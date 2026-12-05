import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, webkit } from 'playwright';

// Exact portable application; synthetic in-memory data, no provider or server.
const output = resolve(process.env.KHANEHYAR_MOBILE_PREVIEW_OUTPUT || '.local-test/mobile-feedback/final');
await mkdir(output, { recursive: true });
const build = JSON.parse(await readFile(resolve(output, 'build.json'), 'utf8'));
const result = { buildId: build.buildId, sourceHash: build.sourceHash, checks: [], errors: [], externalRequests: [], screenshots: [], engines: [], unavailableEngines: [] };
const frame = page => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
async function navigate(page, route) {
  await page.evaluate(route => window.dispatchEvent(new CustomEvent('copy-workbench:navigate', { detail: { route } })), route);
  await page.locator(`.page-visit[data-route="${route}"]:not([hidden])`).waitFor();
}
async function shot(page, name) {
  const path = resolve(output, name + '.png');
  await page.screenshot({ path, animations: 'disabled' }); result.screenshots.push(path);
}
async function start(browser, width, height = 844, syntheticViewport = false, installedMode = null) {
  const context = await browser.newContext({ viewport: { width, height }, isMobile: width < 768, hasTouch: width < 768, offline: true, reducedMotion: 'reduce' });
  context.on('request', request => { if (/^https?:/.test(request.url())) result.externalRequests.push(request.url()); });
  if (syntheticViewport) await context.addInitScript(() => {
    const viewport = new EventTarget();
    Object.assign(viewport, { height: innerHeight, width: innerWidth, offsetTop: 0, offsetLeft: 0, scale: 1 });
    Object.defineProperty(window, 'visualViewport', { value: viewport, configurable: true });
    window.__setTestViewport = values => { Object.assign(viewport, values); viewport.dispatchEvent(new Event('resize')); };
  });
  if (installedMode) await context.addInitScript(mode => {
    if (mode === 'legacy-ios') {
      Object.defineProperty(navigator, 'standalone', { configurable: true, value: true });
    } else {
      const nativeMatchMedia = window.matchMedia.bind(window);
      window.matchMedia = query => {
        const media = nativeMatchMedia(query);
        if (query === `(display-mode: ${mode})`) Object.defineProperty(media, 'matches', { value: true });
        return media;
      };
    }
  }, installedMode);
  const page = await context.newPage(); page.setDefaultTimeout(12000);
  page.on('pageerror', error => result.errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') result.errors.push(message.text()); });
  await page.goto(pathToFileURL(build.path).href);
  await page.waitForFunction(() => window.__COPY_PREVIEW_OBSERVED__ === true);
  await page.locator('.application-shell').waitFor();
  await page.waitForFunction(() => !document.body.textContent.includes('در حال دریافت اطلاعات خانه…'));
  await page.evaluate(() => {
    const fetchFixture = window.fetch; window.__assistantTestCalls = [];
    window.fetch = (input, init) => {
      const path = String(input);
      if (/\/assistant\/(report|prepare-action|execute|receipt)/.test(path)) window.__assistantTestCalls.push(path);
      return fetchFixture(input, init);
    };
  });
  return { page, context };
}
async function setTheme(page, theme) {
  await navigate(page, 'settings');
  await page.getByRole('radio', { name: theme === 'dark' ? 'تیره' : 'روشن', exact: true }).click();
  await page.waitForFunction(theme => document.documentElement.dataset.theme === theme, theme);
}
async function appearance(page) {
  const group = page.getByRole('radiogroup', { name: 'انتخاب ظاهر', exact: true });
  await group.scrollIntoViewIfNeeded();
  const controls = await group.getByRole('radio').evaluateAll(nodes => nodes.map(node => {
    const r = node.getBoundingClientRect(), marker = getComputedStyle(node, '::before');
    return { x: r.x, right: r.right, width: r.width, height: r.height, marker: parseFloat(marker.width), checked: node.getAttribute('aria-checked') };
  }));
  assert.equal(controls.length, 3); assert.equal(controls.filter(row => row.checked === 'true').length, 1);
  for (const row of controls) { assert.ok(row.width >= 44 && row.height >= 44); assert.ok(row.marker <= 32); }
  for (let index = 1; index < controls.length; index++) assert.ok(controls[index].right <= controls[index - 1].x + .5, 'radio touch areas overlap');
  assert.equal(await page.locator('.set-theme-pill').count(), 0);
  assert.equal(await group.evaluate(node => getComputedStyle(node).backgroundColor), 'rgba(0, 0, 0, 0)');
}
async function inputBounds(page) {
  return page.locator('.household-assistant textarea').evaluate(node => {
    const r = node.getBoundingClientRect(), sheet = node.closest('.modal-sheet'), s = sheet.getBoundingClientRect();
    const v = visualViewport;
    return { x: r.x, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height, font: parseFloat(getComputedStyle(node).fontSize),
      direction: getComputedStyle(node).direction, focused: document.activeElement === node, sheetTop: s.top, sheetBottom: s.bottom, sheetLeft: s.left, sheetRight: s.right,
      scrollWidth: sheet.scrollWidth, clientWidth: sheet.clientWidth, viewTop: v.offsetTop, viewBottom: v.offsetTop + v.height };
  });
}
function assertInput(row, width) {
  assert.ok(row.font >= 16); assert.equal(row.direction, 'rtl');
  assert.ok(row.x >= -.5 && row.right <= width + .5 && row.sheetLeft >= -.5 && row.sheetRight <= width + .5, JSON.stringify(row));
  assert.ok(row.scrollWidth <= row.clientWidth + 1, JSON.stringify(row));
  assert.ok(row.top >= row.viewTop - .5 && row.bottom <= row.viewBottom + .5, JSON.stringify(row));
  assert.ok(row.top >= row.sheetTop - .5 && row.bottom <= row.sheetBottom + .5, JSON.stringify(row));
}
async function matrix(browser, engine) {
  for (const width of [320, 360, 375, 390, 414, 430, 768, 1024, 1280, 1440]) for (const theme of ['light', 'dark']) {
    const { page, context } = await start(browser, width);
    try {
      await setTheme(page, theme); await appearance(page);
      assert.equal(await page.locator('.floating-access:visible').count(), 0);
      if (width === 390) await shot(page, `${engine}-appearance-${theme}`);
      await navigate(page, 'hub');
      const dock = await page.locator('.floating-access').boundingBox(), shell = await page.locator('.application-shell').boundingBox();
      const offset = await page.locator('.floating-access').evaluate(node => parseFloat(getComputedStyle(node).bottom));
      assert.ok(Math.abs(dock.y + dock.height - shell.y - shell.height + offset) < 1);
      await page.locator('.floating-assistant').click();
      await page.locator('.household-assistant textarea').waitFor(); await frame(page);
      assertInput(await inputBounds(page), width);
      assert.equal(await page.getByText('با ارسال، اطلاعات محدود و مرتبطِ بخش‌های مجاز خانه برای بررسی به DeepSeek فرستاده می‌شود. هیچ تغییری بدون تأیید مشخص تو ثبت نمی‌شود.', { exact: true }).count(), 0);
      await page.locator('.household-assistant textarea').fill('نمونهٔ راست‌به‌چپ ۱۲۳ ABC ' + 'کلمهٔخیلیبلند'.repeat(15));
      assertInput(await inputBounds(page), width);
      await page.locator('.assistant-privacy summary').click();
      assert.equal(await page.locator('.assistant-privacy[open]').count(), 1);
      await page.locator('.household-assistant textarea').focus(); await frame(page);
      if (width === 390) await shot(page, `${engine}-assistant-${theme}`);
      await page.keyboard.press('Escape'); await page.locator('.household-assistant-sheet').waitFor({ state: 'hidden' });
      await frame(page); assert.equal(await page.locator('.floating-assistant').evaluate(n => n === document.activeElement), true);
      assert.deepEqual(await page.evaluate(() => window.__assistantTestCalls), []);
      result.checks.push(`${engine}/${width}/${theme}: separate44px radios, bounded16px RTL input, no intro/inference, privacy and Escape/focus restoration`);
    } finally { await context.close(); }
  }
}
async function viewports(browser, engine) {
  const { page, context } = await start(browser, 390, 844, true);
  try {
    for (const safeBottom of [0, 20, 34]) for (const [height, top] of [[844, 0], [824, 0], [790, 0], [812, 32], [790, 32]]) {
      await page.evaluate(value => document.documentElement.style.setProperty('--safe-bottom', `${value}px`), safeBottom);
      await page.evaluate(({ height, top }) => window.__setTestViewport({ height, offsetTop: top, scale: 1 }), { height, top });
      await frame(page);
      const row = await page.evaluate(() => {
        const dock = document.querySelector('.floating-access'), n = dock.getBoundingClientRect(), controls = dock.querySelector('.floating-access-controls').getBoundingClientRect();
        const root = document.documentElement;
        return { padding: parseFloat(getComputedStyle(dock).paddingBottom), gap: n.bottom - controls.bottom, bottom: n.bottom,
          offset: parseFloat(getComputedStyle(dock).bottom), viewportGap: root.style.getPropertyValue('--app-viewport-bottom-gap') };
      });
      assert.equal(row.padding, 0, JSON.stringify(row)); assert.equal(row.gap, 0, JSON.stringify(row));
      assert.ok(Math.abs(row.bottom + row.offset - height - top) < .5);
      assert.ok(row.offset >= 12);
      if (safeBottom === 34 && height === 844 && top === 0) await shot(page, `${engine}-nav-floating`);
      const scroller = page.locator('.page-visit:not([hidden]) .page-scroll');
      await scroller.evaluate(node => { node.scrollTop = node.scrollHeight; }); await frame(page);
      const content = await scroller.evaluate(node => ({ bottom: node.lastElementChild.getBoundingClientRect().bottom,
        controlsTop: document.querySelector('.floating-quick-zone').getBoundingClientRect().top }));
      assert.ok(content.bottom <= content.controlsTop + 1, JSON.stringify(content));
      result.checks.push(`${engine}/safeBottom${safeBottom}/visualViewport ${height}+${top}: floating bar respects viewport/safe clearance; last content remains reachable`);
    }
    await page.evaluate(() => window.__setTestViewport({ height: 844, offsetTop: 0, scale: 1 }));
    await frame(page); await page.locator('.floating-assistant').click();
    const input = page.locator('.household-assistant textarea'); await input.waitFor(); await input.fill('متن آزمایشی کیبورد');
    assert.equal(await page.locator('.household-assistant-sheet').evaluate(node => parseFloat(getComputedStyle(node).paddingBottom)), 26);
    for (const height of [480, 360, 300, 430, 844]) {
      await page.evaluate(height => window.__setTestViewport({ height, offsetTop: height < 844 ? 24 : 0 }), height);
      await frame(page); assertInput(await inputBounds(page), 390);
      const sheetPadding = await page.locator('.household-assistant-sheet').evaluate(node => parseFloat(getComputedStyle(node).paddingBottom));
      assert.equal(sheetPadding, height === 844 ? 26 : 12, 'assistant safe padding stays independent of floating navigation');
      assert.equal(await input.inputValue(), 'متن آزمایشی کیبورد');
      result.checks.push(`${engine}/keyboard visualViewport${height}: input visible, draft retained`);
      if (height === 360) await shot(page, `${engine}-keyboard360`);
    }
    await page.evaluate(() => window.__setTestViewport({ height: 400, offsetTop: 30, scale: 1.6 }));
    await frame(page);
    assert.equal(await page.evaluate(() => document.documentElement.style.getPropertyValue('--app-viewport-height')), '844px');
    const viewportMeta = await page.locator('meta[name="viewport"]').getAttribute('content');
    assert.ok(!/maximum-scale|user-scalable\s*=\s*no/.test(viewportMeta));
    result.checks.push(`${engine}: pinch zoom allowed and not treated as keyboard`);
    await page.evaluate(() => window.__setTestViewport({ height: 844, offsetTop: 0, scale: 1 }));
    await page.keyboard.press('Escape'); await page.locator('.household-assistant-sheet').waitFor({ state: 'hidden' });
    await page.setViewportSize({ width: 844, height: 390 });
    await page.evaluate(() => window.__setTestViewport({ height: 390, width: 844, offsetTop: 0, scale: 1 }));
    await frame(page);
    assert.ok(await page.locator('.floating-access-controls').evaluate(node => node.getBoundingClientRect().bottom) <= 378);
    await page.locator('.floating-assistant').click(); await frame(page); assertInput(await inputBounds(page), 844);
    result.checks.push(`${engine}: phone landscape input remains bounded`);
  } finally { await context.close(); }
}
async function installedCanvas(browser, engine) {
  for (const mode of ['standalone', 'fullscreen', 'legacy-ios']) {
    const { page, context } = await start(browser, 390, 844, true, mode);
    try {
      await page.evaluate(() => document.documentElement.style.setProperty('--safe-bottom', '34px'));
      for (const [height, top] of [[844, 0], [800, 0], [778, 0], [812, 32], [790, 32]]) {
        await page.evaluate(({ height, top }) => window.__setTestViewport({ height, offsetTop: top, scale: 1 }), { height, top });
        await frame(page);
        const bounds = await page.locator('.floating-access-controls').evaluate(node => ({
          controlsBottom: node.getBoundingClientRect().bottom,
          layoutBottom: document.documentElement.clientHeight,
          shellTop: document.querySelector('.application-shell').getBoundingClientRect().top,
          heightRule: document.documentElement.style.getPropertyValue('--app-viewport-height'),
          offset: parseFloat(getComputedStyle(document.querySelector('.floating-access')).bottom),
        }));
        assert.ok(Math.abs(bounds.controlsBottom + bounds.offset - bounds.layoutBottom) < .5, JSON.stringify(bounds));
         assert.equal(bounds.shellTop, 0); assert.equal(bounds.heightRule, mode === 'legacy-ios' ? '100lvh' : '100dvh');
        result.checks.push(`${engine}/${mode}/visual${height}+${top}: floating nav stays inside installed canvas with explicit clearance`);
        if (mode === 'legacy-ios' && height === 800) await shot(page, `${engine}-installed-canvas`);
      }
      await page.locator('.floating-assistant').click();
      const input = page.locator('.household-assistant textarea');
      await input.waitFor(); await input.fill('متن آزمایشی اجرای نصب‌شده');
      for (const height of [480, 360, 300, 430, 800]) {
        await page.evaluate(height => window.__setTestViewport({ height, offsetTop: height < 800 ? 24 : 0, scale: 1 }), height);
        await frame(page); assertInput(await inputBounds(page), 390);
        assert.equal(await input.inputValue(), 'متن آزمایشی اجرای نصب‌شده');
        result.checks.push(`${engine}/${mode}/keyboard${height}: visual viewport keeps focused input visible`);
      }
      await page.keyboard.press('Escape'); await page.locator('.household-assistant-sheet').waitFor({ state: 'hidden' });
      await page.locator('.floating-assistant').waitFor(); await frame(page);
      assert.ok(await page.locator('.floating-access-controls').evaluate(node => node.getBoundingClientRect().bottom) <= 810);
      result.checks.push(`${engine}/${mode}: closing keyboard restores full installed canvas`);
      await page.setViewportSize({ width: 844, height: 390 });
      await page.evaluate(() => window.__setTestViewport({ height: 346, width: 844, offsetTop: 0, scale: 1 }));
      await frame(page);
      assert.ok(await page.locator('.floating-access-controls').evaluate(node => node.getBoundingClientRect().bottom) <= 356);
      assert.deepEqual(await page.evaluate(() => window.__assistantTestCalls), []);
      result.checks.push(`${engine}/${mode}: landscape fills installed canvas with no inference`);
    } finally { await context.close(); }
  }
}
try {
  for (const [engine, type, options] of [['chromium', chromium, { channel: 'msedge' }], ['webkit', webkit, {}]]) {
    let browser;
    try { browser = await type.launch({ headless: true, ...options }); }
    catch (error) {
      if (engine === 'webkit' && /Executable doesn't exist/.test(error.message)) {
        result.unavailableEngines.push({ engine, reason: error.message.split('\n')[0] });
        console.warn('WebKit binary unavailable; this result does not verify Safari or a physical phone.');
        continue;
      }
      throw error;
    }
    result.engines.push(engine);
    try { await matrix(browser, engine); await viewports(browser, engine); await installedCanvas(browser, engine); } finally { await browser.close(); }
  }
  assert.deepEqual(result.errors, []); assert.deepEqual(result.externalRequests, []);
  result.passed = true;
  console.log(JSON.stringify({ passed: true, buildId: build.buildId, checks: result.checks.length, engines: result.engines, unavailableEngines: result.unavailableEngines.map(row => row.engine), screenshots: result.screenshots.length }));
} catch (error) { result.failure = error.stack; throw error; }
finally { await writeFile(resolve(output, 'mobile-insets-assistant-result.json'), JSON.stringify(result, null, 2)); }
