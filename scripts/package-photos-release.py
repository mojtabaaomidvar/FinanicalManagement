"""Create the pinned API and PWA photo release and its VNC handoff."""
import gzip
import importlib.util
import io
import json
from pathlib import Path
import re
import subprocess
import sys
import tarfile

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / '.local-test/companion-release'
PREVIEW = ROOT / '.local-test/companion'
VERSION, TAG, ARCHIVE = '0.35.0', 'v0.35.0', 'photos-0.35.0.tgz'
ASSETS = (ARCHIVE, 'validation.json', 'install.sh', 'verification.json', 'test-build.json', 'SHA256SUMS')
NOTES = ROOT / 'docs/deployment-photos-0.35.0.md'
spec = importlib.util.spec_from_file_location('web_package', ROOT / 'scripts/package-sms-auto-release.py')
web = importlib.util.module_from_spec(spec)
spec.loader.exec_module(web)
history = web.module('companion_pack', 'scripts/package-history-release.py')
baseline = web.module('companion_baseline', 'scripts/verify-companion-baseline.py').inventory
sha, load, git = web.sha, web.load, web.git


def bootstrap(checksum):
    history.TAG, history.ARCHIVE = TAG, ARCHIVE
    return (history.bootstrap(checksum).replace(b'history-0.15.1', b'photos-0.35.0')
            .replace(b'upgrade-history.py', b'upgrade-photos.py').replace(b'64*1024*1024', b'96*1024*1024'))


def encoded(value):
    return (json.dumps(value, indent=2, sort_keys=True) + '\n').encode()


def require(ok, error):
    if not ok:
        raise ValueError(error)


def evidence(commit, pwa):
    report = load(OUT / 'baseline-check.json')
    require(report['passed'] and report['source_commit'] == baseline.BASE_COMMIT and
            report['manifest_sha256'] == baseline.MANIFEST_SHA and report['public_files_checked'] == 446,
            'Live 0.33.0 baseline check required')
    results = ROOT/'.local-test/photos'
    tests = load(results/'frontend.json')
    require(tests['success'] and tests['numPassedTests']==1180,'frontend')
    require('pass 153' in web.read_log(results/'copy.log') and '6997 editable' in web.read_log(results/'build.log'),'copy')
    require('.'*72+' [100%]' in web.read_log(results/'api.log'),'api')
    migration = load(results/'migration-test.json')
    browser = load(results/'browser.json')
    require(browser['passed'] and browser['viewports']==[320,390,1440] and not browser['externalRequests'] and not browser['errors'],'browser')
    require(migration['passed'] and migration['temporary_cluster_stopped'],'migration')
    return dict(source_commit=commit,frontend=1180,copy=153,editable=6997,api=72,migration=migration,browser=browser,pwa_files=len(pwa))


