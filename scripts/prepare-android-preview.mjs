import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { androidPreviewLabel } from '../src/shared/config/androidPreview.ts';

// Take the reviewed, immutable PWA 0.28.0 fixture; never build from a live API.
const [htmlPath, metadataPath] = process.argv.slice(2);
assert.ok(htmlPath && metadataPath, 'Usage: node scripts/prepare-android-preview.mjs HTML BUILD_JSON');
const html = await readFile(htmlPath);
const metadata = JSON.parse(await readFile(metadataPath, 'utf8'));
const expected = {
  buildId: 'KY037-dev-2f2c6b712149',
  sourceHash: '2f2c6b712149db4fea34355c0e87dd8c09969f724b3f1ebbf0e4339d4704124c',
  baseline: '1aa1d6b3eaaabdeb3447f49073039e3eeb56bb7a',
  sha256: 'ceb48fa8c5ff3df674237f8cbee199fe537be2e80a42c1c9970b7c5ab6b799d2',
};
for (const [key, value] of Object.entries(expected)) assert.equal(metadata[key], value, `Unexpected ${key}`);
assert.equal(createHash('sha256').update(html).digest('hex'), expected.sha256);
assert.equal(metadata.network, 'disabled');
assert.equal(metadata.productionInstallation, false);
const text = html.toString('utf8');
assert.ok(text.includes("connect-src 'none'"));
assert.ok(text.includes(`content="${expected.buildId}"`));
assert.ok(text.includes(`content="${expected.sourceHash}"`));

// The native API fallback is absolute. Route just that pinned constant into the
// existing in-memory adapter; keep all money, form and queue code byte-identical.
const nativeApiLiteral = '"http://localhost:8000"';
assert.equal(text.split(nativeApiLiteral).length, 2, 'Expected one native development API constant');
const packagedHtml = Buffer.from(text.replace(nativeApiLiteral, '""'));
const packagedSha256 = createHash('sha256').update(packagedHtml).digest('hex');

// Debug source sets override generated main assets. Release assets stay separate.
const assets = resolve('android/app/src/debug/assets');
await mkdir(resolve(assets, 'public'), { recursive: true });
await writeFile(resolve(assets, 'public/index.html'), packagedHtml);
const config = {
  appId: 'ir.khaneyar.app.preview',
  appName: androidPreviewLabel,
  webDir: 'dist',
  server: { androidScheme: 'https' },
};
await writeFile(resolve(assets, 'capacitor.config.json'), JSON.stringify(config, null, 2) + '\n');
const resources = resolve('android/app/src/debug/res/values');
await mkdir(resources, { recursive: true });
const labelXml = androidPreviewLabel.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  .replaceAll('\\', '\\\\').replaceAll("'", "\\'").replaceAll('"', '\\"');
await writeFile(resolve(resources, 'strings.xml'), `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <string name="app_name">${labelXml}</string>
    <string name="title_activity_main">${labelXml}</string>
</resources>
`);
const output = resolve('.local-test/android-preview');
await mkdir(output, { recursive: true });
const evidence = {
  ...expected,
  packagedSha256,
  nativeFixtureAdaptation: 'Native development API constant is relative for the in-memory adapter',
  androidVersion: '1.3-preview',
  androidVersionCode: 4,
  applicationId: config.appId,
  webAssets: 'android/app/src/debug/assets/public/index.html',
  data: 'disposable in-memory fixtures',
  applicationNetwork: 'disabled by fixture/CSP; no server.url',
  nativeSmsPermissions: false,
  productionInstallation: false,
};
await writeFile(resolve(output, 'build.json'), JSON.stringify(evidence, null, 2) + '\n');
console.log(JSON.stringify(evidence, null, 2));
