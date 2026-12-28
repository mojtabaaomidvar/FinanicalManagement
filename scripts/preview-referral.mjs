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
const folder = resolve(release ? '.local-test/referral-release/preview' : '.local-test/tour');
const checks = [], screenshots = [];
const packageId = 'ky015-referral';
const manifests = resolve('.local-test/copy-workbench/portable-packages');
await Promise.all([folder, manifests].map(dir => mkdir(dir, { recursive: true })));
const catalog = { entries: [] };
await writeFile(resolve(manifests, packageId + '.json'), JSON.stringify(catalog));
const preview = await buildPortablePreview(resolve('.'), { packageId, ...catalog }, { catalog });
const script = value => '<script>' + value.replace(/<\/script/gi, '<\\/script') + '</script>';
const config = { portable: true, packageId, session: packageId, route: 'hub',
  routeInfo: preview.routes.find(item => item.id === 'hub'), scenario: preview.scenarios.find(item => item.id === 'full-owner') };
const html = preview.html.replace(/<title>[\s\S]*?<\/title>/i, '<title>خانه‌یار · معرفی به دوستان · آزمایشی</title>')
  .replace('</head>', () => '<style>' + preview.appCSS.replace(/<\/style/gi, '<\\/style') + '</style></head>')
  .replace('</body>', () => script('window.__COPY_PREVIEW__=' + JSON.stringify(config).replaceAll('<', '\\u003c') + ';')
    + script(preview.fixturesJS) + script(preview.adapterJS) + script(preview.bridgeJS)
    + script('(async()=>{await window.__COPY_PREVIEW_READY__;' + preview.appJS + '})();') + '</body>');
const path = resolve(folder, release ? 'index.html' : 'KY015-referral.html');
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
    page.on('request', r => { if (/^https?:/.test(r.url())) errors.push('external request'); });
    await page.goto(pathToFileURL(path).href);
    page.setDefaultTimeout(18000);
    await page.locator('[data-tour-anchor="settings-entry"]').click();
    const row = page.getByRole('button', {name:'معرفی خانه‌یار به دوستان'});
    await row.waitFor().catch(async e=>{ console.error(errors,(await page.locator('body').innerText()).slice(0,300)); throw e; });
    if (width === 320) await page.locator('html').evaluate(el => el.dataset.theme = 'dark');
    await row.click();
    const dialog = page.getByRole('dialog', {name:'معرفی خانه‌یار به دوستان'});
    const button = name => dialog.getByRole('button',{name,exact:true});
    await dialog.locator('summary').click();
    await button('ساخت کد معرفی').click();
    await dialog.locator('#my-referral').waitFor();
    assert.equal(await dialog.locator('#my-referral').inputValue(),'KY-ABCDEF123456');
    assert.equal(await dialog.locator('#share-app-url').inputValue(),'https://khaanehyar.ir/');
    assert.ok(await dialog.evaluate(el=>el.scrollWidth <= el.clientWidth+1 && el.getBoundingClientRect().bottom <= innerHeight+1));
    const name = `referral-${width}.png`;
    await page.screenshot({path:resolve(folder,name)});
    screenshots.push(name);
    const input = dialog.locator('#friend-referral');
    await input.fill('KY-BAD');
    await button('ثبت معرفی با رضایت من').click();
    await dialog.getByRole('alert').waitFor();
    await input.fill('KY-123456ABCDEF');
    await button('ثبت معرفی با رضایت من').click();
    await button('لغو معرفی خانوادهٔ من').click();
    await button('انصراف').click();
    await button('لغو معرفی خانوادهٔ من').click();
    await button('تأیید حذف ارتباط').click();
    await button('لغو معرفی خانوادهٔ من').waitFor({state:'hidden'});
    assert.equal(await input.count(),0);
    await button('غیرفعال کردن کد من').click();
    await button('تأیید حذف ارتباط').click();
    await button('ساخت کد معرفی').waitFor();
    const seen = ['issue','invalid','confirm','cancel','withdraw','revoke'];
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
    databaseRevision: '0051_family_referrals', apiSourceContract: '0.25.0', network: 'disabled', productionInstallation: false,
    webPreviewUrl: `https://github.com/mojtabaaomidvar/FinanicalManagement/releases/download/v${version}/${buildId}.html`,
    files: { 'index.html': { bytes: Buffer.byteLength(html), sha256: sourceHash } } };
  await writeFile(resolve(folder, 'test-build.json'), JSON.stringify(metadata, null, 2));
  await writeFile(resolve(folder, 'test-browser-result.json'), JSON.stringify({ passed: true, checks,
    build_id: buildId, source_hash: sourceHash, errors: [], external_requests: [], screenshots }));
  console.log(buildId, sourceHash);
}
