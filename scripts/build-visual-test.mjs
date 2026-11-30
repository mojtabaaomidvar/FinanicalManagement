import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { buildPortablePreview } from './copy-workbench/portable-runtime.mjs';

// Disposable, self-contained application preview. No editor or source-write server.
const root = resolve('.');
const output = join(root, '.local-test/visual-release');
const packageId = 'khaneyar-0190-owner-test';
const manifests = join(root, '.local-test/copy-workbench/portable-packages');
await mkdir(output, { recursive: true });
await mkdir(manifests, { recursive: true });
await writeFile(join(manifests, packageId + '.json'), JSON.stringify({ entries: [] }));
const preview = await buildPortablePreview(root, { packageId, entries: [] }, { catalog: { entries: [] } });
const sourceCommit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const version = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')).version;
const settings = { portable: true, packageId, session: packageId,
  scenario: preview.scenarios.find(item => item.id === 'full-owner'), route: 'hub',
  routeInfo: preview.routes.find(item => item.id === 'hub') };
if (!settings.scenario || version !== '0.19.0') throw new Error('Unexpected preview contract');
const script = value => '<script>' + value.replace(/<\/script/gi, '<\\/script') + '</script>';
const bootstrap = 'window.__COPY_PREVIEW__=' + JSON.stringify(settings).replaceAll('<', '\\u003c') + ';';
let html = preview.html.replace(/<title>[\s\S]*?<\/title>/i, '<title>خانه‌یار ۰.۱۹.۰ — نسخهٔ تست</title>')
  .replace('</head>', () => '<meta name="khaneyar-test-source" content="' + sourceCommit + '"><style>' + preview.appCSS + '</style></head>')
  .replace('</body>', () => script(bootstrap) + script(preview.fixturesJS) + script(preview.adapterJS)
    + script(preview.bridgeJS) + script('(async()=>{await window.__COPY_PREVIEW_READY__;' + preview.appJS + '})();') + '</body>');
const data = Buffer.from(html);
const name = 'khaneyar-0.19.0-test.html';
await writeFile(join(output, name), data);
const metadata = { version, source_commit: sourceCommit, built_at: new Date().toISOString(), file: name,
  bytes: data.length, sha256: createHash('sha256').update(data).digest('hex'), scope: ['KY-002', 'KY-025'],
  fixture: 'full-owner', data: 'disposable sample data in memory; external connections blocked by CSP; no source-write capability',
  use: 'Download the HTML file on the computer or phone and open it in a current browser. Changes reset on reload.',
  real_mobile_test: 'owner feedback pending', screen_reader: 'not tested on hardware' };
await writeFile(join(output, 'test-build.json'), JSON.stringify(metadata, null, 2) + '\n');
console.log(JSON.stringify(metadata, null, 2));
