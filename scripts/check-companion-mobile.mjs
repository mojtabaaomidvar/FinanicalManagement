import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const evidence = { checks: [], errors: [], externalRequests: [], physicalPhone: false, productionWrites: 0 };
const origin = `http://127.0.0.1:${Number(process.env.KY038_TEST_PORT || 5738)}`;
const browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--enable-unsafe-swiftshader'] });
try {
  for (const width of [390, 430, 1440]) {
    const context = await browser.newContext({ viewport: { width, height: width > 700 ? 1000 : 844 },
      deviceScaleFactor: width < 700 ? 3 : 1, isMobile: width < 700, hasTouch: width < 700 });
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin === origin || ['data:', 'blob:'].includes(url.protocol)) return route.continue();
      evidence.externalRequests.push(url.origin + url.pathname); return route.abort();
    });
    const page = await context.newPage();
    page.on('pageerror', error => evidence.errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') evidence.errors.push(message.text()); });
    await page.goto(origin);
    evidence.buildId = await page.locator('meta[name="khaneyar-test-build"]').getAttribute('content');
    await page.waitForFunction(() => window.__COPY_PREVIEW_OBSERVED__ === true && document.querySelector('[data-companion-ready="true"]'));
    const measured = await page.evaluate(width => {
      const root = document.querySelector('.companion-launcher'), runtime = root.__companionRuntime;
      const check = (condition, message) => { if (!condition) throw new Error(message); };
      const drawPixelRatio = runtime.renderer.getPixelRatio();
      check(drawPixelRatio === (width < 700 ? 1.25 : 1), `Unexpected draw DPR at ${width}px: ${drawPixelRatio}`);
      check(runtime.quality.fps === 24, `Unexpected low-mode FPS: ${runtime.quality.fps}`);
      const camera = runtime.camera.position;
      check(Math.abs(camera.x) < .002 && camera.z > .5, `Camera is not screen-facing: ${camera.toArray()}`);
      const automatic = runtime.updateRendering;
      runtime.updateRendering = function () { cancelAnimationFrame(this.frame); this.frame = 0; this.lastFrame = 0; };
      runtime.updateRendering();
      let contact;
      runtime.addEventListener('core-effect', event => { if (event.detail.id === 'tap') contact = event.detail; }, { once: true });
      try {
        const launcher = root.getBoundingClientRect(), nav = document.querySelector('.floating-navigation').getBoundingClientRect();
        check(launcher.left >= 0 && launcher.right <= innerWidth && launcher.bottom <= nav.top, 'Launcher overlaps navigation or viewport');
        if (width < 700) check(Math.round(launcher.width) === 84 && Math.round(launcher.height) === 84, `Mobile launcher size ${launcher.width}x${launcher.height}`);
        check(runtime.playMotion('tap'), 'Tap did not start');
        for (let i = 0; i < 110; i++) runtime.step(1 / 60);
        check(contact?.time === 1.8 && runtime.inspect().motionTime >= 1.8, 'Contact timing differs');
        let errorPx = null;
        if (width < 700) {
          check(!runtime.glass.visible, 'Mobile glass visible');
          const point = runtime.screenTapProjection(), impact = runtime.screenTapProjection(runtime.impact);
          const effect = document.querySelector('.companion-screen-ripple');
          errorPx = Math.hypot(point.x - impact.x, point.y - impact.y);
          check(errorPx < 2, `Contact projection error ${errorPx}`);
          check(effect.classList.contains('is-active'), 'Mobile ripple not shown');
          check(Math.hypot(parseFloat(effect.style.left) - point.x, parseFloat(effect.style.top) - point.y) < 2, 'Ripple not on knuckle');
          check(getComputedStyle(effect).pointerEvents === 'none', 'Ripple consumes input');
          runtime.handleScreenTouch({ clientX: 0, clientY: 0 });
          check(runtime.afterMotion === 'attention' && !effect.classList.contains('is-active'), 'Touch did not immediately clear post-contact effect');
          for (let i = 0; i < 600 && runtime.motionId === 'tap'; i++) runtime.step(1 / 60);
          check(runtime.motionId === 'attention', 'Post-contact recovery omitted attention');
          runtime.switchMotion('idle', true); runtime.playMotion('tap'); runtime.step(.4);
          runtime.handleScreenTouch({ clientX: 0, clientY: 0 });
          check(runtime.active.getEffectiveTimeScale() < 0, 'Pre-contact touch did not reverse');
          for (let i = 0; i < 300 && runtime.motionId === 'tap'; i++) runtime.step(1 / 60);
          check(runtime.motionId === 'attention', 'Reverse did not reach attention');
        } else check(runtime.glass.visible && runtime.ripple.mesh.visible, 'Desktop glass/ripple missing');
        runtime.switchMotion('idle', true);
        runtime.dispatch({ type: 'application.background' });
        check(!runtime.canRender() && runtime.frame === 0, 'Background keeps rendering');
        runtime.dispatch({ type: 'application.foreground' });
        check(runtime.canRender(), 'Foreground did not restore rendering');
        runtime.setAnimationsEnabled(false);
        check(runtime.canRender() && !runtime.canAnimate() && runtime.frame === 0, 'Animation off hides static surface or keeps animating');
        runtime.setAnimationsEnabled(true);
        return { width, drawPixelRatio, stageWidth: launcher.width, drawingWidth: runtime.canvas.width,
          contactSeconds: contact.time, contactErrorPx: errorPx, navClearance: nav.top - launcher.bottom };
      } finally { runtime.updateRendering = automatic; runtime.updateRendering(); }
    }, width);
    evidence.checks.push(measured);
    // Real host focus and visibility changes, using only disposable preview DOM/data.
    await page.evaluate(() => {
      const input = document.createElement('input'); input.id = 'companion-input-probe'; input.type = 'text';
      input.style.cssText = 'position:fixed;top:0;left:0;z-index:20000'; document.body.append(input); input.focus();
    });
    await page.waitForFunction(() => document.querySelector('.companion-launcher').hidden);
    assert.equal(await page.evaluate(() => document.querySelector('.companion-launcher').__companionRuntime.inspect().context.criticalInteraction), true);
    await page.evaluate(() => { document.querySelector('#companion-input-probe').blur(); document.querySelector('#companion-input-probe').remove(); });
    await page.waitForFunction(() => !document.querySelector('.companion-launcher').hidden);
    await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, value: true }); document.dispatchEvent(new Event('visibilitychange')); });
    await page.waitForFunction(() => document.querySelector('.companion-launcher').hidden);
    await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, value: false }); document.dispatchEvent(new Event('visibilitychange')); });
    await page.waitForFunction(() => !document.querySelector('.companion-launcher').hidden);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.waitForFunction(() => document.querySelector('.companion-launcher').__companionRuntime.inspect().context.reducedMotion);
    const reduced = await page.evaluate(() => {
      const runtime = document.querySelector('.companion-launcher').__companionRuntime;
      const visible = runtime.canRender(), animating = runtime.canAnimate(); runtime.playMotion('tap');
      return { visible, animating, motion: runtime.motionId, effect: document.querySelector('.companion-screen-ripple').className,
        frame: runtime.frame };
    });
    assert.equal(reduced.visible, true); assert.equal(reduced.animating, false); assert.equal(reduced.frame, 0);
    if (width < 700) { assert.equal(reduced.motion, 'idle'); assert.match(reduced.effect, /is-static/); }
    await page.screenshot({ path: `.local-test/companion/verified-${width}.png` });
    evidence.checks.push(`${width}px real host input/background/resume and reduced motion static pose pass`);
    await context.close();
  }
  evidence.passed = evidence.errors.length === 0 && evidence.externalRequests.length === 0;
} catch (error) { evidence.passed = false; evidence.failure = error.stack; }
finally { await browser.close(); await writeFile('.local-test/companion/mobile.json', JSON.stringify(evidence, null, 2)); }
console.log(JSON.stringify(evidence, null, 2));
if (!evidence.passed) process.exitCode = 1;
