import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve, relative } from 'node:path';
import ts from 'typescript';
import { collectCatalog } from './copy-workbench/catalog.mjs';
import { createPortablePackage } from './copy-workbench/portable-package.mjs';
import { buildPortablePreview } from './copy-workbench/portable-runtime.mjs';

// پیش‌نمایش قابل حمل از همان React با دادهٔ ساختگی و بدون env، سرور یا سرویس‌ورکر.
const root = resolve('.');
const output = resolve(process.env.KHANEHYAR_DESIGN_PREVIEW_OUTPUT || '.local-test/design-system/preview');
async function files(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  return (await Promise.all(entries.map(entry => entry.isDirectory()
    ? files(join(directory, entry.name)) : join(directory, entry.name)))).flat();
}
const sourceFiles = [...await files(join(root, 'src')), ...['index.html', 'package.json', 'release-history.json', 'scripts/build-design-preview.mjs', 'tools/copy-workbench/viewport-report.js'].map(file => join(root, file))].sort();
const hash = createHash('sha256');
for (const file of sourceFiles) { hash.update(relative(root, file).replaceAll('\\', '/')); hash.update(await readFile(file)); }
const sourceHash = hash.digest('hex');
const feature = process.env.KHANEHYAR_DESIGN_PREVIEW_FEATURE || 'KY-032';
if (!/^KY-\d{3}$/.test(feature)) throw new Error('Expected a feature bank ID such as KY-003');
const buildId = feature.replace('-', '') + '-dev-' + sourceHash.slice(0, 12);
const catalog = await collectCatalog(root);
const portable = await createPortablePackage(root, catalog, { interactive: true });
const preview = await buildPortablePreview(root, portable, { catalog });
// لوگوهای عمومیِ بانک با همان انتخاب واقعی، داخل فایل تست قرار می‌گیرند.
// سیاست شبکه و سورس برنامه/مدل بانک دست‌نخورده می‌مانند.
const bankLogos = {};
for (const name of await readdir(join(root, 'public/bank-logos'))) {
  if (!/^[a-z0-9-]+\.png$/.test(name)) continue;
  bankLogos[name.slice(0, -4)] = 'data:image/png;base64,' + (await readFile(join(root, 'public/bank-logos', name))).toString('base64');
}
const app = ts.createSourceFile('portable-app.js', preview.appJS, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
const assetEdits = [];
function visitAsset(node) {
  if (ts.isTemplateExpression(node) && node.head.text === '/bank-logos/' && node.templateSpans.length === 1
      && node.templateSpans[0].literal.text === '.png') {
    const bankId = node.templateSpans[0].expression.getText(app);
    assetEdits.push({ start: node.getStart(app), end: node.end, value: `__previewBankLogos[${bankId}]` });
  }
  ts.forEachChild(node, visitAsset);
}
visitAsset(app);
if (assetEdits.length !== 1) throw new Error('Expected one bank logo URL template in the portable app');
let appJS = preview.appJS;
for (const edit of assetEdits.sort((a, b) => b.start - a.start)) appJS = appJS.slice(0, edit.start) + edit.value + appJS.slice(edit.end);
appJS = '(()=>{const __previewBankLogos=' + JSON.stringify(bankLogos) + ';' + appJS + '})();';
const settings = { portable: true, packageId: portable.packageId, session: portable.packageId,
  route: 'hub', scenario: preview.scenarios.find(scenario => scenario.id === 'full-owner'), buildId };
const script = text => '<script>' + text.replace(/<\/script/gi, '<\\/script') + '</script>';
// روی دریافت کند، حساب نمونه پس از رسیدن و اجرای بستهٔ برنامه راه‌اندازی می‌شود.
const bridgeJS = '(()=>{const start=()=>{' + preview.bridgeJS + '};'
  + 'if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",start,{once:true});else start();})();';
const viewportReportJS = await readFile(join(root, 'tools/copy-workbench/viewport-report.js'), 'utf8');
const html = preview.html.replace(/<title>[\s\S]*?<\/title>/i, '<title>پیش‌نمایش طراحی خانه‌یار — ' + buildId + '</title>')
  .replace('</head>', () => `<meta name="khaneyar-test-build" content="${buildId}"><meta name="khaneyar-test-source" content="${sourceHash}">`
    + '<style>' + preview.appCSS.replace(/<\/style/gi, '<\\/style') + '</style></head>')
  .replace('</body>', () => script('window.__COPY_PREVIEW__=' + JSON.stringify(settings).replaceAll('<', '\\u003c') + ';')
    + [preview.fixturesJS, preview.adapterJS, bridgeJS, appJS, viewportReportJS].map(script).join('') + '</body>');
await mkdir(output, { recursive: true });
const path = join(output, 'KhanehYar-Design-2-preview.html');
await writeFile(path, html, 'utf8');
const metadata = { buildId, sourceHash, baseline: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  createdAt: new Date().toISOString(), path, bytes: Buffer.byteLength(html),
  sha256: createHash('sha256').update(html).digest('hex'), fixture: 'full-owner', network: 'disabled', productionInstallation: false };
await writeFile(join(output, 'build.json'), JSON.stringify(metadata, null, 2));
console.log(JSON.stringify(metadata, null, 2));
