// Standalone receipt review in the actual app, using only the in-memory preview API.
import { writeFile, mkdir, readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { buildPortablePreview } from './copy-workbench/portable-runtime.mjs';

const release = process.argv.includes('--release');
const partial = process.argv.includes('--partial');
assert.ok(!(release && partial), 'Use the regular preview for release packaging');
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
if (release) assert.equal(git('status', '--porcelain'), '', 'Commit the candidate before building');
const sourceCommit = git('rev-parse', 'HEAD');
const version = JSON.parse(await readFile('package.json', 'utf8')).version;
const managementVersion = JSON.parse(await readFile('management-version.json', 'utf8')).version;
const buildId = `KY019-v${version}-${sourceCommit.slice(0, 12)}${partial ? '-receipt-review' : ''}`;
const folder = resolve(release ? '.local-test/expense-receipt-release/preview' : partial ? '.local-test/receipt-review' : '.local-test/tour');
const checks = [], screenshots = [];
const packageId = 'ky019-receipt';
const manifests = resolve('.local-test/copy-workbench/portable-packages');
await Promise.all([folder, manifests].map(dir => mkdir(dir, { recursive: true })));
const catalog = { entries: [] };
await writeFile(resolve(manifests, packageId + '.json'), JSON.stringify(catalog));
const preview = await buildPortablePreview(resolve('.'), { packageId, ...catalog }, { catalog });
const script = value => '<script>' + value.replace(/<\/script/gi, '<\\/script') + '</script>';
const config = { portable: true, packageId, session: packageId, route: 'transactions', override: 'none',
  routeInfo: preview.routes.find(item => item.id === 'transactions'), scenario: preview.scenarios.find(item => item.id === 'full-owner') };
async function partialSample() {
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    const page = await browser.newPage({ offline: true, viewport: {width: 750, height: 900} });
    await page.setContent(`<!doctype html><html lang="fa" dir="rtl"><meta charset="utf-8">
      <style>body{margin:0} table{width:100%;padding:24px;font:26px/2 Tahoma;text-align:center}td,th{border:1px solid #555}</style>
      <table><caption>فاکتور نمونه</caption>
        <tr><th>نام کالا</th><th>تعداد</th><th>قیمت واحد</th><th>قیمت کل</th></tr>
        <tr><td>شیر کم‌چرب</td><td>۱</td><td>۵۵٬۵۰۰</td><td>۵۵٬۵۰۰</td></tr>
        <tr><td>برنج ایرانی</td><td>۲</td><td>۱۵۰٬۰۰۰</td><td>۳۰۰٬۰۰۰</td></tr>
        <tr><td>تخم‌مرغ</td><td>۳</td><td>۷۱٬۵۰۰</td><td>۲۱۴٬۵۰۰</td></tr>
        <tr><td colspan="3">جمع خرید</td><td>۵۷۰٬۰۰۰</td></tr>
        <tr><td colspan="3">تخفیف</td><td>۱۰٬۰۰۰</td></tr>
        <tr><td colspan="3">هزینهٔ خدمات</td><td>۵٬۰۰۰</td></tr>
        <tr><td colspan="3">مبلغ پرداخت شده (تومان)</td><td>۵۶۵٬۰۰۰</td></tr>
      </table>`);
    return (await page.locator('table').screenshot()).toString('base64');
  } finally { await browser.close(); }
}
const sample = partial ? await partialSample() : (await readFile('.local-test/expense-receipt-release/1-clean.png')).toString('base64');
const html = preview.html.replace(/<title>[\s\S]*?<\/title>/i, '<title>خانه‌یار · اسکن فاکتور · آزمایشی</title>')
  .replace('</head>', () => '<style>' + preview.appCSS.replace(/<\/style/gi, '<\\/style') + '</style></head>')
  .replace('</body>', () => script('window.__COPY_PREVIEW__=' + JSON.stringify(config).replaceAll('<', '\\u003c') + ';')
    + script(preview.fixturesJS + `;{const f=window.__COPY_FIXTURES__;const create=f.createPreviewSession;window.__COPY_FIXTURES__={...f,createPreviewSession(...args){const session=create(...args);session.data.lists[0].items[0].title='برنج';session.data.lists[0].items[1].title='شیر';return session;}}}`) + script(preview.adapterJS) + script(preview.bridgeJS)
    + script(`(async()=>{await window.__COPY_PREVIEW_READY__;
      const previous=window.fetch;
      window.fetch=async (input,init={})=>{
         const path=String(input.url??input).split('/transactions/receipts/')[1];
        if(!path)return previous(input,init);
         if(path==='scan')return Response.json({rows:[['شیر کم چرب',1,55500],['برنج ایرانی',${partial ? 'null,null' : '2,300000'}],['تخم‌مرغ',3,214500]],total:565000,discount:${partial ? '10000' : '5000'},${partial ? 'tax:5000,' : ''}unit:${partial ? 'null' : "'تومان'"},finance:true,stock:true,shopping:true,accounts:true,image_key:'a'.repeat(64),warnings:${partial ? "['review photographed table']" : '[]'}});
         if(path==='matches'){window.demoMatches=(window.demoMatches??0)+1;return Response.json([{id:'00000000-0000-4000-8000-000000000001',day:JSON.parse(init.body).day,time:'12:40',account_id:null,linked:false}]);}
        if(path==='confirm') {window.demoReceipt=JSON.parse(init.body);return Response.json({replayed:false})}
        throw Error('unknown receipt operation');
      };
      const observe=new MutationObserver(()=>{
        const form=document.querySelector('.receipt');
        if(!form||!form.querySelector('input[type=file]')||form.querySelector('.demo-open')||form.dataset.loading)return;
        const box=form.querySelector('fieldset');
        const button=document.createElement('button');button.className='demo-open';button.type='button';
        button.textContent='بررسی فاکتور نمونه';
        const note=document.createElement('p');note.textContent='نسخهٔ آزمایشی آفلاین با فاکتور ثابت. هیچ عکسی ارسال نمی‌شود و تغییرات ذخیره نمی‌شوند.';
        box.querySelectorAll('label,p,small').forEach(el=>el.style.display='none');
        box.append(note,button);
        button.onclick=()=>{
          const file=box.querySelector('input[type=file]');const transfer=new DataTransfer();
          transfer.items.add(new File([Uint8Array.from(atob('${sample}'),x=>x.charCodeAt(0))],'sample.png',{type:'image/png'}));
          form.dataset.loading='true';file.files=transfer.files;button.remove();note.remove();file.dispatchEvent(new Event('change',{bubbles:true}));
        };
      });
      observe.observe(document.body,{childList:true,subtree:true});
    ` + preview.appJS + '})();') + '</body>');
