import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { createWorkbench } from './copy-workbench/server.mjs';

// KY-002: real components with in-memory API fixtures; never the dev proxy.
const output = resolve('.local-test/visual-experience');
await mkdir(output, { recursive: true });
const workbench = await createWorkbench({ port: 0 });
await workbench.initialized;
assert.equal(workbench.status().ready, true, workbench.status().message);
const base = workbench.origin;
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const result = { checks: [], screenshots: [], geometry: [], errors: [], externalRequests: [] };
let lastPage;
const editor = await browser.newPage();
await editor.goto(base);
const token = await editor.evaluate(() => window.__COPY_WORKBENCH__.csrfToken);
await editor.close();

async function session(route = 'hub', width = 360, theme = 'light', scenario = 'full-owner') {
  const context = await browser.newContext({ viewport: { width, height: 844 }, timezoneId: 'Asia/Tehran', reducedMotion: 'reduce' });
  await context.route('**/*', async interception => {
    const url = new URL(interception.request().url());
    if (['http:', 'https:'].includes(url.protocol) && url.origin !== base) {
      result.externalRequests.push(url.origin + url.pathname);
      return interception.abort();
    }
    assert.ok(!url.pathname.includes('/__copy/apply'), 'source writes are forbidden');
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
  const page = await context.newPage(); lastPage = page;
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => result.errors.push(error.message));
  await page.goto(base + (await response.json()).url);
  await page.waitForFunction(() => window.__COPY_PREVIEW_OBSERVED__ === true);
  await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
  await page.evaluate(() => document.fonts.ready);
  return page;
}
async function check(name, run) {
  if (process.env.VISUAL_CHECK && !name.includes(process.env.VISUAL_CHECK)) return;
  await run(); result.checks.push(name); console.log('PASS ' + name);
}
async function capture(page, name) {
  const path = resolve(output, name + '.png');
  await page.screenshot({ path, animations: 'disabled' }); result.screenshots.push(path);
}
async function bounds(page, name) {
  const geometry = await page.evaluate(() => {
    const sheet = [...document.querySelectorAll('.modal-sheet')].at(-1);
    const box = sheet?.getBoundingClientRect();
    const viewport = visualViewport;
    return { width: innerWidth, height: viewport?.height ?? innerHeight, offset: viewport?.offsetTop ?? 0,
      overflow: document.documentElement.scrollWidth > innerWidth + 1,
      sheet: box ? { top: box.top, bottom: box.bottom, left: box.left, right: box.right, height: box.height,
        overflow: sheet.scrollWidth > sheet.clientWidth + 1 } : null };
  });
  result.geometry.push({ name, ...geometry });
  assert.equal(geometry.overflow, false, name + ': document overflow');
  if (geometry.sheet) {
    const sheet = geometry.sheet;
    assert.ok(sheet.top >= geometry.offset + 15, name + ': top edge ' + JSON.stringify(geometry));
    assert.ok(sheet.bottom <= geometry.offset + geometry.height - 7, name + ': bottom edge ' + JSON.stringify(geometry));
    assert.ok(sheet.left >= 7 && sheet.right <= geometry.width - 7, name + ': side edges');
    assert.equal(sheet.overflow, false, name + ': sheet overflow');
  }
  return geometry;
}
async function choose(page, label) {
  await page.getByRole('button', { name: 'افزودن سریع', exact: true }).click();
  await page.locator('#quick-add-menu').getByRole('button', { name: label, exact: true }).click();
}
async function quickFinance(page) {
  await choose(page, 'تراکنش مالی');
  await page.locator('#quick-add-menu').getByRole('button', { name: 'هزینه', exact: true }).click();
  await page.locator('.tx-simple').waitFor();
}
async function focusInside(page, selector = '.modal-sheet') {
  for (const key of ['Tab', 'Shift+Tab']) for (let index = 0; index < 16; index++) {
    await page.keyboard.press(key);
    assert.ok(await page.locator(selector).last().evaluate(element => element.contains(document.activeElement)), 'focus escaped ' + selector);
  }
}
try {
  for (const width of [320, 360, 390, 768, 1440]) for (const theme of ['light', 'dark']) {
    await check(`pages ${width} ${theme}`, async () => {
      for (const route of ['hub', 'sections', 'transactions', 'accounts', 'tasks']) {
        const page = await session(route, width, theme);
        await bounds(page, `${route}-${width}-${theme}`);
        const small = await page.locator('button:visible').evaluateAll(nodes => nodes.filter(node => !node.closest('[inert]')).flatMap(node => {
          const box = node.getBoundingClientRect();
          return box.width < 43.5 || box.height < 43.5 ? [{ name: node.getAttribute('aria-label') || node.innerText, width: box.width, height: box.height }] : [];
        }));
        assert.deepEqual(small, [], route + ': touch targets');
        const nav = await page.locator('.floating-access').boundingBox();
        assert.ok(844 - nav.y - nav.height <= 5, 'web bar should sit close to bottom');
        assert.ok(nav.x >= 0 && nav.x + nav.width <= width, 'bar fits viewport');
        const colors = await page.evaluate(() => ({ page: getComputedStyle(document.body).backgroundColor,
          nav: getComputedStyle(document.querySelector('.floating-navigation')).backgroundColor }));
        assert.notEqual(colors.nav, colors.page, 'bar has its own surface');
        await capture(page, `${route}-${width}-${theme}`);
        if (route === 'hub') {
          await page.getByRole('button', { name: 'افزودن سریع', exact: true }).click();
          const menu = await page.locator('#quick-add-menu').boundingBox();
          assert.ok(menu.y >= 0 && menu.y + menu.height < nav.y, 'menu stays above navigation');
          await capture(page, `menu-${width}-${theme}`);
          await page.locator('#quick-add-menu').getByRole('button', { name: 'کار خانه', exact: true }).click();
          await page.getByRole('dialog', { name: 'کار جدید', exact: true }).waitFor();
          const sheet = await bounds(page, `task-${width}-${theme}`);
          assert.ok(sheet.sheet.height < 700, 'short form must not fill the screen');
          await capture(page, `task-${width}-${theme}`);
        }
        await page.context().close();
      }
    });
    await check(`financial form ${width} ${theme}`, async () => {
      const page = await session('hub', width, theme);
      await quickFinance(page);
      await bounds(page, `transaction-${width}-${theme}`);
      await capture(page, `transaction-${width}-${theme}`);
      await page.context().close();
    });
  }
  await check('task form same density from ordinary and quick entry', async () => {
    const ordinary = await session('tasks');
    await ordinary.getByRole('button', { name: 'ثبت کار جدید', exact: true }).click();
    const a = await bounds(ordinary, 'task-ordinary');
    await capture(ordinary, 'task-ordinary-360-light');
    const quick = await session();
    await choose(quick, 'کار خانه');
    await quick.getByRole('dialog', { name: 'کار جدید', exact: true }).waitFor();
    const b = await bounds(quick, 'task-quick');
    assert.ok(Math.abs(a.sheet.height - b.sheet.height) <= 1, 'entry route changes form geometry');
    await ordinary.getByLabel('عنوان کار', { exact: true }).fill('پیش‌نویس محفوظ');
    await focusInside(ordinary);
    await ordinary.keyboard.press('Escape');
    assert.equal(await ordinary.locator('.modal-overlay').count(), 0);
    await ordinary.context().close(); await quick.context().close();
  });
  await check('glass navigation, all four home cards and personal pins keep their destinations', async () => {
    for (const theme of ['light', 'dark']) {
      const page = await session('hub', 360, theme);
      const glass = await page.locator('.floating-navigation').evaluate(node => {
        const css = getComputedStyle(node);
        return { background: css.backgroundColor, filter: css.backdropFilter, border: css.borderTopStyle };
      });
      assert.ok(glass.filter.includes('blur'), 'glass has blur');
      assert.match(glass.background, /rgba\(/, 'glass remains translucent');
      assert.ok(glass.background.includes(theme === 'light' ? '0.92' : '0.94'), 'glass has high opacity for legibility');
      for (const section of ['transaction', 'wallets', 'budget', 'dues']) {
        await page.locator(`[data-billboard-tab="${section}"]`).click();
        assert.equal(await page.locator('.home-billboard-deck').getAttribute('data-billboard-active'), section);
        await capture(page, `billboard-${section}-${theme}`);
      }
      const pins = await page.locator('[data-home-shortcut]').count();
      await page.locator('[data-shortcut-id="chores"] .home-pin-button').click();
      await page.waitForFunction(count => document.querySelectorAll('[data-home-shortcut]').length === count - 1, pins);
      await page.locator('.floating-navigation button').nth(1).click();
      await page.locator('.page-visit[data-route="sections"]:not([hidden])').waitFor();
      await page.locator('[data-module-id="chores"] .home-pin-button').click();
      await page.locator('.floating-navigation button').first().click();
      await page.locator('.page-visit[data-route="hub"]:not([hidden])').waitFor();
      await page.waitForFunction(count => document.querySelectorAll('.page-visit:not([hidden]) [data-home-shortcut]').length === count, pins);
      await page.context().close();
    }
  });
  await check('offline pins stay current between retained Home and Sections without a server write', async () => {
    const page = await session('hub', 360, 'light', 'offline');
    const current = () => page.locator('.page-visit:not([hidden])');
    const original = await page.evaluate(async () => (await fetch('/api/v1/members/me/home-preferences')).json());
    const pins = await current().locator('[data-home-shortcut]').count();
    await current().locator('[data-shortcut-id="chores"] .home-pin-button').click();
    await page.locator('.floating-navigation button').nth(1).click();
    await page.locator('.page-visit[data-route="sections"]:not([hidden])').waitFor();
    const pin = current().locator('[data-module-id="chores"] .home-pin-button');
    assert.equal(await pin.getAttribute('aria-pressed'), 'false');
    await pin.click();
    await page.locator('.floating-navigation button').first().click();
    await page.waitForFunction(count => document.querySelectorAll('.page-visit:not([hidden]) [data-home-shortcut]').length === count, pins);
    assert.deepEqual(await page.evaluate(async () => (await fetch('/api/v1/members/me/home-preferences')).json()), original);
    await page.context().close();
  });
  for (const width of [320, 360, 390, 768, 1440]) for (const theme of ['light', 'dark']) {
    await check(`expense picker ${width} ${theme}`, async () => {
      const page = await session('hub', width, theme);
      await quickFinance(page);
      const trigger = page.locator('.tx-simple').getByRole('button', { name: 'دسته‌بندی تراکنش', exact: true });
      await trigger.click();
      const picker = page.getByRole('dialog', { name: 'دسته‌بندی هزینه', exact: true });
      await picker.waitFor();
      await bounds(page, `expense-picker-${width}-${theme}`);
      assert.ok(await picker.locator('[data-expense-category="pet"]').count(), 'last parent is present');
      const tiny = await picker.locator('button').evaluateAll(nodes => nodes.filter(node => {
        const box = node.getBoundingClientRect(); return box.width < 43.5 || box.height < 43.5;
      }).map(node => node.innerText));
      assert.deepEqual(tiny, []);
      await capture(page, `expense-picker-${width}-${theme}`);
      await picker.getByRole('searchbox').fill('دامپزشکی');
      await picker.getByRole('button', { name: 'دامپزشکی و واکسن', exact: true }).click();
      await picker.waitFor({ state: 'hidden' });
      await page.waitForFunction(() => document.activeElement?.classList.contains('expense-category-trigger'));
      assert.ok((await trigger.textContent()).includes('دامپزشکی و واکسن'));
      await page.context().close();
    });
  }
  await check('expense choices cover every parent, custom labels and details; keyboard cancel keeps draft and save uses one transaction', async () => {
    const page = await session('hub', 360);
    await quickFinance(page);
    const form = page.locator('.tx-simple');
    const before = await page.evaluate(async () => (await fetch('/api/v1/transactions')).json());
    await form.locator('input.tx-amount').fill('120');
    await form.getByRole('button', { name: 'دسته‌بندی تراکنش', exact: true }).click();
    const picker = page.getByRole('dialog', { name: 'دسته‌بندی هزینه', exact: true });
    await picker.waitFor();
    assert.ok(await picker.locator('.expense-category-group').count() >= 17, 'all parents are present');
    assert.ok(await picker.locator('.expense-category-details button').count() > 90, 'details cover household costs');
    await capture(page, 'expense-categories-360');
    await picker.getByRole('searchbox').fill('دندان پزشكي');
    await focusInside(page, '.expense-category-sheet');
    await capture(page, 'expense-search-dental');
    await picker.getByRole('button', { name: 'دندان‌پزشکی', exact: true }).click();
    await picker.waitFor({ state: 'hidden' });
    assert.ok((await form.locator('input.tx-amount').inputValue()).length > 0);
    assert.ok((await form.getByRole('button', { name: 'دسته‌بندی تراکنش', exact: true }).textContent()).includes('دندان‌پزشکی'));
    await form.getByRole('button', { name: 'دسته‌بندی تراکنش', exact: true }).click();
    await picker.getByRole('searchbox').fill('چیزی پیدا نشود');
    await picker.getByRole('status').waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('.modal-overlay').count(), 1, 'Escape closes only category layer');
    assert.deepEqual(await page.evaluate(async () => (await fetch('/api/v1/transactions')).json()), before, 'choosing a category never saves finance');
    const wallet = await form.getByRole('combobox', { name: 'حساب تراکنش', exact: true }).locator('option').evaluateAll(options => options.find(option => option.value && option.textContent.includes('نقد'))?.value);
    assert.ok(wallet);
    await form.getByRole('combobox', { name: 'حساب تراکنش', exact: true }).selectOption(wallet);
    await form.getByRole('button', { name: 'ثبت هزینه', exact: true }).click();
    await form.waitFor({ state: 'hidden' });
    const after = await page.evaluate(async () => (await fetch('/api/v1/transactions')).json());
    assert.equal(after.length, before.length + 1);
    const created = after.find(row => !before.some(old => old.id === row.id));
    assert.equal(created.category, 'health');
    const labels = await page.evaluate(async () => (await fetch('/api/v1/subcategories')).json());
    assert.equal(labels.find(row => row.id === created.subcategory_id)?.name, 'دندان‌پزشکی');
    await page.context().close();
  });
  await check('custom expense choices and editable English or empty labels keep stored identities and recover from a failed save', async () => {
    const page = await session('hub', 360);
    const api = async (path, method = 'GET', body) => page.evaluate(async ({ path, method, body }) => {
      const response = await fetch('/api/v1' + path, { method, headers: { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body) });
      if (!response.ok) throw new Error('Fixture API failed: ' + response.status);
      return response.json();
    }, { path, method, body });
    const own = await api('/custom-categories', 'POST', { name: 'هزینهٔ باغ نمونه', type: 'expense' });
    const detail = 'هرس درخت نمونه';
    await api('/subcategories', 'POST', { category: own.id, name: detail });
    await page.reload();
    await page.waitForFunction(() => window.__COPY_PREVIEW_OBSERVED__ === true);
    await quickFinance(page);
    const form = page.locator('.tx-simple'), trigger = form.getByRole('button', { name: 'دسته‌بندی تراکنش', exact: true });
    const picker = page.getByRole('dialog', { name: 'دسته‌بندی هزینه', exact: true });
    await form.locator('input.tx-amount').fill('120');
    const draftAmount = await form.locator('input.tx-amount').inputValue();
    const wallet = (await api('/accounts')).find(row => row.kind === 'wallet');
    await form.getByRole('combobox', { name: 'حساب تراکنش', exact: true }).selectOption(wallet.id);
    await trigger.click();
    await picker.getByRole('searchbox').fill('هرس');
    await picker.getByRole('button', { name: detail, exact: true }).click();
    assert.ok((await trigger.textContent()).includes('هزینهٔ باغ نمونه'));
    const original = await api('/transactions');
    await page.route('**/api/v1/transactions', route => route.request().method() === 'POST'
      ? route.fulfill({ status: 503, json: { error: 'SERVER', message: 'Synthetic save failure' } }) : route.continue());
    await form.locator('.tx-simple-save').click();
    await page.locator('.toast:not(.hidden)').waitFor();
    assert.ok((await trigger.textContent()).includes(detail), 'failed save clears the chosen detail');
    assert.equal(await form.getByRole('combobox', { name: 'حساب تراکنش', exact: true }).inputValue(), wallet.id);
    assert.equal(await form.locator('input.tx-amount').inputValue(), draftAmount);
    assert.equal((await api('/transactions')).length, original.length);
    await page.unroute('**/api/v1/transactions');
    const catalog = await (await fetch(base + '/__copy/catalog')).json();
    const entry = catalog.entries.find(row => row.file.endsWith('/expenseCategoryChoices.ts') && row.text === 'دندان‌پزشکی');
    assert.ok(entry, 'preset labels are in Copy Studio');
    for (const text of ['Dental care', '']) {
      await trigger.click();
      await picker.getByRole('searchbox').fill('دندان');
      const option = picker.locator('[data-expense-category="health"] .expense-category-details button');
      await page.evaluate(draft => window.postMessage({ type: 'copy-drafts', drafts: [draft] }, location.origin),
        { id: entry.id, original: entry.text, text, matchingIds: [entry.id], tokens: [] });
      await page.waitForFunction(text => document.querySelector('[data-expense-category="health"] .expense-category-details button')?.textContent === text, text);
      await option.click();
      await picker.waitFor({ state: 'hidden' });
    }
    await form.locator('.tx-simple-save').click();
    await form.waitFor({ state: 'hidden' });
    const rows = await api('/transactions');
    assert.equal(rows.length, original.length + 1);
    const created = rows.find(row => !original.some(old => old.id === row.id));
    assert.equal(created.category, 'health');
    assert.equal((await api('/subcategories')).find(row => row.id === created.subcategory_id).name, 'دندان‌پزشکی');
    await page.context().close();
  });
  for (const label of ['قلم خرید', 'رویداد خانوادگی', 'وعدهٔ غذایی']) await check('quick sheet ' + label, async () => {
    const page = await session();
    await choose(page, label);
    await page.locator('.modal-sheet').waitFor();
    await bounds(page, label); await capture(page, 'quick-' + ({ 'قلم خرید': 'shopping', 'رویداد خانوادگی': 'activity', 'وعدهٔ غذایی': 'meal' })[label]);
    await page.context().close();
  });
  await check('keyboard and offset viewport contain financial and task sheets, keep drafts and calendar focus', async () => {
    for (const kind of ['transaction', 'task']) {
      const page = await session();
      if (kind === 'transaction') await quickFinance(page); else {
        await choose(page, 'کار خانه');
        await page.getByRole('dialog', { name: 'کار جدید', exact: true }).waitFor();
      }
      const input = kind === 'transaction' ? page.locator('.tx-simple input.tx-amount') : page.getByLabel('عنوان کار', { exact: true });
      await input.fill(kind === 'transaction' ? '123' : 'پیش‌نویس محفوظ');
      const draftBeforeKeyboard = await input.inputValue();
      await page.evaluate(() => {
        Object.defineProperty(visualViewport, 'height', { configurable: true, value: 430 });
        Object.defineProperty(visualViewport, 'offsetTop', { configurable: true, value: 35 });
        visualViewport.dispatchEvent(new Event('resize'));
      });
      await page.waitForFunction(() => document.documentElement.style.getPropertyValue('--app-viewport-height') === '430px');
      await bounds(page, 'keyboard-' + kind); await capture(page, 'keyboard-' + kind);
      await focusInside(page);
      assert.equal(await input.inputValue(), draftBeforeKeyboard, 'draft lost');
      await page.evaluate(() => {
        Object.defineProperty(visualViewport, 'height', { configurable: true, value: 844 });
        Object.defineProperty(visualViewport, 'offsetTop', { configurable: true, value: 0 });
        visualViewport.dispatchEvent(new Event('resize'));
      });
      if (kind === 'transaction') {
        await page.locator('.tx-simple-details > summary').click();
        await page.locator('.tx-simple .date-field').first().click();
        await page.locator('.dp-box').waitFor(); await focusInside(page, '.dp-box');
        await page.keyboard.press('Escape');
        assert.equal(await page.locator('.dp-overlay').count(), 0);
        assert.equal(await page.locator('.modal-overlay').count(), 1);
      }
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('.modal-overlay').count(), 0);
      await page.context().close();
    }
  });
  for (const scenario of ['empty-owner', 'errors', 'offline']) await check('state ' + scenario, async () => {
    const page = await session('hub', 360, 'light', scenario);
    await bounds(page, 'state-' + scenario); await capture(page, 'state-' + scenario);
    await page.context().close();
  });
  assert.deepEqual(result.errors, []); assert.deepEqual(result.externalRequests, []);
} catch (error) {
  result.failure = error.stack;
  if (lastPage && !lastPage.isClosed()) await capture(lastPage, 'failure').catch(() => {});
  process.exitCode = 1;
} finally {
  await browser.close(); await workbench.close();
  await writeFile(resolve(output, 'result.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ checks: result.checks.length, screenshots: result.screenshots.length, failure: result.failure ?? null }));
}
