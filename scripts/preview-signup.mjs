// Standalone referral flow in the actual app, using only the in-memory preview API.
import { writeFile, mkdir, readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { buildPortablePreview } from './copy-workbench/portable-runtime.mjs';

const release = process.argv.includes('--release');
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
if (release) assert.equal(git('status', '--porcelain'), '', 'Commit the candidate before building');
const sourceCommit = git('rev-parse', 'HEAD');
const version = JSON.parse(await readFile('package.json', 'utf8')).version;
const managementVersion = JSON.parse(await readFile('management-version.json', 'utf8')).version;
const buildId = `KY015-v${version}-${sourceCommit.slice(0, 12)}`;
const folder = resolve(release ? '.local-test/signup-release/preview' : '.local-test/tour');
const checks = [], screenshots = [];
const packageId = 'ky015-signup';
const manifests = resolve('.local-test/copy-workbench/portable-packages');
await Promise.all([folder, manifests].map(dir => mkdir(dir, { recursive: true })));
const catalog = { entries: [] };
await writeFile(resolve(manifests, packageId + '.json'), JSON.stringify(catalog));
const preview = await buildPortablePreview(resolve('.'), { packageId, ...catalog }, { catalog });
const script = value => '<script>' + value.replace(/<\/script/gi, '<\\/script') + '</script>';
const config = { portable: true, packageId, session: packageId, route: 'auth', override: 'none',
  routeInfo: preview.routes.find(item => item.id === 'auth'), scenario: preview.scenarios.find(item => item.id === 'auth-otp') };
const html = preview.html.replace(/<title>[\s\S]*?<\/title>/i, '<title>خانه‌یار · ثبت‌نام با کد معرف · آزمایشی</title>')
  .replace('</head>', () => '<style>' + preview.appCSS.replace(/<\/style/gi, '<\\/style') + '</style></head>')
  .replace('</body>', () => script('window.__COPY_PREVIEW__=' + JSON.stringify(config).replaceAll('<', '\\u003c') + ';')
    + script(`if(location.protocol==='file:' && !location.hash) history.replaceState(null,'','#ref=KY-123456ABCDEF');`)
    + script(preview.fixturesJS) + script(preview.adapterJS) + script(preview.bridgeJS)
    + script('(async()=>{await window.__COPY_PREVIEW_READY__;' + preview.appJS + '})();') + '</body>');
const path = resolve(folder, release ? 'index.html' : 'KY015-signup.html');
assert.ok(html.includes("connect-src 'none'"));
assert.ok(!/api\.khaanehyar\.ir|sourceMappingURL|[CD]:[\\/](?:AI-Storage|Users)|-----BEGIN .*PRIVATE KEY-----|github_pat_|ghp_[a-zA-Z0-9]{36}/i.test(html));
const sourceHash = createHash('sha256').update(html).digest('hex');
await writeFile(path, html);
const browser = await chromium.launch({ channel: 'msedge' });
try {
  for (const [width, height] of [[375, 812], [320, 620], [844, 390], [1280, 800]]) {
    const page = await browser.newPage({ viewport: { width, height }, reducedMotion: 'reduce' });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('request', r => { if (width === 375 && /^https?:/.test(r.url())) errors.push('external request'); });
    page.setDefaultTimeout(18000);
    const incoming = 'KY-123456ABCDEF';
    if (width === 375) {
      await page.goto(pathToFileURL(path).href);
    } else {
      // Local-only HTTP interception exercises the exact landing page and redirect.
      const site = await readFile('.local-test/signup-release/site-after.html','utf8');
      await page.route('**/*', route => {
        const address = new URL(route.request().url());
        if (address.hostname === 'khaanehyar.ir' && address.pathname === '/')
          return route.fulfill({contentType:'text/html',body:site});
        if (address.hostname === 'pwa.khaanehyar.ir' && address.pathname === '/')
          return route.fulfill({contentType:'text/html',body:html});
        return route.abort();
      });
      await page.goto('https://khaanehyar.ir/?ref='+incoming+'&unrelated=drop',{waitUntil:'commit'});
      await page.waitForURL(url=>url.hostname==='pwa.khaanehyar.ir');
    }
    const input = page.locator('#registration-referral');
    await page.locator('.auth-track.reg').waitFor().catch(async e=>{console.error(page.url(),errors,(await page.locator('body').innerText()).slice(0,350));throw e});
    assert.equal(await input.inputValue(),incoming);
    assert.ok(!page.url().includes('ref=') && !page.url().includes('unrelated'));
    if (width === 320) await page.locator('html').evaluate(el => el.dataset.theme = 'dark');
    const form=page.locator('.auth-track form').last();
    await form.locator('input[type=tel]').fill('09000000009');
    await form.getByPlaceholder('نام خانواده',{exact:true}).fill('خانهٔ نمونه');
    await form.getByPlaceholder('نام شما',{exact:true}).fill('کاربر نمونه');
    await form.locator('input[type=password]').fill('Test12345!');
    const chosen = width === 844 ? '' : width === 320 ? 'KY-ABCDEF123456' : incoming;
    if (chosen!==incoming) await input.fill(chosen);
    await input.scrollIntoViewIfNeeded();
    assert.ok(await input.evaluate(el=>el.getBoundingClientRect().left>=0 && el.getBoundingClientRect().right<=innerWidth+1));
    const filename=`signup-${width}.png`;
    await page.screenshot({path:resolve(folder,filename)});screenshots.push(filename);
    await page.evaluate(()=>{
      const original=window.fetch;
      window.sent=[];
      window.fetch=(input,options)=>{
        if (String(input).endsWith('/auth/register')) {
          const body=JSON.parse(options.body);
          window.sent.push([body.referral_code??null,body.referral_adult_consent??false]);
        }
        return original(input,options);
      };
    });
    await form.locator('button[type=submit]').click();
    const sms=page.getByPlaceholder('••••••',{exact:true});
    await sms.fill('123456');
    await page.getByRole('button',{name:'تأیید و ورود',exact:true}).click();
    await page.locator('[data-tour-anchor="settings-entry"]').waitFor().catch(async e=>{console.error(errors,await page.evaluate(()=>window.sent),(await page.locator('body').innerText()).slice(0,300));throw e});
    assert.deepEqual(await page.evaluate(()=>window.sent),[[chosen||null,!!chosen]]);
    await page.locator('[data-tour-anchor="settings-entry"]').click();
    await page.getByRole('button',{name:'معرفی خانه‌یار به دوستان'}).click();
    const dialog=page.getByRole('dialog',{name:'معرفی خانه‌یار به دوستان'});
    await dialog.getByText('ساخت لینک اختصاصی').click();
    assert.equal(await dialog.locator('#share-app-url').inputValue(),'https://khaanehyar.ir/?ref=KY-ABCDEF123456');
    assert.equal(await dialog.getByText('معرفی خانوادهٔ شما ثبت شد.').count(),chosen===incoming?1:0);
    const seen=['prefill', chosen===incoming?'keep':chosen?'edit':'remove','otp','registration','share'];
    assert.deepEqual(errors, []);
    checks.push({ width, height, steps: seen });
    console.log('PASS', width, seen.length);
    await page.close();
  }
} finally { await browser.close(); }
if (release) {
  assert.equal(git('rev-parse', 'HEAD'), sourceCommit);
  assert.equal(git('status', '--porcelain'), '');
  const metadata = { feature: 'KY-015', version, managementVersion, sourceCommit, buildId, sourceHash,
    databaseRevision: '0051_family_referrals', apiSourceContract: '0.26.0', network: 'disabled', productionInstallation: false,
    webPreviewUrl: `https://github.com/mojtabaaomidvar/FinanicalManagement/releases/download/v${version}/${buildId}.html`,
    files: { 'index.html': { bytes: Buffer.byteLength(html), sha256: sourceHash } } };
  await writeFile(resolve(folder, 'test-build.json'), JSON.stringify(metadata, null, 2));
  await writeFile(resolve(folder, 'test-browser-result.json'), JSON.stringify({ passed: true, checks,
    build_id: buildId, source_hash: sourceHash, errors: [], external_requests: [], screenshots }));
  console.log(buildId, sourceHash);
}
