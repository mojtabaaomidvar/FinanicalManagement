import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { buildPortablePreview } from './copy-workbench/portable-runtime.mjs';

const root = resolve('.');
const output = join(root, '.local-test/monthly-release/preview');
const version = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')).version;
const managementVersion = JSON.parse(await readFile(join(root, 'management-version.json'), 'utf8')).version;
if (version !== '0.40.0' || managementVersion !== '0.4.5') throw new Error('Unexpected monthly release versions');
const commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
await mkdir(output, { recursive: true });
const packageId = 'khaneyar-ky008-release-test';
await mkdir('.local-test/copy-workbench/portable-packages', { recursive: true });
await writeFile(join('.local-test/copy-workbench/portable-packages', packageId + '.json'), JSON.stringify({ entries: [] }));
const preview = await buildPortablePreview(root, { packageId, entries: [] }, { catalog: { entries: [] } });
const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z', '--',
  'src', 'public', 'tools/copy-workbench', 'scripts/copy-workbench', 'package.json', 'package-lock.json',
  'management-version.json', 'release-history.json', 'index.html', 'vite.config.ts', 'tsconfig.json'], { encoding: 'utf8' })
  .split('\0').filter(Boolean);
const tree = createHash('sha256');
for (const file of [...new Set(files)].sort()) {
  tree.update(file + '\0').update(await readFile(join(root, file))).update('\0');
}
const sourceHash = tree.digest('hex');
const buildId = 'KY008-v' + version + '-' + commit.slice(0, 12);
const script = value => '<script>' + value.replace(/<\/script/gi, '<\\/script') + '</script>';
const samples = `const originalFixtures=window.__COPY_FIXTURES__;
window.__COPY_FIXTURES__={...originalFixtures,createPreviewSession(...args){
  const session=originalFixtures.createPreviewSession(...args), data=session.data;
  const [salary,food]=data.transactions;
  salary.date=data.today;
  const labels=['خرید میوه','خرید نان','لبنیات','خرید روزانه','صبحانه','خرید چای','خرید برنج','خرید سبزیجات'];
  for(const [i,note] of labels.entries()) data.transactions.push({...food,note,member_id:data.members[i%2].id,id:crypto.randomUUID(),amount:String(85000+i*12000),time:'0'+(i+1)+':15'});
  data.transactions.push({...food,id:crypto.randomUUID(),note:'خرید ماه پیش',date:new Date(Date.parse(data.today+'T12:00:00Z')-30*86400000).toISOString().slice(0,10)});
  return session;
}};`;
const scenarios = [['index.html', 'full-owner', 'transactions']];
const metadata = {
  feature: 'KY-008', version, managementVersion, apiSourceContract: '0.21.0',
  databaseRevision: '0048_transaction_allocations', sourceCommit: commit, buildId, sourceHash,
  createdAt: new Date().toISOString(),
  webPreviewUrl: 'https://mojtabaaomidvar.github.io/FinanicalManagement/monthly-0.40.0-' + commit.slice(0, 12) + '/',
  data: 'Disposable in-memory fixtures; external connections blocked; changes reset on reload; no production access.',
  network: 'disabled', productionInstallation: false, files: {},
};
for (const [name, scenarioId, route] of scenarios) {
  const scenario = preview.scenarios.find(item => item.id === scenarioId);
  const routeInfo = preview.routes.find(item => item.id === route);
  if (!scenario || !routeInfo) throw new Error('Missing preview scenario or route: ' + scenarioId);
  const settings = { portable: true, packageId, session: packageId, buildId, scenario, route, routeInfo };
  const meta = `<meta name="khaneyar-test-build" content="${buildId}"><meta name="khaneyar-test-source" content="${sourceHash}"><meta name="khaneyar-release-version" content="${version}">`;
  const html = preview.html.replace(/<title>[\s\S]*?<\/title>/i, `<title>KhanehYar — PWA ${version} test build</title>`)
    .replace('</head>', () => meta + '<style>' + preview.appCSS.replace(/<\/style/gi, '<\\/style') + '</style></head>')
    .replace('</body>', () => script('window.__COPY_PREVIEW__=' + JSON.stringify(settings).replaceAll('<', '\\u003c') + ';')
      + script(preview.fixturesJS) + script(samples) + script(preview.adapterJS) + script(preview.bridgeJS)
      + script('(async()=>{await window.__COPY_PREVIEW_READY__;' + preview.appJS + '})();') + '</body>');
  const bytes = Buffer.from(html);
  await writeFile(join(output, name), bytes);
  metadata.files[name] = { scenario: scenarioId, route, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
}
await writeFile(join(output, 'test-build.json'), JSON.stringify(metadata, null, 2) + '\n');

import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
const file = join(output, 'index.html');
const errors = [], checks = [], screenshots = [];
const browser=await chromium.launch({channel:'msedge',headless:true});
try {
  for(const width of [375,1280]){
    const page=await browser.newPage({viewport:{width,height:820},reducedMotion:'reduce'});

    page.on('pageerror',error=>errors.push(error.message));
    await page.route(/^https?:/,route=>{errors.push(route.request().url().slice(0,100));return route.abort();});
    await page.goto(pathToFileURL(file).href);
    const list=page.locator('.tx-monthly');
    await list.locator('.tx-overview').waitFor({timeout:15000}).catch(async e=>{console.error(errors,(await page.locator('body').innerText()).slice(-380));throw e});
    const count=await list.locator('.tx-item').count();
    assert.ok(count>=10);
    await page.screenshot({path:join(output,`${width}.png`)}); screenshots.push(`${width}.png`);
    await list.getByLabel('ماه قبل').click();
    assert.ok(await list.locator('.tx-item').count()<count);
    await list.getByLabel('ماه بعد').click();
    assert.equal(await list.locator('.tx-item').count(),count);
    await list.locator('input[type=search]').fill('خرید برنج');
    assert.equal(await list.locator('.tx-item').count(),1);
    assert.deepEqual(errors,[]);
    checks.push(`${width} load`, `${width} previous`, `${width} next`, `${width} search`);
    await page.close();
  }
} finally {await browser.close()}
await writeFile(join(output,'test-browser-result.json'),JSON.stringify({passed:true, build_id:buildId, source_hash:sourceHash, checks, screenshots, errors, external_requests:[]}));
console.log(buildId, metadata.webPreviewUrl, checks);
