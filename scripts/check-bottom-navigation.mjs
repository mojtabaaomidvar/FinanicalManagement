import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { createWorkbench } from './copy-workbench/server.mjs';

// Uses the isolated in-memory fixture launcher, never the production proxy.
const output = resolve(process.env.KHANEHYAR_BOTTOM_NAV_OUTPUT || '.local-test/bottom-navigation');
await mkdir(output, { recursive: true });
const workbench = await createWorkbench({ port: 0 });
await workbench.initialized;
assert.equal(workbench.status().ready, true, workbench.status().message);
const base = workbench.origin;
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const result = { checks: [], errors: [], externalRequests: [], screenshots: [] };
const contexts = [];
const editor = await browser.newPage();
await editor.goto(base);
const token = await editor.evaluate(() => window.__COPY_WORKBENCH__.csrfToken);
await editor.close();

async function session(route = 'hub', width = 390, options = {}) {
  const context = await browser.newContext({
    viewport: { width, height: 844 }, timezoneId: 'Asia/Tehran', isMobile: true, hasTouch: true,
    reducedMotion: options.reducedMotion ?? 'no-preference',
  });
  contexts.push(context);
  await context.route('**/*', async interception => {
    const url = new URL(interception.request().url());
    if (['http:', 'https:'].includes(url.protocol) && url.origin !== base) {
      result.externalRequests.push(url.origin + url.pathname);
      return interception.abort();
    }
    return interception.continue();
  });
  await context.route('**/__copy/ui/preview-bridge.js', async interception => {
    const response = await interception.fetch();
    const source = await response.text();
    assert.ok(source.includes("location.port !== '5701'"));
    await interception.fulfill({
      response,
      body: source.replace("location.port !== '5701'", `location.port !== '${new URL(base).port}'`),
    });
  });
  const response = await context.request.post(base + '/__copy/preview', {
    headers: { Origin: base, 'X-Copy-Workbench-Token': token },
    data: { route, scenarioId: options.scenario ?? 'full-owner' },
  });
  assert.equal(response.status(), 200);
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  page.on('pageerror', error => result.errors.push(error.message));
  await page.goto(base + (await response.json()).url);
  await page.waitForFunction(() => window.__COPY_PREVIEW_OBSERVED__ === true, undefined, { timeout: 30000 });
  await current(page, route);
  return page;
}

const visit = (page) => page.locator('.page-visit:not([hidden])');
const current = async (page, route) => page.locator(`.page-visit[data-route="${route}"]:not([hidden])`).waitFor();
async function forcedActive(page, selector, run) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('DOM.enable');
  await cdp.send('CSS.enable');
  const { root } = await cdp.send('DOM.getDocument', { depth: 0 });
  const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector });
  await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['active'] });
  try {
    return await run();
  } finally {
    await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [] }).catch(() => {});
    await cdp.detach().catch(() => {});
  }
}
const press = (locator) => locator.evaluate(node => node.click());
async function navigate(page, route) {
  await page.evaluate(route => window.dispatchEvent(new CustomEvent('copy-workbench:navigate', { detail: { route } })), route);
  await current(page, route);
}
async function capture(page, name) {
  const path = resolve(output, name + '.png');
  await page.screenshot({ path, animations: 'disabled' });
  result.screenshots.push(path);
}
async function check(name, run) {
  const before = contexts.length;
  try {
    await run();
    result.checks.push(name);
    console.log('PASS ' + name);
  } catch (error) {
    result.errors.push(name + ': ' + (error.stack || error.message));
    throw error;
  } finally {
    for (const context of contexts.splice(before)) await context.close().catch(() => {});
  }
}

