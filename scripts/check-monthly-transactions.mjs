// Only the in-memory Copy Studio is used. Keep dates deterministic across Nowruz.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createWorkbench } from './copy-workbench/server.mjs';

const studio = await createWorkbench();
const base = studio.origin;
const errors = [];
let browser;
try {
  await studio.initialized;
  assert.ok(studio.status().ready, studio.status().message);
  browser = await chromium.launch({ channel: 'msedge', headless: true });
  const context = await browser.newContext({ viewport: { width: 375, height: 812 }, reducedMotion: 'reduce', timezoneId: 'UTC' });
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (/^https?:/.test(url.protocol) && url.origin !== base) {
      errors.push(url.origin);
      return route.abort();
    }
    return route.continue();
  });
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(15000);
  await page.goto(base);
  const token = await page.evaluate(() => window.__COPY_WORKBENCH__.csrfToken);
  const response = await context.request.post(base + '/__copy/preview', {
    headers: { Origin: base, 'X-Copy-Workbench-Token': token }, data: { scenarioId: 'full-member', route: 'transactions' },
  });
  assert.equal(response.status(), 200);
  const preview = base + (await response.json()).url;
  const list = page.locator('.page-visit:not([hidden]) .tx-monthly');
  const rows = list.locator('.tx-item');
  const summary = list.locator('.tx-overview');
  const month = list.getByLabel('ماه تراکنش‌ها');
  const year = list.getByLabel('سال تراکنش‌ها');
  const button = name => list.getByRole('button', { name, exact: true });
  const search = list.locator('input[type=search]');
  const snapshot = async (count, income, expense, net) => {
    await summary.waitFor().catch(async error => {
      console.error({ reads, errors, text: (await page.locator('body').innerText()).slice(-450) });
      throw error;
    });
    if (await rows.count() !== count) console.error({ reads, errors, text: (await list.innerText()).slice(-450), year: await year.inputValue(), month: await month.inputValue() });
    assert.equal(await rows.count(), count);
    assert.deepEqual(await summary.locator('bdi').allTextContents(), [income, expense, net]);
    assert.equal(await summary.locator('.tx-balance span').last().innerText(), `${count.toLocaleString('fa-IR')} تراکنش`);
  };
  let unblock;
  const loading = new Promise(resolve => { unblock = resolve; });
  let reads = 0, owner;
  await page.addInitScript(() => {
    document.addEventListener('click', event => {
      if (event.target.closest('.tx-monthly .empty-state button')) window.retryClicked = true;
    }, true);
  });
  await page.route(base + '/api/v1/transactions', async route => {
    reads++;
    await loading;
    if (!await page.evaluate(() => window.retryClicked)) return route.fulfill({ status: 500, json: { error: 'SERVER_ERROR' } });
    const response = await route.fetch();
    const [income, expense, rent] = await response.json();
    owner = rent.member_id;
    const date = '2025-03-21';
    const json = [
      { ...income, date, amount: '10000000' },
      { ...rent, date, amount: '1250000' },
      { ...expense, date: '2025-03-20', amount: '0.25' },
      { ...expense, date, id: 'cf000000-0000-4000-8000-000000009999', family_id: 'other-family', amount: '52000' },
      ...Array.from({ length: 15 }, (_, i) => ({ ...expense, date, amount: '250000',
        id: `cf000000-0000-4000-8000-${String(8000 + i).padStart(12, '0')}`,
        note: i ? `خرید ${i}` : 'خرید بسیار طولانی '.repeat(16) })),
    ];
    return route.fulfill({ response, json });
  });
  await page.clock.setFixedTime('2025-03-20T20:29:59Z');
  await page.goto(preview, { waitUntil: 'domcontentloaded' });
  try {
    await list.getByText('در حال دریافت تراکنش‌ها…').waitFor();
    assert.equal(await summary.count(), 0);
  } finally { unblock(); }
  await list.getByRole('alert').waitFor();
  assert.equal(await summary.count(), 0);
  await button('تلاش دوباره').click();
  await snapshot(1, '۰', '۰.۲۵', '-۰.۲۵');
  assert.equal(await year.inputValue(), '1403');
  await search.fill('۰٫۲۵');
  await snapshot(1, '۰', '۰.۲۵', '-۰.۲۵');
  await search.fill('');
  const resume = async utc => {
    await page.clock.setFixedTime(utc);
    const refresh = page.waitForResponse(base + '/api/v1/transactions');
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await refresh.catch(async error => { console.error(reads, (await page.locator('body').innerText()).slice(-400)); throw error; });
  };
  await resume('2025-03-20T20:30:00Z');
  await page.waitForFunction(() => document.querySelector('.tx-monthly select')?.value === '1');
  await snapshot(17, '۱۰,۰۰۰,۰۰۰', '۵,۰۰۰,۰۰۰', '۵,۰۰۰,۰۰۰');
  assert.equal(await summary.locator('.tx-outgoing i').evaluate(el => el.style.width), '50%');
  await button('ماه قبل').click();
  await snapshot(1, '۰', '۰.۲۵', '-۰.۲۵');
  assert.equal(await month.inputValue(), '12');
  await month.selectOption('11');
  await resume('2025-03-20T20:29:59Z');
  await snapshot(0, '۰', '۰', '۰');
  assert.equal(await month.inputValue(), '11');
  await resume('2025-03-20T20:30:01Z');
  await snapshot(0, '۰', '۰', '۰');
  await month.selectOption('12');
  const initialReads = reads;
  await button('ماه بعد').click();
  assert.equal(await year.inputValue(), '1404');
  await year.selectOption('1402');
  await snapshot(0, '۰', '۰', '۰');
  await button('نمایش همهٔ ماه‌ها').click();
  await snapshot(18, '۱۰,۰۰۰,۰۰۰', '۵,۰۰۰,۰۰۰.۲۵', '۴,۹۹۹,۹۹۹.۷۵');
  await button('بازگشت به نمای ماهانه').click();
  await button('این ماه').click();
  assert.equal(await month.inputValue(), '1');
  await month.selectOption('2');
  await snapshot(0, '۰', '۰', '۰');
  await month.selectOption('1');
  await search.fill('اجاره');
  await snapshot(1, '۰', '۱,۲۵۰,۰۰۰', '-۱,۲۵۰,۰۰۰');
  await button('درآمد').click();
  await snapshot(0, '۰', '۰', '۰');
  await search.fill('');
  await snapshot(1, '۱۰,۰۰۰,۰۰۰', '۰', '۱۰,۰۰۰,۰۰۰');
  await button('همه').click();
  await button('فیلتر').click();
  const modal = page.locator('.modal-sheet:visible');
  await modal.getByLabel('عضو خانواده').selectOption(owner);
  await modal.getByRole('button', { name: 'اعمال', exact: true }).click();
  await snapshot(1, '۰', '۱,۲۵۰,۰۰۰', '-۱,۲۵۰,۰۰۰');
  await button('پاک‌کردن فیلترها').click();
  await snapshot(17, '۱۰,۰۰۰,۰۰۰', '۵,۰۰۰,۰۰۰', '۵,۰۰۰,۰۰۰');
  assert.equal(reads, initialReads, 'changing filters must not reload transactions');
  console.log('PASS loading, retry, Tehran rollover, selection, range, chart, type, search, member');
  for (const [width, height, theme] of [[320, 640, 'light'], [375, 812, 'dark'], [568, 320, 'dark'], [812, 375, 'light'], [1280, 850, 'dark']]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
    await list.evaluate(async el => {
      el.closest('.page-scroll').scrollTop = 0;
      await document.fonts.ready;
      await new Promise(resolve => requestAnimationFrame(resolve));
    });
    const layout = await list.evaluate(el => {
      const box = selector => el.querySelector(selector).getBoundingClientRect();
      const overflow = [...el.querySelectorAll('.tx-filter-panel,.tx-month-controls,.tx-item,.tx-footer,.tx-overview,.list-toolbar,.seg-control')]
        .filter(node => node.scrollWidth > node.clientWidth + 1).map(node => node.className);
      return { rtl: getComputedStyle(el).direction, overflow, card: box('.tx-item').height,
        bar: box('.tx-overview').height, inline: box('.tx-date-time').bottom > box('.tx-amount').top };
    });
    console.log(width, theme, layout);
    await page.screenshot({ path: `.local-test/ky008-${width}.png` });
    assert.equal(layout.rtl, 'rtl');
    assert.deepEqual(layout.overflow, []);
    assert.ok(layout.inline);
    assert.ok(layout.card < 95);
    if (height < 480) {
      const dock = await page.locator('.floating-navigation').boundingBox();
      const bar = await summary.boundingBox();
      assert.ok(bar.y + bar.height <= dock.y - 4, 'summary behind dock');
      await page.locator('.floating-quick-add').click();
      const menu = await page.locator('.quick-add-menu.is-open').boundingBox();
      assert.ok(menu.x >= 0 && menu.x + menu.width <= width, 'quick-add menu off screen');
      await page.keyboard.press('Escape');
    }
    await list.evaluate(el => { el.closest('.page-scroll').scrollTop = 420; });
    assert.ok(await summary.evaluate(el => Math.abs(el.getBoundingClientRect().top - el.closest('.page-scroll').getBoundingClientRect().top) <= 1));
    assert.ok(await rows.first().evaluate(el => el.getBoundingClientRect().top < el.closest('.page-scroll').getBoundingClientRect().top));
  }
  await rows.nth(6).focus();
  for (let i = 0; i < 5; i++) {
    await page.keyboard.press('Shift+Tab');
    const focus = await summary.evaluate(el => ({ top: document.activeElement.getBoundingClientRect().top,
      bar: el.getBoundingClientRect().bottom, target: document.activeElement.className }));
    assert.ok(focus.top >= focus.bar, JSON.stringify(focus));
  }
  if (await page.locator('.currency-unit:focus').count()) await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Enter');
  await page.locator('.tx-detail-sheet:visible').waitFor();
  assert.deepEqual(errors, []);
  console.log('PASS scrolling, keyboard, details, no external traffic or uncaught errors');
} finally { await browser?.close(); await studio.close(); }
