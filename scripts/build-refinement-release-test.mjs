import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { buildPortablePreview } from './copy-workbench/portable-runtime.mjs';

const root = resolve('.');
const output = join(root, '.local-test/refinement-release/preview');
const version = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')).version;
const managementVersion = JSON.parse(await readFile(join(root, 'management-version.json'), 'utf8')).version;
if (version !== '0.38.1' || managementVersion !== '0.4.5') throw new Error('Unexpected refinement release versions');
const commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
await mkdir(output, { recursive: true });
const packageId = 'khaneyar-ky135-ky136-release-test';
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
const buildId = 'KY135-KY136-v' + version + '-' + commit.slice(0, 12);
const script = value => '<script>' + value.replace(/<\/script/gi, '<\\/script') + '</script>';
const scenarios = [
  ['index.html', 'full-owner', 'hub'],
  ['maintenance.html', 'maintenance', 'hub'],
  ['assistant-disabled.html', 'assistant-disabled', 'hub'],
];
const metadata = {
  feature: 'KY-135/KY-136', version, managementVersion, apiSourceContract: '0.20.0',
  databaseRevision: '0047_meal_images', sourceCommit: commit, buildId, sourceHash,
  createdAt: new Date().toISOString(),
  webPreviewUrl: 'https://mojtabaaomidvar.github.io/FinanicalManagement/refinement-0.38.1-' + commit.slice(0, 12) + '/',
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
      + script(preview.fixturesJS) + script(preview.adapterJS) + script(preview.bridgeJS)
      + script('(async()=>{await window.__COPY_PREVIEW_READY__;' + preview.appJS + '})();') + '</body>');
  const bytes = Buffer.from(html);
  await writeFile(join(output, name), bytes);
  metadata.files[name] = { scenario: scenarioId, route, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
}
await writeFile(join(output, 'test-build.json'), JSON.stringify(metadata, null, 2) + '\n');
console.log(JSON.stringify(metadata, null, 2));
