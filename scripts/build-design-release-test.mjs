import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { resolve, join, basename } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { buildPortablePreview } from './copy-workbench/portable-runtime.mjs';

const root = resolve('.');
const output = resolve('.local-test/design-release');
const version = JSON.parse(await readFile('package.json', 'utf8')).version;
const managementVersion = JSON.parse(await readFile('management-version.json', 'utf8')).version;
if (version !== '0.21.0' || managementVersion !== '0.4.4') throw new Error('Unexpected design release versions');
const commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const buildId = 'KY032-v' + version + '-' + commit.slice(0, 12);
await mkdir(output, { recursive: true });
const packageId = 'khaneyar-ky032-release-test';
await mkdir('.local-test/copy-workbench/portable-packages', { recursive: true });
await writeFile(join('.local-test/copy-workbench/portable-packages', packageId + '.json'), JSON.stringify({ entries: [] }));
const preview = await buildPortablePreview(root, { packageId, entries: [] }, { catalog: { entries: [] } });
const settings = { portable: true, packageId, session: packageId, buildId,
  scenario: preview.scenarios.find(item => item.id === 'full-owner'), route: 'hub',
  routeInfo: preview.routes.find(item => item.id === 'hub') };
const script = (value, module = false) => '<script' + (module ? ' type="module"' : '') + '>' + value.replace(/<\/script/gi, '<\\/script') + '</script>';
const meta = `<meta name="khaneyar-test-build" content="${buildId}"><meta name="khaneyar-test-source" content="${commit}">`;
const pwa = preview.html.replace(/<title>[\s\S]*?<\/title>/i, '<title>خانه‌یار — پیش‌نمایش طراحی ۲</title>')
  .replace('</head>', () => meta + '<style>' + preview.appCSS.replace(/<\/style/gi, '<\\/style') + '</style></head>')
  .replace('</body>', () => script('window.__COPY_PREVIEW__=' + JSON.stringify(settings).replaceAll('<', '\\u003c') + ';')
    + script(preview.fixturesJS) + script(preview.adapterJS) + script(preview.bridgeJS)
    + script('(async()=>{await window.__COPY_PREVIEW_READY__;' + preview.appJS + '})();') + '</body>');

// Read only the existing demo driver in a disposable directory. No credentials,
// production services, manual sandbox data or management identity enter the file.
const python = `
import json, tempfile, sys
from pathlib import Path
from app.management.contracts import Config
from app.management.driver import DemoDriver
with tempfile.TemporaryDirectory(prefix='design-management-preview-') as scratch:
 cfg=Config(mode='demo',origin='http://127.0.0.1:5704',port=5704,state_dir=Path(scratch),web_root=Path(sys.argv[1]))
 driver=DemoDriver(cfg)
 data={name:driver.read(name,{'days':30}) for name in ('overview','services','users','settings','backups','releases','logs','analytics','ai-analytics')}
 data['overview']['software_version']='0.21.0'
 data['overview']['version']='0.21.0'
 print(json.dumps(data))
`;
const management = resolve('.local-test/management-web');
const sample = JSON.parse(execFileSync('python', ['-X', 'utf8', '-c', python, management], { cwd: resolve('backend'), encoding: 'utf8' }));
const assets = new Map();
for (const name of await readdir(join(management, 'assets'))) {
  const bytes = await readFile(join(management, 'assets', name));
  const mime = name.endsWith('.png') ? 'image/png' : 'font/woff2';
  if (/\.(woff2|png)$/.test(name)) assets.set(name, 'data:' + mime + ';base64,' + bytes.toString('base64'));
}
function inlineAssets(text) {
  return text.replace(/(?:\.\/|\/)?(?:assets\/)?[\w.-]+\.(?:woff2|png)/g, name => assets.get(basename(name)) ?? name);
}
const managementFiles = await readdir(join(management, 'assets'));
const managementJS = inlineAssets(await readFile(join(management, 'assets', managementFiles.find(name => name.endsWith('.js'))), 'utf8'));
const managementCSS = inlineAssets(await readFile(join(management, 'assets', managementFiles.find(name => name.endsWith('.css'))), 'utf8'));
const demoBootstrap = `const sample=${JSON.stringify(sample).replaceAll('<', '\\u003c')};
window.__KHANEYAR_MANAGEMENT_TEST__=${JSON.stringify({ buildId, sourceCommit: commit, version: managementVersion })};
window.fetch=async(input,options={})=>{
 const url=new URL(input instanceof Request?input.url:String(input),'https://preview.invalid');
 const method=(options.method??(input instanceof Request?input.method:'GET')).toUpperCase();
 let data,status=200;
 if(method!=='GET'){status=403;data={message:'این نسخه فقط برای بازبینی ظاهر است.'};}
 else if(url.pathname==='/management/api/session')data={authenticated:true,mode:'demo',username:'preview',role:'owner',csrf:'preview-only',mfa:true,expires_at:null};
 else if(url.pathname.startsWith('/management/api/state/'))data=sample[url.pathname.split('/').pop()];
 else if(['/management/api/accounts','/management/api/jobs','/management/api/audit'].includes(url.pathname))data={items:[]};
 else{status=404;data={message:'بخش مدیریت پیدا نشد.'};}
 return new Response(JSON.stringify(data??{}),{status,headers:{'Content-Type':'application/json'}});
};`;
const managementHTML = '<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
  + '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; img-src data:; font-src data:; connect-src \'none\'">'
  + meta + '<title>خانه‌یار — پیش‌نمایش مدیریت</title><style>' + managementCSS.replace(/<\/style/gi, '<\\/style')
  + '</style></head><body><div id="root"></div>' + script(demoBootstrap) + script(managementJS, true) + '</body></html>';
const files = { 'khaneyar-0.21.0-test.html': pwa, 'khaneyar-management-0.4.4-test.html': managementHTML };
const metadata = { build_id: buildId, source_commit: commit, version, management_version: managementVersion,
  api_source_contract: '0.15.0', database_revision: '0043_notification_openings', built_at: new Date().toISOString(),
  files: {}, network: 'disabled', data: 'Fictional in-memory household fixtures and disposable management demo; reload resets household changes.',
  limits: 'Visual previews do not execute server upgrades, management writes or production API operations. Real phone and human screen-reader checks remain separate.' };
for (const [name, text] of Object.entries(files)) {
  const bytes = Buffer.from(text);
  await writeFile(join(output, name), bytes);
  metadata.files[name] = { bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
}
await writeFile(join(output, 'test-build.json'), JSON.stringify(metadata, null, 2) + '\n');
console.log(JSON.stringify(metadata, null, 2));
