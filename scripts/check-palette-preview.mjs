import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

// بررسی رنگ روی همان React قابل حمل؛ شبکه و دادهٔ دستی در این آزمون وجود ندارند.
const output = resolve('.local-test/design-system/preview');
const build = JSON.parse(await readFile(resolve(output, 'build.json'), 'utf8'));
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const result = { buildId: build.buildId, checks: [], contrasts: [], screenshots: [], errors: [], consoleErrors: [], externalRequests: [] };
const routes = ['hub', 'sections', 'dashboard', 'transactions', 'reports', 'accounts', 'budgets', 'bills',
  'calendar', 'shopping', 'inventory', 'meals', 'equipment', 'vehicles', 'goals', 'activities', 'children', 'pets',
  'sms', 'tasks', 'documents', 'notifications', 'settings', 'market'];
const shots = new Set(['hub', 'sections', 'dashboard', 'transactions', 'children', 'equipment']);

async function navigate(page, route, theme) {
  await page.evaluate(route => window.dispatchEvent(new CustomEvent('copy-workbench:navigate', { detail: { route } })), route);
  await page.locator(`.page-visit[data-route="${route}"]:not([hidden])`).waitFor();
  await page.waitForFunction(() => {
    const root = document.querySelector('.page-visit:not([hidden])');
    return root && !root.querySelector('.spinner, [aria-busy="true"]');
  });
  await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
}

async function contrastPairs(page) {
  return page.evaluate(() => {
    const css = getComputedStyle(document.documentElement);
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    function color(value) {
      ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = value; ctx.fillRect(0, 0, 1, 1);
      return [...ctx.getImageData(0, 0, 1, 1).data].map((n, i) => i === 3 ? n / 255 : n);
    }
    const token = name => color(css.getPropertyValue(name).trim());
    const over = (fg, bg) => fg.slice(0, 3).map((n, i) => n * fg[3] + bg[i] * (1 - fg[3])).concat(1);
    const luminance = rgb => rgb.slice(0, 3).map(n => n / 255).map(n => n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4)
      .reduce((sum, n, i) => sum + n * [.2126, .7152, .0722][i], 0);
    const ratio = (a, b) => (Math.max(luminance(a), luminance(b)) + .05) / (Math.min(luminance(a), luminance(b)) + .05);
    const pairs = [];
    function pair(name, foreground, background, min = 4.5) {
      const bg = over(token(background), token('--bg'));
      pairs.push({ name, ratio: ratio(over(token(foreground), bg), bg), min });
    }
    for (const background of ['--bg', '--card', '--card-2', '--surface-elevated', '--surface-neutral', '--surface-floating']) {
      for (const foreground of ['--text', '--text-2', '--text-3']) pair(`${foreground}/${background}`, foreground, background);
      pair(`input/${background}`, '--input-border', background, 3);
    }
    for (const tone of ['emerald', 'indigo', 'amber', 'rose', 'violet', 'teal', 'sky', 'lime', 'copper']) {
      pair(tone, `--t-${tone}-fg`, `--t-${tone}-bg`);
    }
    for (const semantic of ['income', 'expense', 'danger', 'warn']) {
      pair(semantic, `--${semantic}`, `--${semantic}-soft`);
    }
    const dark = document.documentElement.dataset.theme === 'dark';
    const primaryStops = dark ? ['--palette-teal-5', '--palette-emerald-5'] : ['--palette-emerald-4', '--palette-emerald-3'];
    primaryStops.forEach(stop => pair(`button/${stop}`, '--accent-text', stop));
    const heroStops = dark
      ? ['--palette-teal-1', '--palette-emerald-2', '--palette-emerald-1', '--palette-gold-1', '--palette-copper-1', '--palette-ice-1']
      : ['--palette-teal-6', '--palette-emerald-6', '--palette-gold-6', '--palette-copper-6', '--palette-ice-6'];
    for (const stop of heroStops) {
      pair(`hero-text/${stop}`, '--text', stop);
      pair(`hero-description/${stop}`, '--text-2', stop);
    }
    pair('teal-hero-label', '--t-teal-fg', dark ? '--palette-emerald-2' : '--palette-emerald-6');
    pair('budget-hero-label', '--t-amber-fg', dark ? '--palette-copper-1' : '--palette-copper-6');
    pair('dues-hero-label', '--t-sky-fg', dark ? '--palette-teal-1' : '--palette-teal-6');
    return pairs;
  });
}

