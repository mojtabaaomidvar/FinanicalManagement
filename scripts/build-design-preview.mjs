import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve, relative } from 'node:path';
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
const sourceFiles = [...await files(join(root, 'src')), ...['index.html', 'package.json', 'release-history.json'].map(file => join(root, file))].sort();
const hash = createHash('sha256');
for (const file of sourceFiles) { hash.update(relative(root, file).replaceAll('\\', '/')); hash.update(await readFile(file)); }
const sourceHash = hash.digest('hex');
const buildId = 'KY032-dev-' + sourceHash.slice(0, 12);
const catalog = await collectCatalog(root);
const portable = await createPortablePackage(root, catalog, { interactive: true });
const preview = await buildPortablePreview(root, portable, { catalog });
const settings = { portable: true, packageId: portable.packageId, session: portable.packageId,
  route: 'hub', scenario: preview.scenarios.find(scenario => scenario.id === 'full-owner'), buildId };
const script = text => '<script>' + text.replace(/<\/script/gi, '<\\/script') + '</script>';
const html = preview.html.replace(/<title>[\s\S]*?<\/title>/i, '<title>پیش‌نمایش طراحی خانه‌یار — ' + buildId + '</title>')
  .replace('</head>', () => '<style>' + preview.appCSS.replace(/<\/style/gi, '<\\/style') + '</style></head>')
  .replace('</body>', () => script('window.__COPY_PREVIEW__=' + JSON.stringify(settings).replaceAll('<', '\\u003c') + ';')
    + [preview.fixturesJS, preview.adapterJS, preview.bridgeJS, preview.appJS].map(script).join('') + '</body>');
await mkdir(output, { recursive: true });
const path = join(output, 'KhanehYar-Design-2-preview.html');
await writeFile(path, html, 'utf8');
const metadata = { buildId, sourceHash, baseline: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  createdAt: new Date().toISOString(), path, bytes: Buffer.byteLength(html),
  sha256: createHash('sha256').update(html).digest('hex'), fixture: 'full-owner', network: 'disabled', productionInstallation: false };
await writeFile(join(output, 'build.json'), JSON.stringify(metadata, null, 2));
console.log(JSON.stringify(metadata, null, 2));
