// KY-020: use only the isolated, in-memory Copy Studio app.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { buildPortablePreview } from './copy-workbench/portable-runtime.mjs';

const output = resolve('.local-test/offline-actions');
const packages = resolve('.local-test/copy-workbench/portable-packages');
const packageId = 'ky020-offline-actions';
await Promise.all([output, packages].map(path => mkdir(path, { recursive: true })));
const catalog = { entries: [] };
await writeFile(resolve(packages, packageId + '.json'), JSON.stringify(catalog));
const preview = await buildPortablePreview(resolve('.'), { packageId, ...catalog }, { catalog });
const script = text => '<script>' + text.replace(/<\/script/gi, '<\\/script') + '</script>';
const settings = { portable: true, packageId, session: packageId, route: 'bills',
  routeInfo: preview.routes.find(row => row.id === 'bills'), scenario: preview.scenarios.find(row => row.id === 'full-owner') };
const html = preview.html.replace('</head>', () => '<style>' + preview.appCSS.replace(/<\/style/gi, '<\\/style') + '</style></head>')
  .replace('</body>', () => script('window.__COPY_PREVIEW__=' + JSON.stringify(settings).replaceAll('<', '\\u003c') + ';')
    + script(preview.fixturesJS) + script(preview.adapterJS) + script(preview.bridgeJS)
    + script('(async()=>{await window.__COPY_PREVIEW_READY__;' + preview.appJS + '})();') + '</body>');
assert.ok(html.includes("connect-src 'none'"));
const file = resolve(output, 'index.html');
await writeFile(file, html);

async function connection(page, online) {
  await page.context().setOffline(!online);
  // The portable runtime fixes navigator.onLine to true by default.
  await page.evaluate(value => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value });
    window.dispatchEvent(new Event(value ? 'online' : 'offline'));
  }, online);
  await page.locator('.offline-bar:visible').waitFor({ state: online ? 'hidden' : 'visible' });
}

async function instrument(page, action) {
  await page.evaluate(test => {
    const previous = window.fetch;
    window.writes = [];
    window.fetch = async (input, init) => {
      const path = String(input.url ?? input).split('?')[0];
      const method = init?.method ?? input.method ?? 'GET';
      const target = path.match(/\/(pay|unpay|cancel|members|relation)$/)?.[1];
      if (target && method !== 'GET') {
        window.writes.push({ target, online: navigator.onLine });
        // Keep the draft open for inspection and exercise real server error handling.
        return target === 'relation' || target === 'unpay'
          ? Response.json({ error: 'FORBIDDEN' }, { status: 403 })
          : Response.json({ error: 'SYNC_CONFLICT', message: 'test conflict' }, { status: 409 });
      }
      if (path.endsWith('/balance') && (test === 'interrupted' || test === 'warning')) {
        if (test === 'interrupted' && !window.resumeBalance) await new Promise(done => { window.resumeBalance = done; });
        const balance = test === 'warning' ? '0' : '1000000000';
        return Response.json({ account_id: path.split('/').at(-2), revision: 1, current_balance: balance,
          ledger_balance: balance, discrepancy: '0', active_reconciliation_id: null });
      }
      return previous(input, init);
    };
  }, action);
}

