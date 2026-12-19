import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { createWorkbench } from './copy-workbench/server.mjs';

// Real React pages against the project's isolated, in-memory fixture server.
// Nothing here connects to the production backend or the manual sandbox.
const phase = process.env.DS_PHASE || 'foundation';
const output = resolve('.local-test/design-system', phase, process.env.DS_RUN || '');
await mkdir(output, { recursive: true });
const workbench = await createWorkbench({ port: 0 });
await workbench.initialized;
assert.equal(workbench.status().ready, true, workbench.status().message);
const base = workbench.origin;
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const result = { phase, checks: [], screenshots: [], geometry: [], errors: [], consoleErrors: [], externalRequests: [] };
const editor = await browser.newPage();
await editor.goto(base);
const token = await editor.evaluate(() => window.__COPY_WORKBENCH__.csrfToken);
await editor.close();
let currentPage;

async function session(route = 'hub', width = 360, theme = 'light', scenario = 'full-owner', height = 844, waitForContent = true) {
  const context = await browser.newContext({ viewport: { width, height }, timezoneId: 'Asia/Tehran', reducedMotion: 'reduce', hasTouch: true });
  await context.route('**/*', async interception => {
    const url = new URL(interception.request().url());
    if (['http:', 'https:'].includes(url.protocol) && url.origin !== base) {
      result.externalRequests.push(url.origin + url.pathname);
      return interception.abort();
    }
    assert.ok(!url.pathname.includes('/__copy/apply'), 'source writes forbidden');
    return interception.continue();
  });
  await context.route('**/__copy/ui/preview-bridge.js', async interception => {
    const response = await interception.fetch();
    await interception.fulfill({ response, body: (await response.text())
      .replace("location.port !== '5701'", `location.port !== '${new URL(base).port}'`)
      .replaceAll("document.querySelector('.hub-page')", "document.querySelector('.page-visit:not([hidden])')") });
  });
  const response = await context.request.post(base + '/__copy/preview', {
    headers: { Origin: base, 'X-Copy-Workbench-Token': token }, data: { route, scenarioId: scenario },
  });
  assert.equal(response.status(), 200);
  const page = await context.newPage(); currentPage = page;
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => result.errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') result.consoleErrors.push({ scenario, message: message.text() }); });
  await page.goto(base + (await response.json()).url);
  await page.waitForFunction(() => window.__COPY_PREVIEW_OBSERVED__ === true);
  await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
  await page.evaluate(() => document.fonts.ready);
  if (waitForContent) await page.waitForFunction(() => !document.querySelector('.page-visit:not([hidden]) .loading-block .spinner'));
  return page;
}
const visit = page => page.locator('.page-visit:not([hidden])');
async function applyTheme(page, theme) {
  await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), theme);
}
async function settled(page) {
  await page.waitForFunction(() => {
    const root = document.querySelector('.page-visit:not([hidden])');
    if (!root || root.querySelector('[aria-busy="true"], .spinner')) return false;
    return ![...root.querySelectorAll('[role="status"]')].some(node => /در حال (دریافت|بارگذاری|آماده)/.test(node.textContent));
  });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}