def main():
    require(not sys.argv[1:] and not git('status', '--porcelain').strip(), 'Clean release checkout required')
    require(not (OUT / 'published.json').exists(), 'Published output is immutable')
    commit = git('rev-parse', 'HEAD').decode().strip()
    subprocess.run(['git','merge-base','--is-ancestor',baseline.BASE_COMMIT,commit], cwd=ROOT, check=True)
    protected = ('backend/app/management','backend/management-worker.py','backend/ai_gateway','src/features/management',
                 'management-version.json','android','site')
    require(not git('diff','--name-only',baseline.BASE_COMMIT,commit,'--',*protected), 'Protected source differs')
    old, new = json.loads(git('show',baseline.BASE_COMMIT+':package-lock.json')), load(ROOT/'package-lock.json')
    for row in (old, new):
        row.pop('version')
        row['packages'][''].pop('version')
    require(old == new, 'Unexpected dependency changes')
    raw = (OUT/'baseline-validation.json').read_bytes()
    require(sha(raw) == baseline.MANIFEST_SHA, 'Original manifest differs')
    previous = json.loads(raw)
    files = history.collect_tree(ROOT/'dist', 'pwa/')
    pwa = {n[4:]: sha(b) for n,b in files.items()}
    version = json.loads(files['pwa/version.json'])
    require(version['version'] == VERSION and 'pwa/sw.js' in files, 'Unexpected PWA version or worker')
    js = b'\n'.join(data for name,data in files.items() if name.endswith('.js'))
    require(b'https://api.khaanehyar.ir' in js and b'/companion/v1.0-rc1/' in js and
            not any(s in js for s in (b'__COPY_PREVIEW__', b'data-copy-sources', b'localhost:5701', b'__COMPANION_PREVIEW_')),
            'Production origin or isolation differs')
    base = 'companion/v1.0-rc1/'
    inventory = json.loads(files['pwa/'+base+'asset-inventory.json'])
    require(len(inventory['files']) == 86 and all(pwa[base+n] == v['sha256'] for n,v in inventory['files'].items()),
            'Companion inventory differs')
    pack = web.module('photo_api','scripts/package-notification-release.py')
    for folder, suffixes in [('app',{'.py','.json'}),('alembic',{'.py','.mako'})]:
        pack.add_tree(files,ROOT/'backend'/folder,'api/'+folder+'/',suffixes)
    for name in ('app/data/iranian-banks/LICENSE','pyproject.toml','alembic.ini'):
        files['api/'+name]=(ROOT/'backend'/name).read_bytes()
    wheel, = (ROOT.parent/'wheel').glob('pillow-12.3.0-*.whl')
    require(sha(wheel.read_bytes())=='78cb2c6865a35ab8ff8b75fd122f6033b92a62c82801110e48ddd6c936a45d91','wheel')
    files['api/'+wheel.name]=wheel.read_bytes()
    files['api/Dockerfile']=b"""ARG KHANEYAR_BASE
FROM ${KHANEYAR_BASE}
USER root
COPY *.whl /tmp/
RUN python -m pip install --no-cache-dir --no-index --no-deps /tmp/pillow-12.3.0-*.whl
COPY --chown=10001:10001 app /app/app
COPY --chown=10001:10001 alembic /app/alembic
COPY --chown=10001:10001 alembic.ini pyproject.toml /app/
USER appuser
"""
    for name in ('upgrade-photos.py','photos-container.py','upgrade-assistant-evolution.py','assistant-release-container.py','upgrade-notification.py','notification-container.py','upgrade-home2.py','management/analytics-container.py','management/upgrade-analytics.py','management/upgrade-management-web.py'):
        files[name] = (ROOT/'backend/deploy'/name).read_bytes().replace(b'\r\n', b'\n')
        compile(files[name], name, 'exec')
    files['verification.json'] = encoded(evidence(commit,pwa))
    files['release-notes.md'] = NOTES.read_bytes()
    manifest = {k: previous[k] for k in ('management_version','api_source_contract','database_revision','baseline_web_sha256',
                                          'management_source_sha256','container')}
    manifest.update(tag=TAG, source_commit=commit, software_version=VERSION, build_time=version['buildTime'],
                    baseline_pwa_version=previous['software_version'], baseline_tag=previous['tag'], baseline_commit=baseline.BASE_COMMIT, baseline_manifest_sha256=baseline.MANIFEST_SHA,
                    baseline_pwa_sha256=previous['pwa_sha256'], pwa_sha256=pwa, database_migration_required=True,
                    database_baseline_revision=previous['database_revision'],gateway_catalog_version=1,
                    api_source_unchanged=False, deployment_scope='api-pwa', web_dependency_added=None,
                    contains_credentials=False, contains_real_data=False, installed_on_server=False,
                    files_sha256={n:sha(b) for n,b in files.items()})
    prior=previous['container']
    migration=load(ROOT/'.local-test/photos/migration-test.json')
    require(prior['target_schema_sha256']==migration['baseline_schema_sha256'],'baseline schema')
    def inventory_for(prefix):
        return {n[len(prefix):]:sha(b.replace(b'\r\n',b'\n')) for n,b in files.items() if n.startswith(prefix)}
    images={n:v['sha256'] for n,v in load(ROOT/'backend/app/services/meal_images_0047.json').items()}
    require(len(images)==45 and set(images.values())<=set(pwa.values()),'missing PWA images')
    manifest.update(api_source_contract='0.19.0',database_revision='0047_meal_images',container=dict(
        app_sha256=inventory_for('api/app/'),alembic_sha256=inventory_for('api/alembic/'),
        baseline_app_variants=[prior['app_sha256']],baseline_alembic_sha256=prior['alembic_sha256'],
        baseline_pyproject_sha256=prior['pyproject_sha256'],pyproject_sha256=sha(files['api/pyproject.toml'].replace(b'\r\n',b'\n')),
        baseline_schema_sha256=migration['baseline_schema_sha256'],target_schema_sha256=migration['target_schema_sha256'],images=images))
    icon = (ROOT.parent.parent/'ky018-034/.local-test/companion-release/validation.json').read_bytes()
    require(sha(icon)=='5a26e233d9f3ff2798805371c578bf827679892dfeb3ac10780c97812fcb6028','icon baseline')
    require(json.loads(icon)['container']==prior,'icon API differs')
    manifest['icon_pwa_sha256']=json.loads(icon)['pwa_sha256']
    files['validation.json'] = encoded(manifest)
    require(len(files) <= 2000 and sum(map(len, files.values())) <= 96*1024**2, 'Installer archive limit exceeded')
    for name,data in files.items():
        require(not name.endswith(('.apk','.aab','.sqlite3','.keystore','.jks','.env')) and not re.search(
            rb'-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{40,}|[CD]:\\\\Users\\\\', data),
            'Unexpected private or platform data in '+name)
    stream = io.BytesIO()
    with gzip.GzipFile(fileobj=stream,mode='wb',mtime=0) as zipped, tarfile.open(fileobj=zipped,mode='w') as archive:
        for name,data in sorted(files.items()):
            item = tarfile.TarInfo(name)
            item.size, item.mode, item.mtime = len(data), 0o644, 0
            archive.addfile(item,io.BytesIO(data))
    packed = stream.getvalue()
    preview = load(PREVIEW/'test-build.json')
    require(preview['sourceCommit'] == commit and preview['buildId'] == load(PREVIEW/'preview.json')['buildId'] and
            sha((PREVIEW/'hosted.html').read_bytes()) == preview['htmlSha256'], 'Hosted candidate mismatch')
    assets = {ARCHIVE:packed, 'install.sh':bootstrap(sha(packed)), 'validation.json':files['validation.json'],
              'verification.json':files['verification.json'], 'test-build.json':(PREVIEW/'test-build.json').read_bytes()}
    assets['SHA256SUMS'] = ''.join(sha(data)+'  '+name+'\n' for name,data in assets.items()).encode()
    commands = ['curl -4fL --proto \'=https\' --proto-redir \'=https\' https://github.com/mojtabaaomidvar/FinanicalManagement/releases/download/'+TAG+'/install.sh -o /root/ky0350.sh',
                "echo '"+sha(assets['install.sh'])+"  /root/ky0350.sh' | sha256sum -c - && bash /root/ky0350.sh"]
    require(max(map(len,commands)) <= 400, 'VNC limit exceeded')
    for name, data in assets.items():
        (OUT/name).write_bytes(data)
    (OUT/'install-commands.txt').write_text('\n\n'.join(commands)+'\n',encoding='utf-8')
    print(json.dumps(dict(tag=TAG,commit=commit,pwa_files=len(pwa),archive_bytes=len(packed),archive_sha256=sha(packed),
                          installer_sha256=sha(assets['install.sh']),command_lengths=list(map(len,commands))),indent=2))


if __name__ == '__main__':
    main()
