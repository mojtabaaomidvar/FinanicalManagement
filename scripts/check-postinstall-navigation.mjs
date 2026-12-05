import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const output = resolve('.local-test/postinstall/spotlight');
const build = JSON.parse(await readFile(resolve(output, 'build.json'), 'utf8'));
const result = { buildId: build.buildId, checks: [], images: [], errors: [], consoleErrors: [], externalRequests: [] };
const browser = await chromium.launch({ channel: 'msedge', headless: true });
async function load(width, height, theme, touch = true, motion = 'reduce') {
  const context = await browser.newContext({ viewport: { width, height }, offline: true, hasTouch: touch, isMobile: touch, reducedMotion: motion });
  context.on('request', r => { if (/^https?:/.test(r.url())) result.externalRequests.push(r.url()); });
  const page = await context.newPage(); page.setDefaultTimeout(12000);
  page.on('pageerror', e => result.errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') result.consoleErrors.push(m.text()); });
  await page.goto(pathToFileURL(build.path).href);
  await page.waitForFunction(() => window.__COPY_PREVIEW_OBSERVED__ === true);
  await page.locator('.application-shell').waitFor();
  await page.waitForFunction(() => !document.body.textContent.includes('در حال دریافت اطلاعات خانه…'));
  await page.getByRole('button', { name: 'پروفایل و تنظیمات', exact: true }).click();
  await page.getByRole('radio', { name: theme === 'dark' ? 'تیره' : 'روشن', exact: true }).click();
  await page.waitForFunction(theme => document.documentElement.dataset.theme === theme, theme);
  await go(page, 'hub');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), theme);
  return { page, context };
}
async function paint(page, name) {
  const path = resolve(output, name + '.png'); await page.screenshot({ path, animations: 'disabled' }); result.images.push(path);
}
async function current(page, route) { await page.locator(`.page-visit[data-route="${route}"]:not([hidden])`).waitFor(); }
async function go(page, route) {
  await page.evaluate(route => window.dispatchEvent(new CustomEvent('copy-workbench:navigate', { detail: { route } })), route);
  await current(page, route);
}
async function beam(page, activeIndex, width, checkReduced = true) {
  const data = await page.locator('.floating-navigation').evaluate(nav => {
    const cone = nav.querySelector('.navigation-spotlight'), b = cone.getBoundingClientRect(), s = getComputedStyle(cone);
    return { direction: getComputedStyle(nav).direction, width: document.documentElement.scrollWidth, cone: { center: b.x + b.width / 2, opacity: s.opacity, duration: s.transitionDuration, clip: s.clipPath, image: s.backgroundImage },
      buttons: [...nav.querySelectorAll('button')].map(n => { const r = n.getBoundingClientRect(); return { x: r.x, center: r.x + r.width / 2, width: r.width, height: r.height, current: n.getAttribute('aria-current'), marker: getComputedStyle(n, '::after').content }; }) };
  });
  assert.equal(data.direction, 'rtl'); assert.ok(data.width <= width + 1);
  assert.equal(data.buttons.length, 3); assert.equal(data.buttons.filter(b => b.current).length, 1);
  assert.ok(data.buttons[activeIndex].current); assert.notEqual(data.buttons[activeIndex].marker, 'none');
  assert.equal(data.cone.opacity, '1'); assert.match(data.cone.clip, /polygon/); assert.match(data.cone.image, /linear-gradient/);
  assert.ok(Math.abs(data.cone.center - data.buttons[activeIndex].center) < 1, JSON.stringify(data));
  for (const b of data.buttons) { assert.ok(b.width >= 44); assert.ok(b.height >= 44); }
  if (checkReduced) assert.equal(data.cone.duration, '0s');
}
try {
  for (const width of [320, 360, 375, 390, 414, 430, 768, 1024, 1280, 1440]) for (const theme of ['light', 'dark']) {
    const { page, context } = await load(width, 844, theme, width < 768);
    for (const [index, route] of ['hub', 'sections', 'notifications'].entries()) {
      if (index) { await page.locator('.floating-navigation button').nth(index).click(); await current(page, route); }
      assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), theme);
      await paint(page, `nav-${width}-${theme}-${route}`);
      await beam(page, index, width);
    }
    result.checks.push(`${width}/${theme}: rendered RTL beam aligned on all3 destinations, 44px targets and reduced motion`);
    await context.close();
  }
  {
    const { page, context } = await load(1440, 900, 'dark', false, 'no-preference');
    const nav = page.locator('.floating-navigation');
    await page.mouse.move(1, 1); await paint(page, 'desktop-default'); await beam(page, 0, 1440, false);
    assert.equal(await nav.locator('.navigation-spotlight').evaluate(n => getComputedStyle(n).transitionDuration), '0.2s, 0.14s');
    await nav.locator('button').nth(2).hover(); await paint(page, 'desktop-hover');
    const hovered = await nav.evaluate(n => {
      const a = n.querySelector('.navigation-spotlight').getBoundingClientRect(), b = n.querySelector('button[aria-current]').getBoundingClientRect();
      return { delta: Math.abs(a.x + a.width / 2 - b.x - b.width / 2), current: n.querySelector('button[aria-current]').textContent,
        hoverBackground: getComputedStyle(n.querySelectorAll('button')[2]).backgroundColor };
    });
    assert.ok(hovered.delta < 1); assert.equal(hovered.current, 'خانه');
    assert.equal(hovered.hoverBackground, 'rgba(0, 0, 0, 0)');
    await page.mouse.move(1, 1); await nav.locator('button').first().focus();
    await page.keyboard.press('Tab'); await page.keyboard.press('Enter'); await current(page, 'sections');
    await paint(page, 'desktop-keyboard'); await beam(page, 1, 1440, false);
    await page.evaluate(() => history.back()); await current(page, 'hub');
    await paint(page, 'desktop-back'); await beam(page, 0, 1440, false);
    await go(page, 'accounts'); await paint(page, 'desktop-subsection'); await beam(page, 1, 1440, false);
    result.checks.push('inactive hover adds no halo and keeps selected Spotlight; keyboard, Back and nested section retain correct marker');
    await context.close();
  }
  for (const theme of ['light', 'dark']) {
    const { page, context } = await load(844, 390, theme);
    const scroller = page.locator('.page-visit:not([hidden]) .page-scroll');
    await scroller.evaluate(n => { n.scrollTop = n.scrollHeight; }); await paint(page, `landscape-${theme}`);
    const geometry = await page.evaluate(() => {
      const nav = document.querySelector('.floating-access'), s = document.querySelector('.page-visit:not([hidden]) .page-scroll');
      const c = [...s.children].at(-1), r = c.getBoundingClientRect();
      return { contentBottom: r.bottom, controlsTop: document.querySelector('.floating-quick-zone').getBoundingClientRect().top, navBottom: nav.getBoundingClientRect().bottom, height: innerHeight, overflow: document.documentElement.scrollWidth };
    });
    assert.ok(geometry.contentBottom <= geometry.controlsTop + 1, JSON.stringify(geometry));
    assert.equal(geometry.navBottom, geometry.height); assert.ok(geometry.overflow <= 844);
    await page.getByRole('button', { name: 'افزودن سریع', exact: true }).click();
    await page.locator('#quick-add-menu').getByRole('button', { name: 'کار خانه', exact: true }).click();
    await page.locator('.modal-overlay').waitFor(); assert.equal(await page.locator('.floating-access:visible').count(), 0);
    await page.keyboard.press('Escape'); await page.locator('.modal-overlay').waitFor({ state: 'hidden' });
    await page.getByRole('button', { name: 'بازکردن دستیار خانه‌یار', exact: true }).click();
    await page.locator('.household-assistant').waitFor(); await paint(page, `landscape-assistant-${theme}`);
    result.checks.push(`landscape/${theme}: last content clears floating controls; quick-add/modal/Escape and assistant work`);
    await context.close();
  }
  assert.deepEqual(result.errors, []); assert.deepEqual(result.consoleErrors, []); assert.deepEqual(result.externalRequests, []);
  result.passed = true;
  console.log(JSON.stringify({ passed: true, checks: result.checks.length, screenshots: result.images.length }));
} finally {
  await writeFile(resolve(output, 'navigation-result.json'), JSON.stringify(result, null, 2));
  await browser.close();
}
