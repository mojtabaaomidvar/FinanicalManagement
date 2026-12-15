import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';

const directory = resolve('.local-test/companion/portable');
const original = await readFile(resolve(directory, 'KhanehYar-Design-2-preview.html'), 'utf8');
// Only checked, public companion assets can reach this preview's local server.
// All application API requests still use the existing disposable fixture adapter.
const before = `<script>window.__COMPANION_PREVIEW_ASSET_BASE__='/companion/v1.0-rc1/';window.__COMPANION_PREVIEW_FETCH__=window.fetch.bind(window);</script>`;
// Staging may replace the root-relative base with an absolute URL for shared assets.
const adaptation = `<script>(()=>{
  const install=()=>{
    const fixtures=window.fetch,assetFetch=window.__COMPANION_PREVIEW_FETCH__;
    const assets=new URL(window.__COMPANION_PREVIEW_ASSET_BASE__,location.href);
    window.fetch=(input,init)=>{
      const url=new URL(input instanceof Request?input.url:String(input),location.href);
      if(url.origin===location.origin && /^\\/meal-library\\/(index|details-[a-f0-9]+)\\.json$/.test(url.pathname))return assetFetch(new URL('.'+url.pathname,location.href),init);
      if(assets.origin===location.origin&&url.href.startsWith(assets.href))return assetFetch(input,init);
      return fixtures(input,init);
    };
    delete window.__COMPANION_PREVIEW_FETCH__;
  };
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',install,{once:true});else install();
})();</script>`;
let html = original.replace('"route":"hub"','"route":"meals"').replace("connect-src 'none'", "connect-src 'self' blob:").replace('</head>', before + '</head>').replace('</body>', adaptation + '</body>');
const bundledAssetBase = 'assetBase:"/companion/v1.0-rc1/"';
if (html.split(bundledAssetBase).length !== 2) throw new Error('Expected exactly one bundled companion asset root');
html = html.replace(bundledAssetBase, 'assetBase:window.__COMPANION_PREVIEW_ASSET_BASE__');
await mkdir(resolve('.local-test/companion'), { recursive: true });
await writeFile(resolve('.local-test/companion/index.html'), html);
await writeFile(resolve('.local-test/companion/preview.json'), JSON.stringify({
  ...(JSON.parse(await readFile(resolve(directory, 'build.json')))),
  fixture: 'disposable in-memory API; same-origin companion and meal library files',
  localPreviewSha256: createHash('sha256').update(html).digest('hex'), published: false, productionWrites: 0,
}, null, 2));
console.log('Prepared isolated companion preview');