try {
  await check('one-piece glass bar with embedded circular Home and no separate wings', async () => {
    const page = await session('hub', 390);
    const layout = await page.evaluate(() => {
      const rect = node => { const r = node.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height, centerY: r.top + r.height / 2, centerX: r.left + r.width / 2 }; };
      const nav = document.querySelector('.floating-navigation');
      const wings = [...nav.querySelectorAll('.navigation-wing')];
      const home = nav.querySelector('.navigation-home');
      const buttons = [...nav.querySelectorAll('button[data-nav-group]')];
      const navStyle = getComputedStyle(nav);
      const wingStyles = wings.map(node => getComputedStyle(node));
      const homeStyle = getComputedStyle(home);
      return {
        dir: navStyle.direction,
        nav: rect(nav), wings: wings.map(rect), home: rect(home),
        navRadius: navStyle.borderRadius,
        navBackground: navStyle.backgroundColor,
        navImage: navStyle.backgroundImage,
        navFilter: navStyle.backdropFilter || navStyle.webkitBackdropFilter,
        navBorder: navStyle.borderTopStyle + ' ' + navStyle.borderTopWidth + ' ' + navStyle.borderTopColor,
        navShadow: navStyle.boxShadow,
        wingBackgrounds: wingStyles.map(style => style.backgroundColor),
        wingFilters: wingStyles.map(style => style.backdropFilter || style.webkitBackdropFilter),
        wingShadows: wingStyles.map(style => style.boxShadow),
        wingBorders: wingStyles.map(style => style.borderTopStyle + ' ' + style.borderTopWidth),
        homeRadius: homeStyle.borderRadius,
        homeBackground: homeStyle.backgroundImage,
        homeShadow: homeStyle.boxShadow,
        homeTransform: homeStyle.transform,
        homeTranslate: homeStyle.translate,
        homeCurrent: home.getAttribute('aria-current'),
        homeBefore: getComputedStyle(home, '::before').content,
        homeAfter: getComputedStyle(home, '::after').content,
        order: buttons.map(node => node.dataset.navGroup),
        labels: buttons.map(node => node.getAttribute('aria-label')),
        sizes: buttons.map(node => rect(node)),
        navLabel: nav.getAttribute('aria-label'),
      };
    });
    assert.equal(layout.dir, 'rtl');
    assert.deepEqual(layout.order, ['money', 'daily', 'hub', 'belongings', 'family']);
    assert.equal(layout.wings.length, 2);
    for (const background of layout.wingBackgrounds) assert.match(background, /rgba\(0, 0, 0, 0\)|transparent/, 'wings are transparent layout groups');
    for (const filter of layout.wingFilters) assert.equal(filter, 'none', 'wings have no separate blur');
    for (const shadow of layout.wingShadows) assert.equal(shadow, 'none', 'wings have no separate shadow');
    for (const border of layout.wingBorders) assert.match(border, /none 0px/, 'wings have no separate border');
    assert.ok(layout.nav.height <= 68, 'navigation bar is shorter than the previous 80px: ' + layout.nav.height);
    assert.ok(layout.home.height >= 56 && layout.home.height <= 60, 'Home stays readable without inflating the bar: ' + layout.home.height);
    assert.ok(parseFloat(layout.navRadius) >= 40, 'bar is pill-shaped: ' + layout.navRadius);
    assert.match(layout.navFilter, /blur\(18px\)/);
    assert.match(layout.navBackground, /rgba\(/);
    assert.match(layout.navBorder, /solid 1px/);
    assert.notEqual(layout.navShadow, 'none');
    assert.ok(layout.wings[0].left > layout.home.right, 'first RTL wing is on the right of Home');
    assert.ok(layout.wings[1].right < layout.home.left, 'second RTL wing is on the left of Home');
    assert.ok(Math.abs(layout.wings[0].width - layout.wings[1].width) < 1, 'wings share equal width');
    assert.ok(Math.abs(layout.home.width - layout.home.height) < 0.5, 'Home is a perfect circle');
    assert.ok(Math.abs(layout.home.centerX - layout.nav.centerX) < 1, 'Home sits in the center of the bar');
    const homeLift = layout.nav.centerY - layout.home.centerY;
    assert.ok(homeLift >= 8 && homeLift <= 14, 'Home sits slightly above the bar center: ' + homeLift);
    assert.ok(layout.home.top < layout.nav.top, 'Home protrudes slightly above the bar');
    assert.ok(layout.home.bottom < layout.nav.bottom && layout.home.bottom > layout.nav.top, 'Home stays partially embedded in the bar');
    assert.ok(layout.home.left >= layout.nav.left && layout.home.right <= layout.nav.right, 'Home stays horizontally inside the bar');
    assert.equal(layout.homeTransform, 'none', 'Home lift is separate from press scaling');
    assert.match(layout.homeTranslate, /-1[0-9](px)?/, 'Home uses a small upward translate: ' + layout.homeTranslate);
    assert.equal(layout.homeRadius, '50%');
    assert.match(layout.homeBackground, /rgb\(52, 211, 153\)/);
    assert.match(layout.homeBackground, /rgb\(16, 185, 129\)/);
    assert.match(layout.homeBackground, /rgb\(4, 120, 87\)/);
    assert.match(layout.homeShadow, /inset/);
    assert.match(layout.homeShadow, /0px 0px 0px 4px/, 'Home has a soft glass socket ring');
    assert.match(layout.homeShadow, /rgba?\(52, 211, 153/);
    assert.notEqual(layout.homeBefore, 'none');
    assert.notEqual(layout.homeAfter, 'none');
    assert.equal(layout.homeCurrent, 'page');
    assert.equal(layout.navLabel, 'دسترسی سریع');
    assert.equal(layout.labels[2], 'خانه');
    for (const label of layout.labels) assert.ok(label && label.length > 0);
    for (const size of layout.sizes) assert.ok(size.width >= 44 && size.height >= 44, JSON.stringify(size));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'no horizontal overflow');
    await capture(page, 'home-390');
  });

  await check('Home press scales down; active Home has a stronger glow than inactive', async () => {
    const page = await session('hub', 390);
    const active = await page.locator('.navigation-home').evaluate(node => getComputedStyle(node).boxShadow);
    const pressed = await forcedActive(page, '.navigation-home', async () => {
      await page.waitForTimeout(260);
      return page.locator('.navigation-home').evaluate(node => getComputedStyle(node).transform);
    });
    const matrix = pressed.match(/matrix\(([^)]+)\)/);
    assert.ok(matrix, pressed);
    const scale = Number(matrix[1].split(',')[0]);
    assert.ok(scale > 0.9 && scale < 0.98, 'pressed scale-down: ' + pressed);
    await navigate(page, 'transactions');
    const inactive = await page.locator('.navigation-home').evaluate(node => getComputedStyle(node).boxShadow);
    assert.notEqual(active, inactive);
    assert.ok(active.includes('36px'), 'active glow is stronger: ' + active);
  });

  await check('context-aware add actions only show the current section options', async () => {
    const page = await session('hub', 390);
    assert.equal(await page.locator('.floating-quick-add').count(), 0, 'Home has no add actions yet');
    const expectations = [
      ['transactions', ['هزینه', 'درآمد', 'انتقال']],
      ['dashboard', ['هزینه', 'درآمد', 'انتقال']],
      ['shopping', ['قلم خرید']],
      ['tasks', ['کار خانه']],
      ['meals', ['وعدهٔ غذایی']],
      ['calendar', ['رویداد خانوادگی']],
      ['activities', ['رویداد خانوادگی']],
      ['inventory', []],
    ];
    for (const [route, labels] of expectations) {
      await navigate(page, route);
      const add = page.getByRole('button', { name: 'افزودن سریع', exact: true });
      if (!labels.length) {
        assert.equal(await add.count(), 0, route + ' has no registered add actions');
        continue;
      }
      assert.equal(await add.count(), 1, route + ' has add button');
      assert.equal(await add.evaluate(node => getComputedStyle(node).pointerEvents), 'auto');
      await press(add);
      const menu = page.locator('#quick-add-menu.is-open');
      await menu.waitFor();
      assert.deepEqual(await menu.locator('button').allTextContents(), labels, route + ' menu options');
      assert.ok(await menu.locator('button').evaluateAll(nodes => nodes.every(node => node.getBoundingClientRect().height >= 44)));
      await page.keyboard.press('Escape');
      await menu.waitFor({ state: 'hidden' });
      assert.equal(await add.evaluate(node => node === document.activeElement), true, 'Escape restores add focus');
    }
    await navigate(page, 'sections');
    // Group overviews resolve to the selected section's own actions.
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('copy-workbench:navigate', { detail: { route: 'sections' } })));
    await current(page, 'sections');
    assert.equal(await page.locator('.floating-quick-add').count(), 0, 'unselected sections overview has no add actions');
    await capture(page, 'sections-390');
  });

  await check('group overview pages keep section-specific add actions', async () => {
    const page = await session('hub', 390);
    await press(page.locator('.floating-navigation button[data-nav-group="money"]'));
    await current(page, 'sections');
    await press(page.getByRole('button', { name: 'افزودن سریع', exact: true }));
    await page.locator('#quick-add-menu.is-open').waitFor();
    assert.deepEqual(await page.locator('#quick-add-menu.is-open button').allTextContents(), ['هزینه', 'درآمد', 'انتقال']);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('#quick-add-menu.is-open'));
    await press(page.locator('.floating-navigation button[data-nav-group="daily"]'));
    await press(page.getByRole('button', { name: 'افزودن سریع', exact: true }));
    await page.locator('#quick-add-menu.is-open').waitFor();
    assert.deepEqual(await page.locator('#quick-add-menu.is-open button').allTextContents(), ['قلم خرید', 'کار خانه', 'وعدهٔ غذایی']);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('#quick-add-menu.is-open'));
    await press(page.locator('.floating-navigation button[data-nav-group="family"]'));
    await press(page.getByRole('button', { name: 'افزودن سریع', exact: true }));
    await page.locator('#quick-add-menu.is-open').waitFor();
    assert.deepEqual(await page.locator('#quick-add-menu.is-open button').allTextContents(), ['رویداد خانوادگی']);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('#quick-add-menu.is-open'));
    await press(page.locator('.floating-navigation button[data-nav-group="belongings"]'));
    assert.equal(await page.locator('.floating-quick-add').count(), 0);
  });

  await check('Home is a structured empty placeholder ready for section summary widgets', async () => {
    const page = await session('hub', 390);
    const home = await page.evaluate(() => {
      const visit = document.querySelector('.page-visit[data-route="hub"]:not([hidden])');
      return {
        placeholder: Boolean(visit.querySelector('[data-home-placeholder]')),
        slots: [...visit.querySelectorAll('[data-home-widget-slot]')].map(node => node.getAttribute('data-home-widget-slot')),
        slotTitles: [...visit.querySelectorAll('[data-home-widget-slot] b')].map(node => node.textContent),
        legacyOverview: Boolean(visit.querySelector('.hub-overview')),
        viewSectionsLink: Boolean(visit.querySelector('.home-placeholder-link')),
        placeholderControls: visit.querySelectorAll('[data-home-placeholder] button, [data-home-placeholder] a').length,
        hasViewSectionsText: visit.textContent.includes('دیدن بخش‌های خانه'),
        backButton: Boolean(visit.querySelector('.shared-page-back')),
        theme: visit.getAttribute('data-section-theme'),
        watermark: visit.querySelector('.section-body-watermark svg use')?.getAttribute('href'),
      };
    });
    assert.equal(home.placeholder, true);
    assert.deepEqual(home.slots, ['money', 'daily', 'belongings', 'family']);
    assert.deepEqual(home.slotTitles, ['مالی', 'روزمره', 'وسایل', 'خانواده']);
    assert.equal(home.legacyOverview, false, 'old dashboard content is not shown on Home');
    assert.equal(home.viewSectionsLink, false, 'the View home sections link is removed');
    assert.equal(home.placeholderControls, 0, 'Home placeholder has no navigation buttons or links');
    assert.equal(home.hasViewSectionsText, false, 'the View home sections label is gone');
    assert.equal(home.backButton, false, 'Home has no top back button');
    assert.equal(home.theme, 'hub');
    assert.equal(home.watermark, '#i-home');
    await capture(page, 'home-placeholder-390');
  });

  await check('section pages use their own title, theme, watermark and no top back button', async () => {
    const page = await session('inventory', 390);
    const read = route => page.evaluate(route => {
      const visit = document.querySelector(`.page-visit[data-route="${route}"]:not([hidden])`);
      const header = visit.querySelector('.shared-page-header');
      const watermark = visit.querySelector('.section-body-watermark');
      const style = getComputedStyle(header);
      return {
        title: visit.querySelector('.shared-page-header h1')?.textContent?.trim(),
        headerSubtitle: visit.querySelector('.hub-id p')?.textContent?.trim() ?? null,
        backButton: Boolean(visit.querySelector('.shared-page-back')),
        theme: visit.getAttribute('data-section-theme'),
        tone: visit.getAttribute('data-module-tone'),
        watermarkHref: watermark?.querySelector('svg use')?.getAttribute('href'),
        watermarkInHeader: Boolean(header.querySelector('.section-body-watermark')),
        watermarkPointerEvents: watermark ? getComputedStyle(watermark).pointerEvents : null,
        watermarkAriaHidden: watermark?.getAttribute('aria-hidden'),
        watermarkOpacity: watermark ? Number(getComputedStyle(watermark).opacity) : null,
        watermarkSize: watermark?.getBoundingClientRect().width ?? 0,
        headerBackground: style.backgroundImage,
        headerFilter: style.backdropFilter || style.webkitBackdropFilter,
        pageBackground: getComputedStyle(visit).backgroundImage,
        groupHeadings: [...visit.querySelectorAll('.home-group-head h2')].map(node => node.textContent.trim()),
        groupCounts: visit.querySelectorAll('.home-group-count').length,
        pinControls: visit.querySelectorAll('.home-pin-button, [data-pin-module]').length,
      };
    }, route);
    const inventory = await read('inventory');
    assert.equal(inventory.title, 'انبار خانه');
    assert.equal(inventory.headerSubtitle, null, 'section pages have no count subtitle');
    assert.equal(inventory.backButton, false);
    assert.equal(inventory.theme, 'inventory');
    assert.equal(inventory.tone, 'amber');
    assert.equal(inventory.watermarkHref, '#i-grid4');
    assert.ok(inventory.watermarkOpacity > 0.1 && inventory.watermarkOpacity <= 0.25, 'watermark remains visible in the page body');
    assert.ok(inventory.watermarkSize >= 112, 'watermark is large');
    assert.equal(inventory.watermarkInHeader, false);
    assert.equal(inventory.watermarkPointerEvents, 'none');
    assert.equal(inventory.watermarkAriaHidden, 'true');
    assert.match(inventory.headerBackground, /linear-gradient/);
    assert.match(inventory.headerFilter, /blur\(18px\)/);
    assert.match(inventory.pageBackground, /radial-gradient/);
    assert.match(inventory.pageBackground, /linear-gradient/, 'section background carries a themed wash');
    assert.ok((inventory.pageBackground.match(/gradient/g) || []).length >= 3, 'section background layers several themed gradients');
    assert.equal(inventory.groupCounts, 0, 'section pages do not show section counts');
    assert.equal(inventory.pinControls, 0, 'section pages have no pin buttons');
    await capture(page, 'inventory-theme-390');

    await navigate(page, 'dashboard');
    const finance = await read('dashboard');
    assert.equal(finance.title, 'خرج و درآمد');
    assert.equal(finance.headerSubtitle, null, 'section pages have no count subtitle');
    assert.equal(finance.backButton, false);
    assert.equal(finance.theme, 'dashboard');
    assert.equal(finance.tone, 'emerald');
    assert.equal(finance.watermarkHref, '#i-swap');
    assert.match(finance.headerBackground, /linear-gradient/);
    assert.match(finance.pageBackground, /linear-gradient/);
    assert.notEqual(inventory.pageBackground, finance.pageBackground, 'each section has its own visible background theme');
    assert.equal(finance.groupCounts, 0);
    assert.equal(finance.pinControls, 0);

    const spacing = await page.evaluate(() => {
      const read = route => {
        const visit = document.querySelector(`.page-visit[data-route="${route}"]:not([hidden])`);
        const header = visit.querySelector('.shared-page-header').getBoundingClientRect();
        const scroll = visit.querySelector('.page-scroll');
        const content = scroll.querySelector('.content');
        const first = content?.firstElementChild?.getBoundingClientRect();
        return {
          paddingTop: content ? parseFloat(getComputedStyle(content).paddingTop) : 0,
          scrollPaddingTop: parseFloat(getComputedStyle(scroll).paddingTop) || 0,
          firstGap: first ? first.top - header.bottom : null,
        };
      };
      return { dashboard: read('dashboard') };
    });
    assert.ok(spacing.dashboard.paddingTop >= 20, 'section content has breathing room below the top header: ' + spacing.dashboard.paddingTop);
    assert.ok(spacing.dashboard.firstGap >= 18, 'first section content is not stuck to the header: ' + spacing.dashboard.firstGap);

    const darkBackground = await page.evaluate(() => {
      document.documentElement.dataset.theme = 'dark';
      const visit = document.querySelector('.page-visit[data-route="dashboard"]:not([hidden])');
      return getComputedStyle(visit).backgroundImage;
    });
    assert.notEqual(darkBackground, finance.pageBackground, 'dark theme uses its own section background colors');
    assert.ok((darkBackground.match(/gradient/g) || []).length >= 3);
    await page.evaluate(() => { delete document.documentElement.dataset.theme; });

    await navigate(page, 'sections');
    const overview = await read('sections');
    assert.equal(overview.title, 'بخش‌های خانه');
    assert.equal(overview.headerSubtitle, 'همهٔ بخش‌های خانه');
    assert.equal(overview.groupHeadings.length, 4, 'all-sections overview keeps group headings');
    assert.equal(overview.groupCounts, 0, 'all-sections overview has no section counts');
    assert.equal(overview.pinControls, 0, 'all-sections overview has no pin buttons');
    await press(page.locator('.floating-navigation button[data-nav-group="money"]'));
    await page.waitForFunction(() => document.querySelector('.page-visit[data-route="sections"]:not([hidden])')?.getAttribute('data-section-theme') === 'sections:money');
    const money = await read('sections');
    assert.equal(money.title, 'مالی');
    assert.equal(money.headerSubtitle, null, 'selected group has no count subtitle');
    assert.equal(money.backButton, false);
    assert.equal(money.theme, 'sections:money');
    assert.equal(money.tone, 'emerald');
    assert.equal(money.watermarkHref, '#i-wallet');
    assert.deepEqual(money.groupHeadings, [], 'selected group does not repeat its title below the header');
    assert.equal(money.groupCounts, 0, 'selected group has no section count');
    assert.equal(money.pinControls, 0, 'selected group has no pin buttons');
    assert.match(money.pageBackground, /linear-gradient/);
    assert.notEqual(money.pageBackground, inventory.pageBackground, 'group theme colors its own page background');
    await capture(page, 'sections-money-390');
  });

  await check('body icon stays below the header and clear of navigation while scrolling', async () => {
    for (const width of [375, 1440]) {
      const page = await session('sections', width, { reducedMotion: 'reduce' });
      for (const theme of ['light','dark']) {
        const geometry = await page.evaluate(theme => {
          document.documentElement.dataset.theme = theme;
          const visit = document.querySelector('.page-visit:not([hidden])');
          const icon = visit.querySelector('.shared-app-page > .section-body-watermark');
          const scroll = visit.querySelector('.page-scroll');
          const rect = icon.getBoundingClientRect();
          scroll.scrollTop = scroll.scrollHeight;
          const stable = icon.getBoundingClientRect().top === rect.top;
          scroll.scrollTop = 0;
          return { stable, fits: rect.top >= visit.querySelector('header').getBoundingClientRect().bottom && rect.left >= 0 && rect.right <= innerWidth
            && rect.bottom <= document.querySelector('.floating-navigation').getBoundingClientRect().top,
            behind: Number(getComputedStyle(icon).zIndex) < 0, overflow: scroll.scrollWidth > scroll.clientWidth + 1 };
        }, theme);
        assert.deepEqual(geometry, { stable: true, fits: true, behind: true, overflow: false });
        await capture(page, `body-${width}-${theme}`);
      }
    }
  });

  await check('nested settings pages keep their back behavior', async () => {
    const page = await session('settings', 390);
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('copy-workbench:settings', { detail: { section: 'profile' } })));
    const visibleTitle = `(() => {
      const visit = document.querySelector('.page-visit[data-route="settings"]:not([hidden])');
      return [...visit.querySelectorAll('.shared-page-header h1')].find(node => node.getClientRects().length > 0)?.textContent?.trim();
    })()`;
    await page.waitForFunction(`(${visibleTitle}) === 'پروفایل'`);
    const nested = await page.evaluate(`(() => {
      const visit = document.querySelector('.page-visit[data-route="settings"]:not([hidden])');
      const visibleHeaders = [...visit.querySelectorAll('.shared-page-header')].filter(node => node.getClientRects().length > 0);
      return {
        title: ${visibleTitle},
        back: visibleHeaders.some(header => Boolean(header.querySelector('.shared-page-back'))),
        theme: visit.getAttribute('data-section-theme'),
      };
    })()`);
    assert.equal(nested.title, 'پروفایل');
    assert.equal(nested.back, true);
    assert.equal(nested.theme, 'settings');
    await press(page.locator('.page-visit[data-route="settings"]:not([hidden]) .shared-page-back:visible'));
    await page.waitForFunction(`(${visibleTitle}) === 'تنظیمات'`);
  });

  await check('safe-area bottom spacing, active side indicator and responsive widths', async () => {
    for (const width of [320, 390, 1440]) {
      const page = await session('transactions', width);
      const geometry = await page.evaluate(() => {
        const access = document.querySelector('.floating-access');
        const scroller = document.querySelector('.page-visit:not([hidden]) .page-scroll');
        const active = document.querySelector('.navigation-wing button[aria-current]');
        const activeStyle = getComputedStyle(active);
        const nav = getComputedStyle(document.querySelector('.floating-navigation'));
        return {
          accessBottom: getComputedStyle(access).bottom,
          paddingBottom: parseFloat(getComputedStyle(scroller).paddingBottom),
          overflow: document.documentElement.scrollWidth > innerWidth + 1,
          activeBackground: activeStyle.backgroundColor,
          activeColor: activeStyle.color,
          activeUnderline: getComputedStyle(active, '::after').content,
          activeDecoration: activeStyle.textDecorationLine,
          activeCurrent: active.getAttribute('aria-current'),
          navHeight: document.querySelector('.floating-navigation').getBoundingClientRect().height,
          navFilter: nav.backdropFilter || nav.webkitBackdropFilter,
        };
      });
      assert.ok(parseFloat(geometry.accessBottom) >= 12, 'navigation respects bottom offset/safe area');
      assert.ok(geometry.paddingBottom >= geometry.navHeight + 12, 'page content has bottom padding under the bar');
      assert.equal(geometry.overflow, false, 'no overflow at ' + width);
      assert.equal(geometry.activeCurrent, 'location');
      assert.match(geometry.activeBackground, /^(rgba?\(|color\(srgb)/);
      assert.notEqual(geometry.activeBackground, 'rgba(0, 0, 0, 0)');
      assert.ok(!geometry.activeBackground.includes('/ 0)'), 'active background is visible');
      assert.equal(geometry.activeUnderline, 'none', 'active side tab has no underline');
      assert.equal(geometry.activeDecoration, 'none', 'active side tab has no text decoration');
      assert.match(geometry.navFilter, /blur\(18px\)/, 'single bar keeps glass blur');
      if (width === 320) await capture(page, 'transactions-320');
      await page.context().close();
    }
  });

  await check('glass fallback and reduced motion respect accessibility preferences', async () => {
    const page = await session('hub', 390, { reducedMotion: 'reduce' });
    const reduced = await page.evaluate(() => ({
      homeTransition: getComputedStyle(document.querySelector('.navigation-home')).transitionDuration,
      wingTransition: getComputedStyle(document.querySelector('.navigation-wing button')).transitionDuration,
    }));
    assert.equal(reduced.homeTransition, '0s');
    assert.equal(reduced.wingTransition, '0s');
    const pressed = await forcedActive(page, '.navigation-home', () =>
      page.locator('.navigation-home').evaluate(node => getComputedStyle(node).transform));
    assert.equal(pressed, 'none', 'reduced motion press does not scale: ' + pressed);
    const menuPage = await session('transactions', 390, { reducedMotion: 'reduce' });
    const menuReduced = await menuPage.evaluate(() => ({
      addTransition: getComputedStyle(document.querySelector('.floating-quick-add')).transitionDuration,
      menuTransition: getComputedStyle(document.querySelector('.quick-add-menu')).transitionDuration,
    }));
    assert.equal(menuReduced.addTransition, '0s');
    assert.equal(menuReduced.menuTransition, '0s');
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }] });
    assert.equal(await page.evaluate(() => matchMedia('(prefers-reduced-transparency: reduce)').matches), true);
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.floating-navigation')).backdropFilter === 'none', undefined, { timeout: 5000 });
    const fallback = await page.evaluate(() => {
      const nav = getComputedStyle(document.querySelector('.floating-navigation'));
      return { filter: nav.backdropFilter || nav.webkitBackdropFilter, background: nav.backgroundColor };
    });
    assert.equal(fallback.filter, 'none');
    assert.match(fallback.background, /^rgb\(/);
  });

  await check('dark theme keeps glass, glow and active indicator legible', async () => {
    const page = await session('hub', 390);
    await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
    const dark = await page.evaluate(() => {
      const nav = getComputedStyle(document.querySelector('.floating-navigation'));
      const home = getComputedStyle(document.querySelector('.navigation-home'));
      return { navBackground: nav.backgroundColor, navFilter: nav.backdropFilter || nav.webkitBackdropFilter, homeBackground: home.backgroundImage, homeColor: home.color };
    });
    assert.match(dark.navBackground, /rgba\(/);
    assert.match(dark.navFilter, /blur\(18px\)/);
    assert.match(dark.homeBackground, /rgb\(16, 185, 129\)/);
    assert.equal(dark.homeColor, 'rgb(255, 255, 255)');
    await capture(page, 'home-dark-390');
  });

  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.externalRequests, []);
  result.passed = true;
  console.log('PASS bottom navigation: ' + result.checks.length + ' checks');
} catch (error) {
  result.failure = error.stack;
  throw error;
} finally {
  await writeFile(resolve(output, 'bottom-navigation.json'), JSON.stringify(result, null, 2));
  for (const context of contexts) await context.close().catch(() => {});
  await browser.close();
  workbench.close();
}
