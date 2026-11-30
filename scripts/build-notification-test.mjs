import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { buildPortablePreview } from './copy-workbench/portable-runtime.mjs';

// An explicitly development-only preview with fictional in-memory data.
const root = resolve('.');
const output = join(root, '.local-test/notification-owner-test');
const packageId = 'khaneyar-ky031-owner-test';
const manifests = join(root, '.local-test/copy-workbench/portable-packages');
await mkdir(output, { recursive: true });
await mkdir(manifests, { recursive: true });
await writeFile(join(manifests, packageId + '.json'), JSON.stringify({ entries: [] }));
const preview = await buildPortablePreview(root, { packageId, entries: [] }, { catalog: { entries: [] } });
const sourceCommit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z', '--',
  'src', 'backend/app', 'backend/alembic', 'scripts/copy-workbench', 'package.json', 'package-lock.json',
  'scripts/build-notification-test.mjs', 'scripts/check-notification-test.mjs'], { encoding: 'utf8' }).split('\0').filter(Boolean);
const tree = createHash('sha256');
for (const file of [...new Set(files)].sort()) tree.update(file + '\0').update(await readFile(join(root, file))).update('\0');
const sourceTree = tree.digest('hex');
const buildId = 'KY031-dev-' + sourceTree.slice(0, 12);
const settings = { portable: true, packageId, session: packageId,
  scenario: preview.scenarios.find(item => item.id === 'full-owner'), route: 'notifications',
  routeInfo: preview.routes.find(item => item.id === 'notifications') };
if (!settings.scenario || !settings.routeInfo) throw new Error('Missing development preview contract');
const script = value => '<script>' + value.replace(/<\/script/gi, '<\\/script') + '</script>';
const bootstrap = 'window.__COPY_PREVIEW__=' + JSON.stringify(settings).replaceAll('<', '\\u003c') + ';';
const html = preview.html.replace(/<title>[\s\S]*?<\/title>/i, '<title>خانه‌یار — تست اعلان‌ها و افزودن</title>')
  .replace('</head>', () => `<meta name="khaneyar-test-build" content="${buildId}"><meta name="khaneyar-test-source" content="${sourceTree}"><style>${preview.appCSS}</style></head>`)
  .replace('</body>', () => script(bootstrap) + script(preview.fixturesJS) + script(preview.adapterJS)
    + script(preview.bridgeJS) + script('(async()=>{await window.__COPY_PREVIEW_READY__;' + preview.appJS + '})();') + '</body>');
const data = Buffer.from(html);
const file = 'khaneyar-KY031-test.html';
await writeFile(join(output, file), data);
const metadata = { build_id: buildId, development_only: true, source_base_commit: sourceCommit,
  source_tree_sha256: sourceTree, built_at: new Date().toISOString(), file, bytes: data.length,
  sha256: createHash('sha256').update(data).digest('hex'), scope: ['KY-002', 'KY-031'],
  data: 'Fictional in-memory fixtures; blocked external connections; changes reset on reload; no production access.',
  use: 'Open the HTML file in Edge or Chrome. Transfer the same file to a phone and open it in a JavaScript-capable browser.',
  limits: 'Demonstrates UI only. Server receipt persistence is verified separately by PostgreSQL/API tests. Real phone and screen reader acceptance remain pending.' };
await writeFile(join(output, 'test-build.json'), JSON.stringify(metadata, null, 2) + '\n');
console.log(JSON.stringify(metadata, null, 2));