try {
  const widths = process.env.PALETTE_WIDTHS?.split(',').map(Number) ?? [320, 360, 390, 768, 1440];
  for (const width of widths) for (const theme of ['light', 'dark']) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, offline: true, reducedMotion: 'reduce', hasTouch: width < 768 });
    context.on('request', request => { if (/^https?:/.test(request.url())) result.externalRequests.push(request.url()); });
    const page = await context.newPage(); page.setDefaultTimeout(15000);
    page.on('pageerror', error => result.errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') result.consoleErrors.push(message.text()); });
    await page.goto(pathToFileURL(build.path).href);
    await page.waitForFunction(() => window.__COPY_PREVIEW_OBSERVED__ === true);
    await page.evaluate(() => document.fonts.ready);
    assert.equal(await page.evaluate(() => window.__COPY_PREVIEW__.buildId), build.buildId);
    await navigate(page, 'hub', theme);
    const targets = await page.locator('.floating-access button, [data-billboard-layer="front"] .home-billboard-actions button').evaluateAll(nodes => nodes
      .filter(node => !node.disabled && !node.closest('[inert], [hidden]'))
      .map(node => ({ label: node.getAttribute('aria-label') || node.textContent, rect: node.getBoundingClientRect() }))
      .filter(({ rect }) => rect.width > 0 && rect.height > 0 && (rect.width < 43.5 || rect.height < 43.5))
      .map(({ label, rect }) => ({ label, width: rect.width, height: rect.height })));
    assert.deepEqual(targets, [], 'primary actions and floating controls retain 44px targets');
    if (width === 360) {
      const pairs = await contrastPairs(page); result.contrasts.push({ theme, pairs });
      for (const pair of pairs) assert.ok(pair.ratio >= pair.min, `${theme}: ${pair.name} ${pair.ratio.toFixed(2)} < ${pair.min}`);
    }
    for (const route of routes) {
      await navigate(page, route, theme);
      const geometry = await page.locator('.page-visit:not([hidden])').evaluate(root => {
        const scroll = root.querySelector('.page-scroll');
        return { width: innerWidth, documentWidth: document.documentElement.scrollWidth, scrollWidth: scroll?.scrollWidth,
          clientWidth: scroll?.clientWidth, direction: getComputedStyle(root).direction,
          font: getComputedStyle(root).fontFamily };
      });
      assert.ok(geometry.documentWidth <= width + 1 && geometry.scrollWidth <= geometry.clientWidth + 1,
        `${route}/${width}/${theme}: horizontal overflow ${JSON.stringify(geometry)}`);
      assert.equal(geometry.direction, 'rtl'); assert.ok(geometry.font.includes('Vazirmatn'));
      if ([360, 1440].includes(width) && shots.has(route)) {
        const path = resolve(output, `palette-${route}-${width}-${theme}.png`);
        await page.screenshot({ path, animations: 'disabled' }); result.screenshots.push(path);
      }
    }
    await navigate(page, 'hub', theme);
    const main = page.locator('[data-billboard-layer="front"]');
    assert.ok((await main.evaluate(node => getComputedStyle(node).backgroundImage)).includes('linear-gradient'));
    const beforeNav = await page.locator('.floating-access').boundingBox();
    for (const card of ['wallets', 'budget', 'dues', 'transaction']) {
      await page.locator(`[data-billboard-tab="${card}"]`).click();
      await page.locator(`[data-billboard-card="${card}"][data-billboard-layer="front"]`).waitFor();
    }
    if (width === 360) {
      await main.getByRole('button', { name: 'ثبت هزینه', exact: true }).click();
      const dialog = page.getByRole('dialog'); await dialog.waitFor();
      const path = resolve(output, `palette-form-${width}-${theme}.png`);
      await page.screenshot({ path, animations: 'disabled' }); result.screenshots.push(path);
      await page.keyboard.press('Tab');
      assert.equal(await page.evaluate(() => document.querySelector('[role="dialog"]').contains(document.activeElement)), true);
      await page.keyboard.press('Escape'); await dialog.waitFor({ state: 'hidden' });
      assert.ok(await page.locator('.floating-access').isVisible());
    }
    assert.deepEqual(await page.locator('.floating-access').boundingBox(), beforeNav, 'colors must not move navigation');
    await page.getByRole('button', { name: 'افزودن سریع', exact: true }).click();
    await page.locator('#quick-add-menu').getByRole('button', { name: 'کار خانه', exact: true }).click();
    await page.getByRole('dialog', { name: 'کار جدید', exact: true }).waitFor();
    await page.keyboard.press('Escape');
    if (width === 360) {
      await page.getByRole('button', { name: 'بازکردن دستیار خانه‌یار', exact: true }).click();
      const assistant = page.locator('.household-assistant'); await assistant.waitFor();
      const assistantColor = await assistant.locator('.household-assistant-heading').evaluate(node => getComputedStyle(node).color);
      const tealColor = await page.evaluate(() => {
        const sample = document.createElement('span'); sample.style.color = 'var(--t-teal-fg)'; document.body.append(sample);
        const color = getComputedStyle(sample).color; sample.remove(); return color;
      });
      assert.equal(assistantColor, tealColor, 'assistant uses the chosen teal palette');
      const path = resolve(output, `palette-assistant-${width}-${theme}.png`);
      await page.screenshot({ path, animations: 'disabled' }); result.screenshots.push(path);
      await page.keyboard.press('Escape');
    }
    result.checks.push(`${width} ${theme}: ${routes.length} routes, RTL, full amounts layout, four hero cards, real transaction/quick-add sheet and navigation`);
    console.log('PASS ' + result.checks.at(-1));
    await context.close();
  }
  assert.deepEqual(result.errors, []); assert.deepEqual(result.consoleErrors, []); assert.deepEqual(result.externalRequests, []);
} finally {
  await writeFile(resolve(output, 'palette-result.json'), JSON.stringify(result, null, 2));
  await browser.close();
}
