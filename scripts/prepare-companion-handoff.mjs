import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const root = resolve('.local-test/companion');
const preview = JSON.parse(await readFile(resolve(root, 'preview.json')));
const sourceCommit = execFileSync('git', ['rev-parse', 'HEAD'], {encoding:'utf8'}).trim();
const hash = data => createHash('sha256').update(data).digest('hex');
const html = await readFile(resolve(root,'index.html'), 'utf8');
assert.equal(preview.baseline, sourceCommit);
assert.equal(preview.localPreviewSha256, hash(html));
assert.equal(preview.network, 'disabled');
assert.equal(preview.productionInstallation, false);
assert.ok(!html.includes('api.khaanehyar.ir') && !html.includes('localhost:5700'));
const base = 'https://mojtabaaomidvar.github.io/FinanicalManagement/';
const sharedAssetsUrl = base + 'companion-ky038-8922595cc738-r1/companion/v1.0-rc1/';
const slug = 'companion-0.29.0-' + sourceCommit.slice(0,12);
const marker = "window.__COMPANION_PREVIEW_ASSET_BASE__='/companion/v1.0-rc1/'";
assert.equal(html.split(marker).length, 2);
const hosted = html.replace(marker, `window.__COMPANION_PREVIEW_ASSET_BASE__='${sharedAssetsUrl}'`).replaceAll('\r\n','\n');
const metadata = {feature:'KY-038', version:'0.29.0', sourceCommit, buildId:preview.buildId, sourceHash:preview.sourceHash,
  htmlBytes:Buffer.byteLength(hosted), htmlSha256:hash(hosted), webPreviewUrl:base + slug + '/', sharedAssetsUrl,
  data:'Disposable in-memory fixtures', network:'Same-origin companion files only', productionInstallation:false};
await writeFile(resolve(root,'hosted.html'), hosted);
await writeFile(resolve(root,'test-build.json'), JSON.stringify(metadata,null,2)+'\n');
console.log(JSON.stringify(metadata,null,2));
