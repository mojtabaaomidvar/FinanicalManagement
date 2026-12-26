// Run after management:build. Both surfaces use isolated fixtures, never a real backend.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { createWorkbench } from './copy-workbench/server.mjs';

const browser = await chromium.launch({ channel: 'msedge', headless: true });
const errors = [];
const newPage = async width => {
  const page = await browser.newPage({ viewport: { width, height: 820 }, serviceWorkers: 'block', timezoneId: 'Asia/Tehran', reducedMotion: 'reduce' });
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(15000);
  return page;
};

async function management() {
  const page = await newPage(375);
  let plan;
  const settings = { environment: {}, features: { tasks: 'disabled' }, flags: {}, runtime_supported: true,
    feature_controls_supported: true, feature_notices_supported: true, runtime_applied: true, revision: '1',
    feature_notices: { tasks: { message: 'نمونهٔ کنترل دسترسی', show_in_menu: false } } };
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== 'http://127.0.0.1:5991') return route.abort();
    if (!url.pathname.startsWith('/management/api/')) return route.fulfill({ path: '.local-test/management-web' + url.pathname });
    const path = url.pathname.slice('/management/api'.length);
    if (path === '/session') return route.fulfill({ json: {authenticated:true, role:'owner', mode:'demo', username:'sample'} });
    if (path === '/jobs') return route.fulfill({ json: { items: [] } });
    if (path === '/state/settings') return route.fulfill({ json: settings });
    if (path === '/plans') {
      plan = route.request().postDataJSON();
      return route.fulfill({ json: { id:'fixture', operation:plan, demo:true, expires_at:Date.now()/1000+180 } });
    }
    return route.fulfill({ status:503, json:{} });
  });
  await page.goto('http://127.0.0.1:5991/management.html');
  await page.locator('nav').getByText('تنظیمات برنامه', {exact:true}).click();
  const field = page.locator('select[aria-labelledby="mg-feature-tasks"]');
  await field.selectOption('premium');
  const details = page.locator('div:has(> label > #mg-feature-tasks) > details');
  await details.locator('summary').click();
  await details.getByLabel('شروع محدودیت').fill('2027-05-06T12:15');
  await details.getByLabel('پایان محدودیت').fill('2027-05-05T12:15');
  const submit = page.getByText('بررسی و ذخیرهٔ تغییرها', {exact:true});
  await submit.click();
  await details.locator('[role=alert]:focus').waitFor();
  assert.equal(plan, undefined);
  await details.getByLabel('پایان محدودیت').fill('2027-05-07T12:15');
  await details.getByLabel('مقصد دکمهٔ اصلی').selectOption('settings');
  await details.getByLabel('عنوان پیام').fill('عنوان آزمایشی');
  await details.locator('.feature-notice').getByText('عنوان آزمایشی').waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await submit.click();
  await page.locator('dialog').getByText('عنوان آزمایشی').waitFor();
  assert.equal(plan.values.feature_tasks, 'premium');
  assert.equal(plan.expected, settings.revision);
  assert.deepEqual(JSON.parse(plan.values.notice_tasks), { message:'نمونهٔ کنترل دسترسی', show_in_menu:false, title:'عنوان آزمایشی',
    starts_at:'2027-05-06T08:45:00.000Z', ends_at:'2027-05-07T08:45:00.000Z', destination:'settings' });
  assert.equal(Object.keys(plan.values).length,2);
  await page.close();
  console.log('management: mobile, validation focus, schedule, preview and plan OK');
}

