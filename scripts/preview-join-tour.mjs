// Standalone first login in the actual app, using only the in-memory preview API.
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
const folder = resolve(release ? '.local-test/tour-release/preview' : '.local-test/tour');
const checks = [], screenshots = [];
const packageId = 'ky015-spotlight';
const manifests = resolve('.local-test/copy-workbench/portable-packages');
await Promise.all([folder, manifests].map(dir => mkdir(dir, { recursive: true })));
const catalog = { entries: [] };
await writeFile(resolve(manifests, packageId + '.json'), JSON.stringify(catalog));
const preview = await buildPortablePreview(resolve('.'), { packageId, ...catalog }, { catalog });
const script = value => '<script>' + value.replace(/<\/script/gi, '<\\/script') + '</script>';
const config = { portable: true, packageId, session: packageId, route: 'hub',
  routeInfo: preview.routes.find(item => item.id === 'hub'), scenario: preview.scenarios.find(item => item.id === 'first-join-empty') };
const html = preview.html.replace(/<title>[\s\S]*?<\/title>/i, '<title>خانه‌یار · تور آزمایشی عضو تازه</title>')
  .replace('</head>', () => '<style>' + preview.appCSS.replace(/<\/style/gi, '<\\/style') + '</style></head>')
  .replace('</body>', () => script('window.__COPY_PREVIEW__=' + JSON.stringify(config).replaceAll('<', '\\u003c') + ';')
    + script(preview.fixturesJS) + script(preview.adapterJS) + script(preview.bridgeJS)
    + script('(async()=>{await window.__COPY_PREVIEW_READY__;' + preview.appJS + '})();') + '</body>');
const path = resolve(folder, release ? 'index.html' : 'KY015-spotlight.html');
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
    const dialog = page.locator('dialog.join-tour-layer[open]');
    await dialog.waitFor({ timeout: 10000 }).catch(async error => {
      console.error(errors, (await page.locator('body').innerText()).slice(0, 300)); throw error;
    });
    await page.locator('.courtyard-loader').waitFor({ state: 'hidden' });
    const seen = [];
    while (seen.length < 7) {
      const id = await dialog.getAttribute('data-tour-step');
      assert.ok(!seen.includes(id), id);
      seen.push(id);
      if (width === 320) await page.locator('html').evaluate(el => el.dataset.theme = 'dark');
      await page.locator('[data-tour-anchored="true"]').waitFor({ timeout: 2000 }).catch(e => {console.error(width,id);throw e;});
      const issue = await dialog.evaluate(async el => {
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const shade = getComputedStyle(el.querySelector('.join-tour-shade'));
        const popup = el.querySelector('.join-tour-popover');
        const p = popup.getBoundingClientRect(), h = el.querySelector('.join-tour-highlight').getBoundingClientRect();
        if (!shade.clipPath.includes('path(') || !shade.backdropFilter.includes('blur')) return 'missing spotlight';
        if (p.bottom > innerHeight + 1 || p.top < 0 || p.left < 0 || p.right > innerWidth + 1) return 'offscreen popup';
        if (p.top < h.bottom && p.bottom > h.top && p.left < h.right && p.right > h.left) return `overlap ${p.top}-${p.bottom} vs ${h.top}-${h.bottom}`;
        if (popup.scrollHeight > popup.clientHeight + 1 || popup.scrollWidth > popup.clientWidth + 1) return `clipped ${popup.scrollHeight}/${popup.clientHeight}`;
        return null;
      });
      assert.equal(issue, null, `${width} ${id}: ${issue}`);
      if (['home', 'group-money', 'group-daily', 'group-belongings', 'group-family', 'settings-entry', 'assistant'].includes(id)) {
        const name = `${id}-${width}.png`;
        await page.screenshot({ path: resolve(folder, name) });
        screenshots.push(name);
      }
      const button = dialog.locator('.btn-primary');
      if (id === 'assistant') { await button.click(); break; }
      await button.press('Enter');
    }
    assert.deepEqual(seen, ['home', 'group-money', 'group-daily', 'group-belongings', 'group-family', 'settings-entry', 'assistant']);
    await page.locator('.page-visit[data-route="hub"]:not([hidden])').waitFor();
    assert.equal(await dialog.count(), 0);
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
    databaseRevision: '0050_weekly_growth', apiSourceContract: '0.24.0', network: 'disabled', productionInstallation: false,
    webPreviewUrl: `https://github.com/mojtabaaomidvar/FinanicalManagement/releases/download/v${version}/${buildId}.html`,
    files: { 'index.html': { bytes: Buffer.byteLength(html), sha256: sourceHash } } };
  await writeFile(resolve(folder, 'test-build.json'), JSON.stringify(metadata, null, 2));
  await writeFile(resolve(folder, 'test-browser-result.json'), JSON.stringify({ passed: true, checks,
    build_id: buildId, source_hash: sourceHash, errors: [], external_requests: [], screenshots }));
  console.log(buildId, sourceHash);
}