const path = resolve(folder, release ? 'index.html' : 'KY019-receipt.html');
assert.ok(html.includes("connect-src 'none'"));
assert.ok(!/api\.khaanehyar\.ir|sourceMappingURL|[CD]:[\\/](?:AI-Storage|Users)|-----BEGIN .*PRIVATE KEY-----|github_pat_|ghp_[a-zA-Z0-9]{36}/i.test(html));
const sourceHash = createHash('sha256').update(html).digest('hex');
await writeFile(path, html);
const browser = await chromium.launch({ channel: 'chrome' });
try {
  for (const [width, height] of [[375, 812], [320, 620], [844, 390], [1280, 800]]) {
    const page = await browser.newPage({ viewport: { width, height }, reducedMotion: 'reduce' });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('request', r => { if (/^https?:/.test(r.url())) errors.push('external request'); });
    page.setDefaultTimeout(18000);
    await page.goto(pathToFileURL(path).href);
    await page.locator('.page-visit:not([hidden])').getByRole('button', { name: 'افزودن تراکنش', exact: true }).click();
    await page.getByRole('button', { name: 'اسکن رسید خرید', exact: true }).click();
    await page.locator('.demo-open').click();
    const form=page.locator('.receipt');
    const rows=form.locator('.receipt-row');
    await rows.first().waitFor();
    assert.equal(await rows.count(),3);
    if (partial) {
      const next = form.getByRole('button',{name:'ادامه و بررسی هزینه‌ها'});
      const rowPrice = rows.nth(1).getByLabel('قیمت کل ردیف');
      const rowQuantity = rows.nth(1).getByLabel('تعداد یا مقدار');
      const currency = form.getByLabel('واحد فاکتور');
      const review = form.getByRole('checkbox',{name:'ردیف‌ها و مبلغ را با عکس بررسی کردم.'});
      assert.equal(await rowPrice.inputValue(),'');
      assert.equal(await rowQuantity.inputValue(),'');
      assert.equal(await currency.inputValue(),'');
      assert.equal(await form.getByLabel('مالیات، عوارض یا هزینهٔ خدمات').inputValue(),'۵٬۰۰۰');
      await next.click();
      await form.getByRole('alert').waitFor();
      assert.equal(await page.evaluate(() => window.demoMatches),undefined);
      await rowPrice.fill('۳۰۰۰۰۰');
      await rowQuantity.fill('۲');
      await currency.selectOption('تومان');
      await next.click();
      await form.getByRole('alert').waitFor();
      assert.equal(await page.evaluate(() => window.demoMatches),undefined);
      await review.check();
    }
    if(width===320)await page.evaluate(()=>{document.documentElement.dataset.theme='dark';document.body.classList.add('dark')});
    if(width!==1280){
      await form.getByLabel('تطبیق با لیست خرید',{exact:false}).selectOption({index:1});
      const rice=rows.nth(1);
      await rows.first().getByText('تأیید پیشنهاد: شیر',{exact:false}).click();
      assert.equal(await rows.first().getByLabel('مقدار کسر از لیست',{exact:false}).inputValue(),'۱');
      await rows.first().getByLabel('قلم متناظر در لیست').selectOption('');
      await rice.getByText('تأیید پیشنهاد: برنج',{exact:false}).click();
      await rice.getByLabel('مقدار کسر از لیست',{exact:false}).fill('۱');
      await rice.evaluate(e=>e.scrollIntoView({block:'center'}));
      assert.equal(await form.evaluate(e=>e.scrollWidth<=e.clientWidth+1),true);
      await page.screenshot({path:resolve(folder,'match-'+width+'.png')}); screenshots.push('match-'+width+'.png');
      if(width===844){
        await rows.last().getByLabel('افزودن به انبار').selectOption('create');
        await rows.last().getByLabel('واحد موجودی').fill('عدد');
        await rows.last().getByRole('button',{name:'۹',exact:true}).click();
      }
    }
    await form.getByText('ادامه و بررسی هزینه‌ها').click();
    if(width!==1280)await form.getByText('باقی‌مانده: ۱',{exact:false}).waitFor();
    if(width===844)await form.getByText('موجودی جدید: ۲۷',{exact:false}).waitFor();
    const mode=width===375?'00000000-0000-4000-8000-000000000001':'new';
    await form.locator('input[value="'+mode+'"]').check();
    assert.equal(await page.evaluate(()=>window.demoReceipt),undefined);
    if(width===375)await page.screenshot({path:resolve(folder,'review.png')});
    await form.getByText('تأیید و ثبت خرید').click();
    await form.waitFor({state:'hidden'});
    const saved=await page.evaluate(()=>window.demoReceipt);
    assert.equal(saved.total,565000);
    if(partial) assert.equal(saved.tax,5000);
    assert.equal(saved.rows.filter(r=>r.match).length,width===1280?0:1);
    if(width!==1280)assert.equal(saved.rows[1].match.bought,'1');
    if(width===844)assert.equal(saved.rows[2].pack.size,'9');
    const seen=[width===1280?'independent':'partial-list',saved.mode,'confirmed'];
    assert.deepEqual(errors, []);
    checks.push({ width, height, steps: seen });
    console.log('PASS', width, seen.length);
    await page.close();
  }
} finally { await browser.close(); }
if (release) {
  assert.equal(git('rev-parse', 'HEAD'), sourceCommit);
  assert.equal(git('status', '--porcelain'), '');
  const metadata = { feature: 'KY-019', version, managementVersion, sourceCommit, buildId, sourceHash,
    databaseRevision: '0052_purchase_receipts', apiSourceContract: '0.28.0', network: 'disabled', productionInstallation: false,
    webPreviewUrl: `https://github.com/mojtabaaomidvar/FinanicalManagement/releases/download/v${version}/${buildId}.html`,
    files: { 'index.html': { bytes: Buffer.byteLength(html), sha256: sourceHash } } };
  await writeFile(resolve(folder, 'test-build.json'), JSON.stringify(metadata, null, 2));
  await writeFile(resolve(folder, 'test-browser-result.json'), JSON.stringify({ passed: true, checks,
    build_id: buildId, source_hash: sourceHash, errors: [], external_requests: [], screenshots }));
  console.log(buildId, sourceHash);
} else if (partial) {
  await writeFile(resolve(folder, 'test-browser-result.json'), JSON.stringify({ passed: true, checks,
    build_id: buildId, source_commit: sourceCommit, source_hash: sourceHash, network: 'disabled',
    ocr: 'simulated partial result', errors: [], external_requests: [], screenshots }, null, 2));
  console.log(buildId, sourceHash);
}
