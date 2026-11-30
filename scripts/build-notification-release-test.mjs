import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { buildPortablePreview } from './copy-workbench/portable-runtime.mjs';

const root = resolve('.');
const output = join(root, '.local-test/notification-release');
const version = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')).version;
if (version !== '0.20.0') throw new Error('Release test must use PWA 0.20.0');
await mkdir(output, { recursive: true });
const packageId = 'khaneyar-ky031-release-test';
const manifests = join(root, '.local-test/copy-workbench/portable-packages');
await mkdir(manifests, { recursive: true });
await writeFile(join(manifests, packageId + '.json'), JSON.stringify({ entries: [] }));
const preview = await buildPortablePreview(root, { packageId, entries: [] }, { catalog: { entries: [] } });
const sourceCommit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z', '--',
  'src', 'backend/app', 'backend/alembic', 'scripts/copy-workbench', 'package.json', 'package-lock.json',
  'release-history.json', 'scripts/build-notification-release-test.mjs'], { encoding: 'utf8' })
  .split('\0').filter(Boolean);
const tree = createHash('sha256');
for (const file of [...new Set(files)].sort()) {
  tree.update(file + '\0').update(await readFile(join(root, file))).update('\0');
}
const sourceTree = tree.digest('hex');
const buildId = 'KY031-v' + version + '-' + sourceCommit.slice(0, 12);
const settings = {
  portable: true, packageId, session: packageId,
  scenario: preview.scenarios.find(item => item.id === 'full-owner'), route: 'notifications',
  routeInfo: preview.routes.find(item => item.id === 'notifications')
};
if (!settings.scenario || !settings.routeInfo) throw new Error('Missing release preview contract');
const script = value => '<script>' + value.replace(/<\/script/gi, '<\\/script') + '</script>';
const bootstrap = 'window.__COPY_PREVIEW__=' + JSON.stringify(settings).replaceAll('<', '\\u003c') + ';';
const html = preview.html.replace(/<title>[\s\S]*?<\/title>/i, '<title>خانه‌یار — پیش‌نمایش اعلان‌ها</title>')
  .replace('</head>', () => `<meta name="khaneyar-test-build" content="${buildId}"><meta name="khaneyar-test-source" content="${sourceTree}"><meta name="khaneyar-release-version" content="${version}"><style>${preview.appCSS}</style></head>`)
  .replace('</body>', () => script(bootstrap) + script(preview.fixturesJS) + script(preview.adapterJS)
    + script(preview.bridgeJS) + script('(async()=>{await window.__COPY_PREVIEW_READY__;' + preview.appJS + '})();') + '</body>');
const data = Buffer.from(html);
const file = 'khaneyar-0.20.0-test.html';
await writeFile(join(output, file), data);
const metadata = {
  build_id: buildId, release_candidate: true, source_commit: sourceCommit,
  source_tree_sha256: sourceTree, version, api_source_contract: '0.15.0',
  database_revision: '0043_notification_openings', built_at: new Date().toISOString(),
  file, bytes: data.length, sha256: createHash('sha256').update(data).digest('hex'),
  scope: ['KY-002', 'KY-031'],
  data: 'Fictional in-memory fixtures; external connections blocked; changes reset on reload; no production access.',
  use: 'Open this HTML in Edge/Chrome on desktop; transfer the same file to a phone and open it in a JavaScript-capable browser.',
  limits: 'UI-only demonstration. API/RLS and migration behavior are tested separately against disposable PostgreSQL. Real phone and screen-reader acceptance remain owner checks.'
};
await writeFile(join(output, 'test-build.json'), JSON.stringify(metadata, null, 2) + '\n');
console.log(JSON.stringify(metadata, null, 2));