async function navigate(page, route) {
  await page.evaluate(route => window.dispatchEvent(new CustomEvent('copy-workbench:navigate', { detail: { route } })), route);
  await page.locator(`.page-visit[data-route="${route}"]:not([hidden])`).waitFor();
}
async function capture(page, name) {
  const path = resolve(output, name + '.png');
  await page.screenshot({ path, animations: 'disabled' }); result.screenshots.push(path);
}
async function geometry(page, name) {
  const measured = await visit(page).evaluate(element => {
    const scroll = element.querySelector('.page-scroll');
    const nav = document.querySelector('.floating-access')?.getBoundingClientRect();
    const header = element.querySelector('.shared-page-header')?.getBoundingClientRect();
    return { width: innerWidth, documentWidth: document.documentElement.scrollWidth,
      scrollWidth: scroll?.scrollWidth, scrollClient: scroll?.clientWidth,
      smallTargets: [...element.querySelectorAll('button:not(:disabled), [role="button"], [role="gridcell"]')].flatMap(node => {
        if (node.closest('[inert], [aria-hidden="true"]')) return [];
        const r = node.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && (r.width < 43.5 || r.height < 43.5)
          ? [{ class: node.className, label: (node.getAttribute('aria-label') || node.textContent).trim().slice(0, 70), width: r.width, height: r.height }] : [];
      }),
      overflowing: scroll?.scrollWidth > scroll?.clientWidth + 1 ? [...element.querySelectorAll('*')].flatMap(node => {
        const r = node.getBoundingClientRect(), s = scroll.getBoundingClientRect();
        return r.width > 0 && (r.left < s.left - 1 || r.right > s.right + 1)
          ? [{ class: node.className, left: r.left, right: r.right, text: node.textContent.slice(0, 100) }] : [];
      }).slice(0, 12) : [],
      headerBottom: header?.bottom, contentTop: scroll?.getBoundingClientRect().top,
      navigation: nav ? { x: nav.x, y: nav.y, width: nav.width, bottom: nav.bottom } : null };
  });
  result.geometry.push({ name, ...measured });
  assert.ok(measured.documentWidth <= measured.width + 1, name + ': document overflow');
   assert.ok(measured.scrollWidth <= measured.scrollClient + 1, name + ': page overflow ' + JSON.stringify(measured.overflowing));
  assert.ok(measured.contentTop >= measured.headerBottom - 1, name + ': header overlaps content');
  if (process.env.DS_RUN === 'touch-repair') assert.deepEqual(measured.smallTargets, [], name + ': undersized touch target');
}
async function check(name, run) { await run(); result.checks.push(name); console.log('PASS ' + name); }