async function check(page, action, width) {
  const button = name => page.getByRole('button', {name, exact:true}).last();
  const bills = page.locator('.bill-page');
  await page.goto(pathToFileURL(file).href);
  await bills.locator('.bill-pay').first().waitFor();
  await instrument(page, action);
  let submit, message, draft;
  if (action === 'members' || action === 'relation') {
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('copy-workbench:navigate', {detail:{route:'settings'}})));
    await page.getByText('اعضای خانواده',{exact:true}).first().click();
    if (action === 'members') {
      await page.getByRole('button',{name:/افزودن عضو/}).first().click();
      const inputs = page.locator('.form-grid input:visible');
      await inputs.nth(0).fill('09123456789');
      await inputs.nth(1).fill('نمونه');
      submit = button('افزودن');
      message = page.getByText(/برای افزودن عضو به اینترنت/);
    } else {
      await page.locator('.settings-member.tappable').first().click();
      submit = button('ذخیره');
      message = page.getByText(/برای تغییر نسبت به اینترنت/);
    }
    await page.locator('.form-grid select:visible').last().selectOption({index:1});
    draft = page.locator('.form-grid input:visible, .form-grid select:visible');
  } else if (action === 'cancel' || action === 'unpay') {
    submit = bills.locator(action === 'cancel' ? '.bill-skip' : '.bill-undo').first();
    message = bills.getByText(action === 'cancel' ? /لغو قبض به اینترنت/ : /برگرداندن پرداخت به اینترنت/);
  } else {
    await bills.locator('.bill-pay').first().click();
    draft = page.locator('.bill-pay-sheet select');
    submit = page.locator('.bill-pay-sheet .btn-primary');
    message = page.getByText(/برای ثبت پرداخت به اینترنت/);
    if (action !== 'pay') {
      await draft.selectOption({index:1});
      await submit.click();
      if (action === 'warning') {
        submit = page.locator('.tx-balance-warning .btn-primary');
        await submit.waitFor();
      } else await page.waitForFunction(() => !!window.resumeBalance);
    }
  }
  const fields = () => draft?.evaluateAll(nodes => nodes.map(n => n.value));
  const before = await fields();
  await connection(page, false);
  await message.waitFor();
  assert.ok(await submit.isDisabled());
  assert.ok(await message.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  await submit.evaluate(el => el.click());
  if (action === 'cancel') {
    for (const css of ['.bill-pay','.bill-undo','.bill-skip']) assert.ok(await bills.locator(css).first().isDisabled());
    assert.ok(await bills.locator('.bill-del').first().isEnabled());
    assert.ok(await button('ثبت قبض جدید').isEnabled());
  }
  if (action === 'cancel' || action === 'unpay') {
    await message.evaluate(el => el.scrollIntoView({block:'center',behavior:'instant'}));
    assert.ok(await message.evaluate(el => {
      const rect = el.getBoundingClientRect();
      const banner = document.querySelector('.bill-page .offline-bar').getBoundingClientRect();
      return rect.top >= banner.bottom && rect.top >= 0 && rect.bottom <= innerHeight;
    }));
  }
  await page.screenshot({path:resolve(output,`${action}-${width}.png`)});
  await connection(page, true);
  if (action === 'interrupted') await page.evaluate(() => window.resumeBalance());
  await message.waitFor({state:'hidden'});
  await page.waitForFunction(() => !document.querySelector('.bill-pay-sheet fieldset[aria-busy=true]'));
  await submit.waitFor();
  assert.ok(await submit.isEnabled());
  assert.deepEqual(await fields(),before);
  assert.deepEqual(await page.evaluate(() => window.writes),[]);
  await submit.click();
  const target = ['warning','interrupted'].includes(action) ? 'pay' : action;
  const error = ['relation','unpay'].includes(target) ? 'اجازه انجام این کار را ندارید' : 'test conflict';
  await page.getByText(error,{exact:true}).first().waitFor();
  assert.equal(await page.locator('.offline-bar:visible').count(),0);
  assert.deepEqual(await fields(),before);
  assert.deepEqual(await page.evaluate(() => window.writes),[{target,online:true}]);
}

const browser = await chromium.launch({channel:'chrome'});
const checks = [];
try {
  for (const [action,width,height] of [['pay',375,812],['cancel',320,640],['unpay',844,390],
    ['members',375,812],['relation',1280,800],['interrupted',375,812],['warning',375,812]]) {
    if (process.argv.length > 2 && !process.argv.slice(2).includes(action)) continue;
    const page = await browser.newPage({viewport:{width,height},reducedMotion:'reduce'});
    page.setDefaultTimeout(7000);
    const errors = [];
    page.on('dialog', dialog => dialog.accept());
    page.on('request', req => { if (/^https?:/.test(req.url())) errors.push('external request'); });
    page.on('pageerror', e => errors.push(e.message));
    try {
      await check(page, action, width);
      assert.deepEqual(errors, []);
      checks.push({action,width,height,passed:true});
      console.log('PASS',action,width);
    } catch (e) {
      console.error('FAIL',action,e.message.slice(0,350),e.stack.split('\n').find(l=>l.includes('check-offline-actions.mjs')));
      await page.screenshot({path:resolve(output,`${action}-failed.png`)});
      process.exitCode = 1;
    } finally { await page.close(); }
  }
} finally { await browser.close(); }
if (!process.exitCode && checks.length === 7) await writeFile(resolve(output,'result.json'),JSON.stringify({checks},null,2));
