import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const preview = resolve(process.env.KHANEHYAR_DESIGN_PREVIEW_OUTPUT || '../preview');
const output = resolve(process.env.KHANEHYAR_PULL_ROBOT_OUTPUT || '../checks');
const build = JSON.parse(await readFile(resolve(preview, 'build.json'), 'utf8'));
await mkdir(output, { recursive: true });
const result = { buildId: build.buildId, checks: [], geometry: [], errors: [], externalRequests: [], screenshots: [] };
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const frame = page => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
async function navigate(page, route) {
  await page.evaluate(route => window.dispatchEvent(new CustomEvent('copy-workbench:navigate', { detail: { route } })), route);
  await page.locator(`.page-visit[data-route="${route}"]:not([hidden])`).waitFor();
  await frame(page);
}
async function start(width, height, motion = 'reduce') {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: true, reducedMotion: motion, offline: true });
  context.on('request', request => { if (/^https?:/.test(request.url())) result.externalRequests.push(request.url()); });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  page.on('pageerror', error => result.errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') result.errors.push(message.text()); });
  await page.goto(process.env.KHANEHYAR_PULL_ROBOT_URL || pathToFileURL(build.path).href);
  await page.waitForFunction(() => window.__COPY_PREVIEW_OBSERVED__ === true);
  await page.evaluate(() => document.fonts.ready);
  return { page, context };
}
async function gesture(page, type, dy = 0, dx = 0, options = {}) {
  return page.evaluate(({ type, dy, dx, options }) => {
    const scroll = document.querySelector('.notifications-page .page-scroll');
    const target = options.button ? scroll.querySelector('button') : scroll.querySelector('.notifications-note');
    const point = new Touch({ identifier: 901, target, clientX: 140 + dx, clientY: 140 + dy });
    const extra = new Touch({ identifier: 902, target, clientX: 190, clientY: 140 + dy });
    const touches = type === 'touchend' || type === 'touchcancel' ? [] : options.multi ? [point, extra] : [point];
    const event = new TouchEvent(type, { bubbles: true, cancelable: options.cancelable !== false, touches, changedTouches: [point] });
    if (type === 'touchend') window.__pullReleasedAt = performance.now();
    target.dispatchEvent(event);
    const row = scroll.querySelector('[data-pull-refresh-indicator]');
    const surface = scroll.querySelector('.page-pull-surface');
    const visual = row.querySelector('button');
    const overview = scroll.querySelector('.notifications-overview');
    return { prevented: event.defaultPrevented, state: row.dataset.pulling ?? null, holding: row.dataset.holding ?? null, refreshing: row.dataset.refreshing ?? null,
      travel: new DOMMatrixReadOnly(getComputedStyle(surface).transform).m42,
      progress: new DOMMatrixReadOnly(getComputedStyle(row.querySelector('[data-pull-refresh-progress]')).transform).m11,
      opacity: Number(getComputedStyle(visual).opacity), transition: getComputedStyle(surface).transitionProperty,
      gap: overview ? overview.getBoundingClientRect().top - visual.getBoundingClientRect().bottom : null,
      requests: window.__pullRequests?.length ?? 0, haptics: [...(window.__haptics ?? [])] };
  }, { type, dy, dx, options });
}
async function idle(page) {
  await page.waitForFunction(() => !document.querySelector('.notifications-page [data-settling], .notifications-page [data-holding], .notifications-page [data-refreshing]'));
  await frame(page);
}
async function screenshot(page, name) {
  const path = resolve(output, `${name}.png`);
  await page.screenshot({ path, animations: 'disabled' });
  result.screenshots.push(path);
}
try {
  {
    const { page, context } = await start(390, 844, 'no-preference');
    await navigate(page, 'notifications');
    await page.waitForFunction(() => !document.querySelector('.notifications-refresh-action').disabled);
    await page.evaluate(() => {
      const original = window.fetch.bind(window);
      window.__pullRequests = [];
      window.__pullRequestTimes = [];
      window.__haptics = [];
      Object.defineProperty(navigator, 'vibrate', { configurable: true, value: duration => { window.__haptics.push(duration); return true; } });
      window.__holdPull = false;
      window.__pendingPull = [];
      window.__releasePull = () => { window.__holdPull = false; window.__pendingPull.splice(0).forEach(release => release()); };
      window.fetch = async (input, init) => {
        const url = input instanceof Request ? input.url : String(input);
        if (url.includes('/api/v1/') && !url.includes('/api/v1/household/changes')) {
          window.__pullRequests.push(url);
          window.__pullRequestTimes.push(performance.now());
          if (window.__holdPull) await new Promise(release => window.__pendingPull.push(release));
        }
        return original(input, init);
      };
    });
    await gesture(page, 'touchstart');
    const half = await gesture(page, 'touchmove', 34);
    const more = await gesture(page, 'touchmove', 51);
    assert.equal(half.prevented, true);
    assert.equal(half.travel, 34); assert.equal(more.travel, 51);
    assert.ok(more.progress > half.progress && more.opacity > half.opacity);
    assert.equal(more.transition, 'none'); assert.equal(more.requests, 0);
    assert.ok(more.gap >= 7.5, JSON.stringify(more));
    await screenshot(page, 'pull-progress');
    await gesture(page, 'touchend', 51); await idle(page);
    result.checks.push('gesture: continuous finger-matched translation/opacity/progress, no easing while held, content never overlaps indicator, short release cancels');

    for (const [name, dx, dy, options] of [['horizontal', 60, 15, {}], ['multi-touch', 0, 90, { multi: true }],
      ['uncancelable', 0, 90, { cancelable: false }], ['interactive control', 0, 90, { button: true }]]) {
      await gesture(page, 'touchstart', 0, 0, options);
      const move = await gesture(page, 'touchmove', dy, dx, options);
      assert.equal(move.prevented, false, name); assert.equal(move.state, null, name);
      await gesture(page, 'touchend', dy, dx, options); await idle(page);
    }
    await page.evaluate(() => {
      const scroll = document.querySelector('.notifications-page .page-scroll');
      const filler = document.createElement('div'); filler.id = 'pull-check-filler'; filler.style.height = '1200px';
      scroll.append(filler); scroll.scrollTop = 30;
    });
    const scrolled = await page.locator('.notifications-page .page-scroll').evaluate(node => node.scrollTop);
    assert.ok(scrolled > 1);
    await gesture(page, 'touchstart');
    assert.equal((await gesture(page, 'touchmove', 90)).prevented, false);
    await gesture(page, 'touchend', 90); await idle(page);
    await page.evaluate(() => { document.getElementById('pull-check-filler').remove(); document.querySelector('.notifications-page .page-scroll').scrollTop = 0; });
    for (const ending of ['reverse', 'cancel']) {
      await gesture(page, 'touchstart');
      assert.equal((await gesture(page, 'touchmove', 80)).state, 'ready');
      if (ending === 'reverse') {
        assert.notEqual((await gesture(page, 'touchmove', 4)).state, 'ready');
        await gesture(page, 'touchend', 4);
      } else await gesture(page, 'touchcancel', 80);
      await idle(page);
    }
    const noRefreshRequests = await page.evaluate(() => window.__pullRequests);
    assert.equal(noRefreshRequests.length, 0, JSON.stringify(noRefreshRequests));
    result.checks.push('gesture: horizontal/multi-touch/uncancelable/control/scrolled/cancel/reverse paths never refresh');

    await page.evaluate(() => { window.__holdPull = true; });
    await gesture(page, 'touchstart');
    const hapticsBefore = await page.evaluate(() => window.__haptics.length);
    const ready = await gesture(page, 'touchmove', 68);
    assert.equal(ready.state, 'ready'); assert.equal(ready.requests, 0);
    await gesture(page, 'touchmove', 64); await gesture(page, 'touchmove', 90); await gesture(page, 'touchmove', 80);
    assert.equal(await page.evaluate(() => window.__haptics.length), hapticsBefore + 1);
    assert.equal(await page.evaluate(() => window.__haptics.at(-1)), 12);
    assert.equal(await page.locator('.notifications-refresh-label').isVisible(), true);
    assert.equal(await page.locator('.notifications-refresh-action').innerText(), 'تازه‌سازی…');
    assert.equal(await page.locator('.notifications-refresh-ready').count(), 0);
    assert.equal(await page.locator('.notifications-refresh-icon use').getAttribute('href'), '#i-refresh');
    await screenshot(page, 'pull-ready');
    const held = await gesture(page, 'touchend', 80);
    const releasedAt = await page.evaluate(() => window.__pullReleasedAt);
    assert.equal(held.holding, 'true'); assert.equal(held.refreshing, null); assert.equal(held.requests, 0);
    assert.equal(await page.locator('.notifications-refresh-action').innerText(), 'تازه‌سازی…');
    assert.ok(Math.abs(held.travel - 70.4) < .01); assert.equal(held.opacity, 1);
    await gesture(page, 'touchstart'); await gesture(page, 'touchmove', 100); await gesture(page, 'touchend', 100);
    await screenshot(page, 'pull-released-hold');
    await page.waitForFunction(() => window.__pullRequests.length > 0);
    const delay = await page.evaluate(releasedAt => window.__pullRequestTimes[0] - releasedAt, releasedAt);
    assert.ok(delay >= 390 && delay < 2000, `release-to-request delay: ${delay}ms`);
    result.releaseDelayMs = delay;
    const firstBatch = await page.evaluate(() => [...window.__pullRequests]);
    await gesture(page, 'touchstart'); await gesture(page, 'touchmove', 100); await gesture(page, 'touchend', 100);
    const repeated = await page.evaluate(() => [...window.__pullRequests]);
    for (const url of new Set(firstBatch)) assert.equal(repeated.filter(value => value === url).length, firstBatch.filter(value => value === url).length, url);
    assert.equal(await page.locator('[data-refreshing]').count(), 1);
    assert.equal(await page.locator('.notifications-refresh-action').innerText(), 'تازه‌سازی…');
    await screenshot(page, 'pull-loading');
    await page.evaluate(() => window.__releasePull()); await idle(page);
    await page.waitForFunction(() => !document.querySelector('.notifications-refresh-action').disabled);
    const once = await page.evaluate(() => window.__pullRequests.length);
    await page.locator('.notifications-refresh-action').focus(); await frame(page);
    assert.ok((await page.locator('.notifications-refresh-action').boundingBox()).height >= 44);
    await page.keyboard.press('Enter');
    await page.waitForFunction(before => window.__pullRequests.length > before, once);
    result.checks.push('gesture: one12ms threshold haptic despite oscillation, released pose holds400ms, pending/holding locks duplicates, completion resets, keyboard Enter remains available');
    await navigate(page, 'hub');
    assert.equal(await page.locator('.page-visit[data-route="hub"] .page-pull-surface').count(), 0);
    await context.close();
  }

  for (const [width, height] of [[320, 844], [390, 844], [768, 1024], [1440, 900], [844, 390]]) for (const theme of ['light', 'dark']) {
    const { page, context } = await start(width, height);
    await navigate(page, 'settings');
    await page.getByRole('radio', { name: theme === 'dark' ? 'تیره' : 'روشن', exact: true }).click();
    await navigate(page, 'hub');
    const geometry = await page.evaluate(() => {
      const rect = selector => document.querySelector(selector).getBoundingClientRect().toJSON();
      const nav = document.querySelector('.floating-navigation'), style = getComputedStyle(nav);
      return { nav: rect('.floating-navigation'), assistant: rect('.floating-assistant'), robotIcon: rect('.navigation-robot'), add: rect('.floating-quick-add'),
        shell: rect('.application-shell'), controls: rect('.floating-access-controls'),
        overflow: document.documentElement.scrollWidth > innerWidth + 1,
        filter: style.backdropFilter || style.webkitBackdropFilter, background: style.backgroundColor,
        direction: style.direction, motion: getComputedStyle(document.querySelector('.navigation-robot-eyes')).animationName,
        labels: [...nav.querySelectorAll('button')].map(node => ({ text: node.textContent, box: node.getBoundingClientRect().toJSON() })),
        assistantBackground: getComputedStyle(document.querySelector('.floating-assistant')).backgroundColor,
        assistantImage: getComputedStyle(document.querySelector('.floating-assistant')).backgroundImage,
        assistantBorder: getComputedStyle(document.querySelector('.floating-assistant')).borderWidth,
        assistantShadow: getComputedStyle(document.querySelector('.floating-assistant')).boxShadow,
        robotName: document.querySelector('.floating-assistant').getAttribute('aria-label'),
        robotText: document.querySelector('.floating-assistant').textContent.trim() };
    });
    assert.equal(geometry.overflow, false); assert.equal(geometry.direction, 'rtl');
    assert.equal(geometry.nav.height, 80); assert.equal(geometry.nav.width, geometry.controls.width);
    assert.ok(geometry.assistant.bottom <= geometry.nav.top - 11.5);
    assert.equal(geometry.assistant.bottom, geometry.add.bottom);
    assert.ok(geometry.assistant.right < geometry.add.left);
    assert.equal(geometry.assistant.left, geometry.nav.left);
    assert.equal(geometry.add.right, geometry.nav.right);
    assert.ok(geometry.assistant.width >= 48 && geometry.assistant.height >= 48);
    assert.equal(geometry.robotIcon.width, 64); assert.equal(geometry.robotIcon.height, 64);
    assert.ok(Math.abs(geometry.assistant.width - geometry.labels[2].box.width) < .1);
    assert.equal(geometry.assistantBackground, 'rgba(0, 0, 0, 0)');
    assert.equal(geometry.assistantImage, 'none'); assert.equal(geometry.assistantBorder, '0px'); assert.equal(geometry.assistantShadow, 'none');
    assert.ok(geometry.robotIcon.left >= geometry.assistant.left && geometry.robotIcon.right <= geometry.assistant.right);
    assert.ok(geometry.add.width >= 48 && geometry.add.height >= 48);
    assert.equal(geometry.robotText, ''); assert.match(geometry.robotName, /دستیار/);
    assert.match(geometry.filter, /blur\(10px\)/); assert.doesNotMatch(geometry.filter, /contrast|brightness/);
    assert.equal(geometry.motion, 'none');
    assert.ok(geometry.labels.every(({ box }) => box.height >= 44 && box.width >= 44));
    assert.equal(geometry.labels.length, 3);
    assert.ok(geometry.controls.bottom <= geometry.shell.bottom - 11.5);
    await page.getByRole('button', { name: 'افزودن سریع', exact: true }).click();
    await page.locator('.quick-add-menu.is-open').waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('.floating-quick-add').evaluate(node => node === document.activeElement), true);
    await page.getByRole('button', { name: 'بازکردن دستیار خانه‌یار', exact: true }).click();
    await page.waitForFunction(() => Boolean(document.querySelector('.modal-overlay, dialog[open]')));
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('.modal-overlay, dialog[open]'));
    await navigate(page, 'notifications');
    await page.waitForFunction(() => !document.querySelector('.notifications-refresh-action').disabled);
    await page.locator('.notifications-page .page-scroll').evaluate(node => { node.scrollTop = 0; });
    await gesture(page, 'touchstart');
    const pull = await gesture(page, 'touchmove', 68);
    assert.equal(pull.state, 'ready'); assert.equal(pull.travel, 68);
    assert.ok(pull.gap >= 7.5, JSON.stringify(pull));
    await gesture(page, 'touchcancel', 68); await idle(page);
    if (width === 390) { await navigate(page, 'hub'); await screenshot(page, `home-${theme}`); }
    result.geometry.push({ width, height, theme, ...geometry });
    result.checks.push(`${width}x${height}/${theme}: RTL glass/full nav, unframed64px robot in notification-width lane/right add above, no overflow/occlusion, quick menu Escape, assistant opens, reduced motion and pull spacing`);
    await context.close();
  }
  for (const width of [320, 390, 1440]) {
    const { page, context } = await start(width, 844, 'no-preference');
    assert.equal(await page.locator('.navigation-robot-eyes').evaluate(node => getComputedStyle(node).animationName), 'navigation-robot-blink');
    const samples = [];
    for (const seconds of [0, .96, 1.92, 2.5, 3.12, 4.32, 4.8]) {
      samples.push(await page.locator('.floating-assistant').evaluate((button, seconds) => {
        const robot = button.querySelector('.navigation-robot');
        for (const node of button.querySelectorAll('.navigation-robot-track, .navigation-robot [class]')) {
          for (const animation of node.getAnimations()) { animation.pause(); animation.currentTime = seconds * 1000; }
        }
        const outer = button.getBoundingClientRect(), icon = robot.getBoundingClientRect();
        const limbs = [...robot.querySelectorAll('.navigation-robot-walk, .navigation-robot-leg')].map(node => node.getBoundingClientRect().toJSON());
        return { seconds, button: outer.toJSON(), icon: icon.toJSON(), limbs,
          translation: new DOMMatrixReadOnly(getComputedStyle(button.querySelector('.navigation-robot-track')).transform).m41,
          leg: getComputedStyle(robot.querySelector('.navigation-robot-leg')).transform,
          gradientCount: robot.querySelectorAll('linearGradient, radialGradient').length };
      }, seconds));
    }
    const travel = samples[0].button.width - samples[0].icon.width;
    assert.ok(travel > 20);
    assert.ok(Math.abs(Math.max(...samples.map(sample => sample.translation)) - travel) < .1);
    assert.ok(Math.abs(Math.min(...samples.map(sample => sample.translation))) < .1);
    assert.ok(new Set(samples.map(sample => sample.leg)).size > 1);
    for (const sample of samples) {
      assert.equal(sample.gradientCount, 3);
      assert.equal(sample.button.x, samples[0].button.x); assert.equal(sample.button.y, samples[0].button.y);
      assert.equal(sample.button.width, samples[0].button.width);
      for (const limb of sample.limbs) assert.ok(limb.left >= sample.button.left && limb.right <= sample.button.right && limb.top >= sample.button.top && limb.bottom <= sample.button.bottom, JSON.stringify(sample));
    }
    result.robotSamples ??= [];
    result.robotSamples.push({ width, travel, samples });
    result.checks.push(`robot/${width}: mascot and shadow cross full notification-width lane, fixed hit region, no clipping, three shaded gradients, ends at rest`);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    assert.equal(await page.locator('.navigation-robot-eyes').evaluate(node => getComputedStyle(node).animationName), 'none');
    for (const selector of ['.navigation-robot-track', '.navigation-robot-walk', '.navigation-robot-leg', '.navigation-robot-sculpture']) {
      assert.equal(await page.locator(selector).first().evaluate(node => getComputedStyle(node).animationName), 'none');
    }
    result.checks.push(`robot/${width}: sculpted64px artwork, blink/track/legs/body all stop under reduced motion`);
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }] });
    assert.equal(await page.evaluate(() => matchMedia('(prefers-reduced-transparency: reduce)').matches), true);
    await frame(page);
    assert.equal(await page.locator('.floating-navigation').evaluate(node => getComputedStyle(node).backdropFilter), 'none');
    assert.match(await page.locator('.floating-navigation').evaluate(node => getComputedStyle(node).backgroundColor), /^rgb\(/);
    assert.equal(await page.locator('.floating-assistant').evaluate(node => getComputedStyle(node).backgroundColor), 'rgba(0, 0, 0, 0)');
    result.checks.push('accessibility: reduced transparency selects opaque fallback and disables backdrop filtering');
    await context.close();
  }
  {
    const { page, context } = await start(390, 844);
    await navigate(page, 'notifications');
    await page.waitForFunction(() => !document.querySelector('.notifications-refresh-action').disabled);
    await page.evaluate(() => {
      const original = window.fetch.bind(window); window.__pullRequests = [];
      window.fetch = (input, init) => {
        const url = input instanceof Request ? input.url : String(input);
        if (url.includes('/api/v1/') && !url.includes('/household/changes')) window.__pullRequests.push(url);
        return original(input, init);
      };
    });
    await gesture(page, 'touchstart'); await gesture(page, 'touchmove', 85); await gesture(page, 'touchend', 85);
    assert.equal(await page.locator('[data-holding]').count(), 1);
    await navigate(page, 'hub');
    assert.equal(await page.locator('[data-holding]').count(), 0);
    const navigationRequests = await page.evaluate(() => [...window.__pullRequests]);
    await page.evaluate(() => new Promise(done => setTimeout(done, 500)));
    assert.deepEqual(await page.evaluate(() => window.__pullRequests), navigationRequests, 'only the hub navigation may fetch; the deferred notification refresh must be cancelled');
    await navigate(page, 'notifications'); await idle(page);
    result.checks.push('lifecycle: navigating away during400ms hold cancels deferred refresh and clears pose');
    for (const mode of ['absent', 'false', 'throws']) {
      await page.evaluate(mode => {
        Object.defineProperty(navigator, 'vibrate', { configurable: true, value: mode === 'absent' ? undefined : () => {
          if (mode === 'throws') throw new Error('Vibration unavailable'); return false;
        } });
        window.__pullRequests.length = 0;
      }, mode);
      await gesture(page, 'touchstart'); await gesture(page, 'touchmove', 68); await gesture(page, 'touchend', 68);
      await page.waitForFunction(() => window.__pullRequests.length > 0); await idle(page);
      await page.waitForFunction(() => !document.querySelector('.notifications-refresh-action').disabled);
      result.checks.push(`haptic fallback/${mode}: same deferred refresh succeeds without vibration`);
    }
    await page.evaluate(() => { window.__pullRequests.length = 0; });
    await gesture(page, 'touchstart'); await gesture(page, 'touchmove', 68); await gesture(page, 'touchend', 68);
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: true });
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.evaluate(() => new Promise(done => setTimeout(done, 500)));
    assert.equal(await page.evaluate(() => window.__pullRequests.length), 0);
    assert.equal(await page.locator('[data-holding]').count(), 0);
    result.checks.push('lifecycle: hiding document during released hold cancels the timer and never fetches');
    await context.close();
  }
  {
    const { page, context } = await start(390, 844, 'no-preference');
    await navigate(page, 'notifications');
    await page.waitForFunction(() => !document.querySelector('.notifications-refresh-action').disabled);
    const startY = await page.locator('.notifications-note').first().evaluate(node => Math.round(node.getBoundingClientRect().top + 5));
    const cdp = await context.newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 140, y: startY }] });
    for (const dy of [8, 16, 32, 50, 68, 84]) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 140, y: startY + dy }] });
    assert.equal(await page.locator('[data-pull-refresh-indicator]').getAttribute('data-pulling'), 'ready');
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await idle(page);
    result.checks.push('trusted browser touch: native input reaches ready, release completes and clears the gesture');
    await page.waitForFunction(() => !document.querySelector('.notifications-refresh-action').disabled);
    await page.evaluate(() => {
      const original = window.fetch.bind(window);
      window.fetch = (input, init) => {
        const url = input instanceof Request ? input.url : String(input);
        if (url.includes('/api/v1/') && !url.includes('/household/changes')) return Promise.reject(new TypeError('Preview failure check'));
        return original(input, init);
      };
    });
    await gesture(page, 'touchstart'); await gesture(page, 'touchmove', 80); await gesture(page, 'touchend', 80);
    await idle(page);
    await page.locator('.notifications-error').waitFor();
    assert.equal(await page.locator('[data-pull-refresh-indicator]').getAttribute('data-refreshing'), null);
    result.checks.push('refresh failure: existing retry feedback remains, pending indicator and translation always clear');
    await context.close();
  }
  assert.deepEqual(result.errors, []); assert.deepEqual(result.externalRequests, []);
  result.passed = true;
} catch (error) {
  result.passed = false; result.failure = String(error.stack || error); process.exitCode = 1;
} finally {
  await browser.close();
  await writeFile(resolve(output, 'pull-robot-glass.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ passed: result.passed, checks: result.checks.length, failure: result.failure, report: resolve(output, 'pull-robot-glass.json') }, null, 2));
}