async function pwa() {
  const workbench = await createWorkbench();
  try {
    await workbench.initialized;
    assert.ok(workbench.status().ready, workbench.status().message);
    const catalog = await (await fetch(workbench.origin + '/__copy/catalog')).json();
    const entries = catalog.entries.filter(e => /\/(NoticeFields|FeatureNotice|useFeatureAccess|featureGate)\.tsx?$/.test(e.file));
    for (const text of ['عنوان پیام', 'شروع محدودیت', 'وضعیت دسترسی', 'تلاش دوباره', 'رفتن به تنظیمات', 'در حال بررسی دسترسی…'])
      assert.ok(entries.some(e => e.text === text), text);
    console.log('catalog:', entries.length, 'feature entries');
    const page = await newPage(1280);
    let fail = false;
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin !== workbench.origin) return route.abort();
      if (url.pathname !== '/api/v1/auth/feature-access') return route.continue();
      if (fail) return route.fulfill({status:503,json:{error:'TEST'}});
      const response = await route.fetch();
      const data = await response.json();
      for (const row of data.features) {
        if (row.feature === 'tasks') Object.assign(row,{state:'restricted',notice:{show_in_menu:false}});
        if (row.feature === 'transactions') Object.assign(row,{state:'premium',notice:{title:'عنوان آزمایشی',destination:'settings',primary:'بررسی تنظیمات'}});
        if (row.feature === 'shopping') Object.assign(row,{state:'read_only',notice:{title:'فقط نمایش خرید'}});
        if (row.feature === 'assistant') Object.assign(row,{state:'disabled',notice:{title:'توقف دستیار',primary_enabled:false}});
      }
      await route.fulfill({response,json:data});
    });
    await page.goto(workbench.origin);
    const preview = route => page.evaluate(async route => (await (await fetch('/__copy/preview',{ method:'POST',
      headers:{'Content-Type':'application/json','X-Copy-Workbench-Token':window.__COPY_WORKBENCH__.csrfToken},
      body:JSON.stringify({scenarioId:'full-owner',route}) })).json()).url, route);
    const url = await preview('hub');
    const direct = await preview('reports');
    assert.ok(url);
    assert.ok(direct);
    await page.goto(workbench.origin+url);
    await page.waitForFunction(() => window.__COPY_PREVIEW_OBSERVED__ === true, null, {timeout:30000});
    const go = route => page.evaluate(route => window.dispatchEvent(new CustomEvent('copy-workbench:navigate',{detail:{route}})),route);
    const active = route => page.locator(`.page-visit[data-route="${route}"]:not([hidden])`);
    await page.locator('[data-nav-group="money"]').click();
    await page.locator('[data-home-module="transactions"]').click();
    await page.getByText('عنوان آزمایشی',{exact:true}).waitFor();
    assert.equal(await active('transactions').count(),0);
    await page.getByText('بررسی تنظیمات',{exact:true}).click();
    await active('settings').waitFor();
    await go('hub');
    await active('hub').waitFor();
    await page.locator('[data-nav-group="daily"]').click();
    await page.locator('[data-home-module="shopping"]').waitFor();
    assert.equal(await page.locator('[data-home-module="chores"]').count(),0);
    await page.locator('[data-home-module="shopping"]').click();
    await active('shopping').waitFor();
    await page.locator('.floating-quick-add').click();
    await page.locator('.quick-add-item').click();
    await page.getByText('فقط نمایش خرید',{exact:true}).waitFor();
    await page.keyboard.press('Escape');
    await page.locator('.feature-notice').waitFor({state:'hidden'});
    await page.locator('.companion-stage').click();
    await page.getByText('توقف دستیار',{exact:true}).waitFor();
    assert.ok(await page.locator('.feature-notice-actions button').first().isDisabled());
    await page.locator('.feature-notice-actions button').last().click();
    await page.locator('.feature-notice').waitFor({state:'hidden'});
    await page.setViewportSize({width:375,height:812});
    await go('reports');
    await page.getByText('عنوان آزمایشی',{exact:true}).waitFor();
    assert.equal(await active('reports').count(),0);
    await page.keyboard.press('Escape');
    await active('hub').waitFor();
    fail = true;
    await go('accounts');
    await page.locator('.feature-status').getByText('تلاش دوباره').waitFor();
    assert.equal(await active('accounts').count(),0);
    fail = false;
    await page.locator('.feature-status').getByText('تلاش دوباره').click();
    await active('accounts').waitFor();
    await page.goto(workbench.origin + direct + '#/reports');
    await page.getByText('عنوان آزمایشی',{exact:true}).waitFor();
    assert.equal(await page.locator('[data-route="reports"]').count(), 0);
    await page.reload();
    await page.getByText('عنوان آزمایشی',{exact:true}).waitFor();
    assert.equal(await page.locator('[data-route="reports"]').count(), 0);
    await page.close();
    console.log('PWA: menu, custom action, hidden item, read-only, quick add, assistant, direct route, reload, escape, error and retry OK');
  } finally { await workbench.close(); }
}

try {
  if (!process.argv.includes('--pwa')) await management();
  if (!process.argv.includes('--management')) await pwa();
  assert.deepEqual(errors, []);
} finally { await browser.close(); }