try {
  if (phase === 'foundation') {
    for (const width of [320, 360, 768, 1440]) for (const theme of ['light', 'dark']) {
      await check(`foundation ${width} ${theme}`, async () => {
        const page = await session('dashboard', width, theme);
        await geometry(page, `dashboard-${width}-${theme}`);
        const tokens = await page.evaluate(() => {
          const css = getComputedStyle(document.documentElement);
          const card = document.querySelector('.card');
          return { navy: css.getPropertyValue('--brand-navy').trim(), radius: css.getPropertyValue('--r-card').trim(),
            surface: css.getPropertyValue('--surface-soft').trim(), cardRadius: card && getComputedStyle(card).borderRadius,
            font: getComputedStyle(document.body).fontFamily,
            content: document.querySelector('.home-content').getBoundingClientRect().width };
        });
        assert.equal(tokens.navy, '#0d1b2a'); assert.ok(tokens.surface); assert.ok(tokens.font.includes('Vazirmatn'));
        assert.equal(tokens.cardRadius, '18px');
        if (width >= 768) assert.ok(tokens.content > 600, 'responsive width is used');
        await capture(page, `dashboard-${width}-${theme}`);
        await navigate(page, 'tasks'); await geometry(page, `tasks-${width}-${theme}`);
        await page.context().close();
      });
    }
  }
  if (phase === 'notifications') {
    for (const width of [320, 360, 390, 768, 1440]) for (const theme of ['light', 'dark']) {
      await check(`notifications ${width} ${theme}`, async () => {
        const page = await session('notifications', width, theme);
        await geometry(page, `notifications-${width}-${theme}`);
        const cards = visit(page).locator('[data-notification-id]');
        await cards.first().waitFor();
        const states = await cards.evaluateAll(nodes => nodes.map(node => ({
          opened: node.dataset.opened === 'true', rank: Number(node.dataset.emphasis),
          border: getComputedStyle(node).borderTopWidth,
        })));
        let read = false, rank = 0;
        for (const state of states) {
          assert.equal(state.border, '0px');
          if (state.opened) { read = true; assert.equal(state.rank, 0); }
          else { assert.equal(read, false); assert.equal(state.rank, Math.min(++rank, 4)); }
        }
        await capture(page, `notifications-${width}-${theme}`);
        const first = cards.filter({ has: page.locator('[aria-label="بازنشده"]') }).first();
        if (await first.count()) {
          const id = await first.getAttribute('data-notification-id');
          await first.locator('.notif-main').click();
          await navigate(page, 'notifications');
          await page.locator(`[data-notification-id="${id}"][data-opened="true"]`).waitFor();
          const firstUnread = visit(page).locator('[data-opened="false"]').first();
          if (await firstUnread.count()) assert.equal(await firstUnread.getAttribute('data-emphasis'), '1');
        }
        await page.context().close();
      });
    }
  }
  if (phase === 'finance') {
    for (const width of [320, 360, 390, 768, 1440]) for (const theme of ['light', 'dark']) {
      await check(`finance ${width} ${theme}`, async () => {
        const page = await session('transactions', width, theme);
        const rows = visit(page).locator('.tx-item'); await rows.first().waitFor();
        for (const route of ['transactions', 'dashboard', 'reports', 'accounts', 'budgets', 'bills']) {
          await navigate(page, route);
          await settled(page);
          if (route === 'dashboard') await page.waitForFunction(() => !document.querySelector('.hp-balance')?.textContent?.includes('در حال'));
          await geometry(page, `${route}-${width}`);
          await capture(page, `${route}-${width}-${theme}`);
        }
        await navigate(page, 'dashboard');
        const chartButtons = visit(page).locator('.chart-kind-btn');
        const barButton = chartButtons.filter({ hasText: 'ستونی' });
        await barButton.click();
        assert.equal(await barButton.getAttribute('aria-pressed'), 'true');
        assert.equal(await visit(page).locator('.donut-wrap').count(), 0);
        const donutButton = chartButtons.filter({ hasText: 'حلقه‌ای' });
        await donutButton.click();
        assert.equal(await donutButton.getAttribute('aria-pressed'), 'true');
        assert.equal(await visit(page).locator('.donut-wrap').count(), 1);

        await navigate(page, 'transactions');
        const expenseFilter = visit(page).getByRole('button', { name: 'هزینه', exact: true });
        await expenseFilter.click();
        assert.ok(await rows.count() > 0, 'expense filter should retain matching transactions');
        assert.ok((await rows.evaluateAll(nodes => nodes.every(node => node.classList.contains('tx-item--expense')))),
          'expense filter must show only expenses');
        await visit(page).getByRole('button', { name: 'همه', exact: true }).click();
        const search = visit(page).getByRole('searchbox', { name: 'جست‌وجو در تراکنش‌ها' });
        await search.fill('این عبارت در هیچ تراکنشی نیست');
        assert.equal(await rows.count(), 0, 'unmatched query should show the empty state');
        await search.fill('');
        const before = await rows.first().innerText();
        await rows.first().click();
        await page.getByRole('dialog', { name: 'جزئیات تراکنش', exact: true }).waitFor();
        const detail = await page.locator('.tx-detail-sheet').innerText();
        assert.ok(before && detail.includes('بازکردن تراکنش'));
        await page.keyboard.press('Escape');
        assert.equal(await page.locator('.modal-overlay').count(), 0);
        await page.context().close();
      });
    }
  }
  if (phase === 'home' || phase === 'modules') {
    const routes = process.env.DS_ROUTES?.split(',') ?? (phase === 'home' ? ['hub', 'sections'] : ['sms', 'dashboard', 'transactions', 'reports', 'accounts', 'budgets', 'bills', 'calendar', 'shopping', 'inventory', 'tasks', 'documents', 'meals', 'equipment', 'vehicles', 'goals', 'activities', 'children', 'pets', 'market', 'settings', 'notifications']);
    const widths = process.env.DS_WIDTHS?.split(',').map(Number) ?? (phase === 'home' ? [320, 360, 390, 768, 1440] : [320, 360, 375, 390, 414, 430, 768, 1024, 1280, 1440]);
    for (const width of widths) for (const theme of (process.env.DS_THEMES?.split(',') ?? ['light', 'dark'])) {
      await check(`${phase} ${width} ${theme}`, async () => {
        const page = await session(routes[0], width, theme);
        for (const route of routes) {
          await navigate(page, route); await settled(page); await applyTheme(page, theme);
          await geometry(page, `${route}-${width}-${theme}`);
          if ([360, 1440].includes(width)) await capture(page, `${route}-${width}-${theme}`);
        }
        await page.context().close();
      });
    }
  }
  if (phase === 'support') {
    for (const width of [320, 360, 768, 1440]) for (const theme of ['light', 'dark']) {
      await check(`support ${width} ${theme}`, async () => {
        const page = await session('support', width, theme);
        await page.locator('.support-main').waitFor();
        await page.locator('.support-metric').first().waitFor();
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
        await capture(page, `support-${width}-${theme}`);
        const links = page.getByRole('navigation').getByRole('button');
        for (let index = 1; index < await links.count(); index++) {
          await links.nth(index).click();
          await page.waitForFunction(() => !document.querySelector('.support-loader'));
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
        }
        await page.context().close();
      });
    }
  }
  if (phase === 'chart-accessibility') {
    async function chartDescriptions(page) {
      const charts = visit(page).locator('canvas[role="img"]');
      assert.ok(await charts.count() > 0);
      const cdp = await page.context().newCDPSession(page);
      const tree = await cdp.send('Accessibility.getFullAXTree');
      for (const chart of await charts.all()) {
        const name = await chart.getAttribute('aria-label');
        const id = await chart.getAttribute('aria-describedby');
        assert.ok(name && id, 'every chart has a name and linked description');
        const text = await chart.evaluate(node => document.getElementById(node.getAttribute('aria-describedby')).textContent);
        assert.ok(text.trim());
        assert.ok(tree.nodes.some(node => !node.ignored && node.role?.value === 'image'
          && node.name?.value === name && node.description?.value?.length > 0), 'name and description reach the browser accessibility tree');
        const measured = await chart.evaluate(node => {
          const description = document.getElementById(node.getAttribute('aria-describedby'));
          const before = node.getBoundingClientRect().toJSON();
          const bounds = description.getBoundingClientRect();
          description.style.display = 'none';
          const after = node.getBoundingClientRect().toJSON();
          description.style.removeProperty('display');
          return { before, after, width: bounds.width, height: bounds.height, text: description.textContent };
        });
        assert.deepEqual(measured.before, measured.after, 'text alternative takes no layout space');
        assert.ok(measured.width <= 1 && measured.height <= 1);
        result.geometry.push({ name, description: measured.text, canvas: measured.before });
      }
      await cdp.detach();
    }
    for (const width of [320, 360, 768, 1440]) for (const theme of ['light', 'dark']) {
      await check(`chart names, data and layout ${width} ${theme}`, async () => {
        const page = await session('dashboard', width, theme); await settled(page); await applyTheme(page, theme);
        await chartDescriptions(page); await geometry(page, `chart-donut-${width}-${theme}`);
        await visit(page).getByRole('button', { name: 'ستونی', exact: true }).click();
        await chartDescriptions(page); await geometry(page, `chart-bar-${width}-${theme}`);
        await visit(page).getByRole('button', { name: 'حلقه‌ای', exact: true }).click();
        if ([360, 1440].includes(width)) await capture(page, `chart-dashboard-${width}-${theme}`);
        await navigate(page, 'reports'); await settled(page); await applyTheme(page, theme);
        await chartDescriptions(page); await geometry(page, `chart-reports-${width}-${theme}`);
        const descriptions = await visit(page).locator('.chart-description').allTextContents();
        assert.ok(descriptions.some(text => text.includes('درآمد') && text.includes('هزینه')));
        if ([360, 1440].includes(width)) await capture(page, `chart-reports-${width}-${theme}`);
        await page.context().close();
      });
    }
    await check('chart unit follows display preference without changing transactions', async () => {
      const page = await session('dashboard'); await settled(page);
      const transactions = () => page.evaluate(async () => JSON.stringify(await (await fetch('/api/v1/transactions')).json()));
      const before = await transactions();
      const units = visit(page).getByRole('button', { name: 'تغییر سراسری واحد نمایش مبالغ', exact: true });
      const oldUnit = (await units.first().innerText()).trim();
      const nextUnit = oldUnit === 'تومان' ? 'ریال' : 'تومان';
      await units.first().click();
      await page.waitForFunction(expected => [...document.querySelectorAll('.page-visit:not([hidden]) .chart-description > p')]
        .every(node => node.textContent === expected), nextUnit);
      await chartDescriptions(page);
      await navigate(page, 'reports'); await settled(page); await chartDescriptions(page);
      assert.ok((await visit(page).locator('.chart-description > p').allTextContents()).every(unit => unit === nextUnit));
      assert.equal(await transactions(), before);
      await page.context().close();
    });
    await check('empty charts and editable chart names retain their accessible slots', async () => {
      const page = await session('dashboard', 360, 'light', 'empty-owner'); await settled(page);
      await chartDescriptions(page);
      assert.ok((await visit(page).locator('.chart-description').innerText()).includes('داده‌ای برای نمایش نیست'));
      const original = await visit(page).locator('canvas').getAttribute('aria-label');
      const catalog = await (await page.request.get(base + '/__copy/catalog')).json();
      const entry = catalog.entries.find(item => item.text === original && item.kind === 'jsx-attribute');
      assert.ok(entry, 'chart name is discoverable in Copy Studio');
      for (const text of ['Monthly expenses', '']) {
        await page.evaluate(draft => window.postMessage({ type: 'copy-drafts', drafts: [draft] }, location.origin),
          { id: entry.id, original: entry.text, text, kind: entry.kind });
        await page.waitForFunction(expected => document.querySelector('.page-visit:not([hidden]) canvas').getAttribute('aria-label') === expected, text);
      }
      await page.context().close();
    });
    await check('financial dialog keyboard trap, nested picker and focus return', async () => {
      const page = await session('transactions'); await settled(page);
      const row = visit(page).locator('.tx-item').first(); await row.focus(); await page.keyboard.press('Enter');
      const details = page.getByRole('dialog', { name: 'جزئیات تراکنش', exact: true }); await details.waitFor();
      await page.waitForFunction(() => document.activeElement.closest('[role="dialog"]'));
      for (let i = 0; i < 6; i++) {
        await page.keyboard.press('Tab'); assert.ok(await details.evaluate(node => node.contains(document.activeElement)));
      }
      await page.keyboard.press('Escape'); await page.waitForFunction(() => document.activeElement.classList.contains('tx-item'));
      await visit(page).getByRole('button', { name: 'فیلتر', exact: true }).click();
      const filter = page.getByRole('dialog', { name: 'فیلتر تراکنش‌ها', exact: true }); await filter.waitFor();
      const start = filter.getByRole('button', { name: 'تاریخ شروع تراکنش‌ها', exact: true }); await start.click();
      const picker = page.locator('[role="dialog"]:not([inert])').last();
      await page.waitForFunction(() => document.activeElement.closest('[role="dialog"]:not([inert])'));
      for (let i = 0; i < 8; i++) {
        await page.keyboard.press('Tab'); assert.ok(await picker.evaluate(node => node.contains(document.activeElement)));
      }
      await capture(page, 'financial-nested-date-focus');
      await page.keyboard.press('Escape'); await page.waitForFunction(() => document.activeElement.getAttribute('aria-label') === 'تاریخ شروع تراکنش‌ها');
      await page.keyboard.press('Escape'); await page.waitForFunction(() => document.activeElement.getAttribute('aria-label') === 'فیلتر');
      await page.context().close();
    });
  }
  if (phase === 'chart-theme') {
    await check('retained chart redraws after changing theme', async () => {
      const page = await session('dashboard'); await settled(page);
      const chart = visit(page).locator('canvas').first();
      const light = await chart.evaluate(node => node.toDataURL());
      await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
      await page.waitForFunction(before => document.querySelector('.page-visit:not([hidden]) canvas').toDataURL() !== before, light);
      await capture(page, 'chart-theme-dark');
      await navigate(page, 'reports'); await settled(page);
      const report = visit(page).locator('canvas').first();
      const dark = await report.evaluate(node => node.toDataURL());
      await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
      await page.waitForFunction(before => document.querySelector('.page-visit:not([hidden]) canvas').toDataURL() !== before, dark);
      await capture(page, 'chart-theme-light');
      await page.context().close();
    });
  }
  if (phase === 'states') {
    for (const scenario of ['empty-owner', 'errors', 'offline', 'loading', 'full-member']) {
      await check(`states ${scenario}`, async () => {
        const page = await session('hub', 360, 'light', scenario, 844, scenario !== 'loading');
        for (const route of (scenario === 'offline' ? ['hub', 'notifications', 'tasks', 'inventory', 'shopping'] : ['hub', 'notifications', 'transactions', 'children', 'inventory'])) {
          await navigate(page, route);
          if (scenario !== 'loading') await settled(page);
          await geometry(page, `${route}-${scenario}`);
          await capture(page, `${route}-${scenario}`);
        }
        await page.context().close();
      });
    }
    for (const [width, height] of [[844, 390], [1024, 768]]) {
      await check(`landscape ${width}x${height}`, async () => {
        const page = await session('hub', width, 'light', 'full-owner', height);
        for (const route of ['hub', 'transactions', 'calendar', 'children']) {
          await navigate(page, route); await settled(page); await geometry(page, `${route}-${width}x${height}`);
          await capture(page, `${route}-${width}x${height}`);
        }
        await page.context().close();
      });
    }
    await check('focus, reduced motion and solid-surface fallback', async () => {
      const page = await session('transactions'); await settled(page);
      const row = visit(page).locator('.tx-item').first(); await row.focus();
      assert.notEqual(await row.evaluate(node => getComputedStyle(node).outlineStyle), 'none');
      await page.keyboard.press('Enter'); await page.getByRole('dialog', { name: 'جزئیات تراکنش', exact: true }).waitFor();
      await page.keyboard.press('Escape'); await page.locator('.modal-overlay').waitFor({ state: 'hidden' });
      await page.addStyleTag({ content: '.application-shell *, .application-shell *::before, .application-shell *::after { backdrop-filter:none!important; -webkit-backdrop-filter:none!important; }' });
      await geometry(page, 'solid-fallback'); await capture(page, 'solid-fallback');
      assert.equal(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches), true);
      await page.context().close();
    });
  }
  if (phase === 'navigation') {
    for (const width of [320, 360, 375, 390, 414, 430, 768, 1024, 1280, 1440]) {
      await check(`navigation geometry ${width}`, async () => {
        const page = await session('transactions', width);
        await visit(page).locator('.tx-item').first().waitFor();
        const scroll = visit(page).locator('.page-scroll');
        await scroll.evaluate(node => { node.scrollTop = node.scrollHeight; });
        const measured = await page.evaluate(() => {
          const box = selector => { const r = document.querySelector(selector).getBoundingClientRect(); return { top: r.top, bottom: r.bottom, width: r.width, height: r.height, x: r.x }; };
          const nodes = document.querySelectorAll('.page-visit:not([hidden]) .tx-item');
          const last = nodes[nodes.length - 1].getBoundingClientRect();
          return { nav: box('.floating-access'), quick: box('.floating-quick-zone'), lastBottom: last.bottom,
            targets: [...document.querySelectorAll('.floating-navigation button, .floating-assistant, .floating-quick-add')].map(node => { const b = node.getBoundingClientRect(); return { w: b.width, h: b.height }; }) };
        });
        assert.equal(measured.nav.height, 68);
        assert.ok(measured.nav.x >= 0 && measured.nav.x + measured.nav.width <= width + 1);
        assert.ok(measured.lastBottom <= measured.quick.top - 8, 'last transaction is above all floating controls');
        assert.ok(measured.targets.every(t => t.w >= 44 && t.h >= 44));
        await page.evaluate(() => document.documentElement.style.setProperty('--safe-bottom', '34px'));
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        const inset = await page.locator('.floating-access').boundingBox();
        assert.equal(Math.round(844 - inset.y - inset.height), 34);
        await capture(page, `navigation-safe-${width}`);
        await page.context().close();
      });
    }
    await check('navigation current location, history, keyboard and modal visibility', async () => {
      const page = await session('hub', 390);
      assert.equal(await page.locator('.floating-navigation [aria-current="page"]').innerText(), 'خانه');
      await page.locator('.floating-navigation button').nth(1).click();
      await page.locator('.page-visit[data-route="sections"]:not([hidden])').waitFor();
      await navigate(page, 'transactions');
      assert.equal(await page.locator('.floating-navigation [aria-current="location"]').innerText(), 'مالی');
      await page.evaluate(() => history.back());
      await page.locator('.page-visit[data-route="sections"]:not([hidden])').waitFor();
      await navigate(page, 'sms');
      await visit(page).getByRole('button', { name: 'ورود پیامک', exact: true }).click();
      await page.locator('#sms-import-text').focus();
      await page.evaluate(() => { Object.defineProperty(visualViewport, 'height', { configurable: true, value: 430 }); visualViewport.dispatchEvent(new Event('resize')); });
      await page.waitForFunction(() => document.querySelector('.application-shell').classList.contains('keyboard-open'));
      assert.equal(await page.locator('.floating-access').isVisible(), false);
      const sheet = await page.locator('.modal-sheet').boundingBox(); assert.ok(sheet.y >= 0 && sheet.y + sheet.height <= 431);
      await capture(page, 'keyboard-sheet');
      await page.context().close();
    });
  }
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.externalRequests, []);
  if (phase !== 'states') assert.deepEqual(result.consoleErrors, []);
} catch (error) {
  result.errors.push(error.stack); console.error(error);
  if (currentPage && !currentPage.isClosed()) await capture(currentPage, 'failure');
  process.exitCode = 1;
} finally {
  await writeFile(resolve(output, 'result.json'), JSON.stringify(result, null, 2));
  await browser.close(); await workbench.close();
}
