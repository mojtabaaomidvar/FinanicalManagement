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
  if (['sms','documents','sms-denied','documents-denied','photo','photo-interrupted','ordinary'].includes(action)) {
    return checkForm(page,action,width);
  }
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

async function checkForm(page, action, width) {
  const button = name => page.getByRole('button',{name,exact:true}).last();
  const route = action.startsWith('sms') ? 'sms' : action.startsWith('documents') ? 'documents' : 'transactions';
  const navigate = () => page.evaluate(route => window.dispatchEvent(new CustomEvent('copy-workbench:navigate',{detail:{route}})),route);
  await page.evaluate(() => {
    const original = window.fetch;
    window.attempts = [];
    window.fetch = async (input, init) => {
      const path = String(input.url ?? input).split('?')[0];
      const method = init?.method ?? input.method ?? 'GET';
      if (method === 'GET' && window.deny && path.endsWith('/'+window.deny)) {
        return Response.json({error:'FORBIDDEN'},{status:403});
      }
      if (path.endsWith('/balance')) {
        if (!navigator.onLine) window.attempts.push('offline balance');
        if (window.interrupt && path.endsWith(`/accounts/${window.interrupt}/balance`)) {
          window.pausedBalance ??= new Promise(resolve => {window.resume = resolve;});
          await window.pausedBalance;
        }
        return Response.json({account_id:path.split('/').at(-2),revision:1,current_balance:'10000000',ledger_balance:'10000000',discrepancy:'0',active_reconciliation_id:null});
      }
      if (method !== 'GET' && /\/(documents|sms|transactions|uploads|photos)(\/|$)/.test(path)) {
        window.attempts.push([method,path.split('/').at(-1),navigator.onLine]);
        return Response.json({error:'SYNC_CONFLICT',message:'test conflict'},{status:409});
      }
      return original(input,init);
    };
  });
  const attempts = () => page.evaluate(()=>window.attempts);
  await navigate();
  if (route !== 'transactions') {
    const sms = route === 'sms';
    const open = button(sms ? 'ورود پیامک' : 'ثبت سند جدید');
    const input = page.locator(sms ? '#sms-import-text' : '[aria-label="عنوان سند"]');
    const value = sms ? 'برداشت ۱۲۰۰۰ ریال نمونه' : 'سند آزمایشی';
    const filename = 'offline-fixture.pdf';
    await open.click();
    await input.fill(value);
    if (!sms) {
      await page.getByLabel('دسته‌بندی سند',{exact:true}).fill('نمونه');
      await page.locator('.document-file-input').setInputFiles({name:filename,mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\n%%EOF')});
      await page.getByText(filename,{exact:true}).waitFor();
    }
    await connection(page,false);
    await page.locator('.page-visit[data-route="hub"]:visible').waitFor();
    await input.waitFor({state:'detached'});
    assert.equal(await page.evaluate(values => [localStorage,sessionStorage].some(storage => {
      for (let i = 0; i < storage.length; i++) {
        const item = storage.getItem(storage.key(i));
        if (values.some(key=>item?.includes(key))) return true;
      }
      return false;
    }),[value,filename]),false);
    const denied = action.endsWith('-denied');
    if (denied) await page.evaluate(route=>{window.deny=route;},route);
    await connection(page,true);
    // The offline indicator can clear before the shell finishes restoring server access.
    await page.waitForFunction(()=>!document.querySelector('.offline-bar') && document.querySelector('.page-visit[data-route="hub"]:not([hidden])'));
    await navigate();
    const active = page.locator(`.page-visit[data-route="${route}"]:visible`);
    await active.waitFor({timeout:1500}).catch(navigate);
    await active.waitFor();
    if (denied) {
      await active.getByText('اجازه انجام این کار را ندارید',{exact:true}).first().waitFor();
      await page.evaluate(()=>{window.deny=null;});
      await active.getByRole('button',{name:'تلاش دوباره',exact:true}).click();
    }
    await open.click();
    assert.equal(await input.inputValue(),denied ? '' : value);
    if (!sms) {
      assert.equal(await page.getByLabel('دسته‌بندی سند',{exact:true}).inputValue(),denied ? '' : 'نمونه');
      assert.equal(await page.locator('.document-selected-file').count(),denied ? 0 : 1);
      if (!denied) await page.getByText(filename,{exact:true}).waitFor();
    }
    await button(sms ? 'انصراف' : 'بستن').click();
    await input.waitFor({state:'hidden'});
    await open.click();
    assert.equal(await input.inputValue(),'');
    assert.equal(await page.locator('.document-selected-file').count(),0);
    assert.deepEqual(await attempts(),[]);
    return;
  }
  await button('افزودن تراکنش').click();
  await button('ثبت دستی').click();
  const form = page.locator('.tx-simple:visible');
  const save = form.locator('.tx-simple-save');
  const amount = form.locator('.tx-amount');
  const account = form.getByLabel('حساب تراکنش',{exact:true});
  await amount.fill('100');
  const wallet = await page.evaluate(async()=>(await (await fetch('/api/v1/accounts')).json()).find(r=>r.kind==='wallet').id);
  await account.selectOption(wallet);
  await form.locator('.expense-category-trigger').click();
  await page.locator('.expense-category-sheet:visible [data-category-id="food"] .expense-category-parent').click();
  if (action === 'ordinary') {
    await connection(page,false);
    await save.click();
    await page.getByText('ثبت شد',{exact:true}).first().waitFor();
    await form.waitFor({state:'hidden'});
    assert.deepEqual(await attempts(),[]);
    return;
  }
  await form.locator('summary').click();
  const png = await page.evaluate(()=>document.createElement('canvas').toDataURL().split(',')[1]);
  await form.locator('input[type=file]').setInputFiles({name:'sample.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
  await form.locator('.tx-photo-mini').waitFor();
  const before = await amount.inputValue();
  if (action === 'photo-interrupted') {
    await form.evaluate((el,id)=>el.addEventListener('submit',()=>{window.interrupt=id;},{once:true}),wallet);
    await save.click();
    await page.waitForFunction(()=>!!window.resume);
    assert.ok(await save.isDisabled());
    assert.deepEqual(await attempts(),[]);
  }
  await connection(page,false);
  const notice = form.locator('.tx-photo-offline');
  await notice.waitFor();
  assert.ok(await notice.evaluate(el=>el.getBoundingClientRect().top>=0 && el.getBoundingClientRect().bottom<=innerHeight && el.scrollWidth<=el.clientWidth+1));
  assert.ok(await save.isDisabled());
  await form.evaluate(el=>el.requestSubmit());
  await page.screenshot({path:resolve(output,`${action}-${width}.png`)});
  await connection(page,true);
  if (action === 'photo-interrupted') await page.evaluate(()=>window.resume());
  await notice.waitFor({state:'hidden'});
  await page.waitForFunction(()=>document.querySelector('.tx-simple-save:enabled'));
  assert.equal(await amount.inputValue(),before);
  assert.equal(await account.inputValue(),wallet);
  assert.equal(await form.locator('.tx-photo-mini').count(),1);
  assert.deepEqual(await attempts(),[]);
  await save.click();
  await page.getByText('test conflict',{exact:true}).first().waitFor();
  assert.deepEqual(await attempts(),[['POST','transactions',true]]);
}

const browser = await chromium.launch({channel:'chrome'});
const checks = [];
const cases = [['pay',375,812],['cancel',320,640],['unpay',844,390],
  ['members',375,812],['relation',1280,800],['interrupted',375,812],['warning',375,812],
  ['sms',375,812],['documents',375,812],['sms-denied',1280,800],['documents-denied',1280,800],
  ['photo',320,640],['photo-interrupted',844,390],['ordinary',375,812]];
try {
  for (const [action,width,height] of cases) {
    if (process.argv.length > 2 && !process.argv.slice(2).includes(action)) continue;
    const page = await browser.newPage({viewport:{width,height},reducedMotion:'reduce'});
    page.setDefaultTimeout(14000);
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
if (!process.exitCode && checks.length === cases.length) await writeFile(resolve(output,'result.json'),JSON.stringify({checks},null,2));
