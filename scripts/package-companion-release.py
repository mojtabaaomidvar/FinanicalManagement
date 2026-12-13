"""Create the pinned PWA-only companion release and its VNC handoff."""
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
VERSION, TAG, ARCHIVE = '0.29.0', 'v0.29.0', 'companion-0.29.0.tgz'
ASSETS = (ARCHIVE, 'validation.json', 'install.sh', 'verification.json', 'test-build.json', 'SHA256SUMS')
NOTES = ROOT / 'docs/deployment-companion-0.29.0.md'
spec = importlib.util.spec_from_file_location('web_package', ROOT / 'scripts/package-sms-auto-release.py')
web = importlib.util.module_from_spec(spec)
spec.loader.exec_module(web)
history = web.module('companion_pack', 'scripts/package-history-release.py')
baseline = web.module('companion_baseline', 'scripts/verify-companion-baseline.py').inventory
sha, load, git = web.sha, web.load, web.git


def bootstrap(checksum):
    history.TAG, history.ARCHIVE = TAG, ARCHIVE
    return (history.bootstrap(checksum).replace(b'history-0.15.1', b'companion-0.29.0')
            .replace(b'upgrade-history.py', b'upgrade-companion.py'))


def encoded(value):
    return (json.dumps(value, indent=2, sort_keys=True) + '\n').encode()


def require(ok, error):
    if not ok:
        raise ValueError(error)


def evidence(commit, pwa):
    report = load(OUT / 'baseline-check.json')
    require(report['passed'] and report['source_commit'] == baseline.BASE_COMMIT and
            report['manifest_sha256'] == baseline.MANIFEST_SHA and report['public_files_checked'] == 338,
            'Live 0.28.0 baseline check required')
    tests = load(OUT / 'frontend-tests.json')
    require(tests['success'] and not tests['numFailedTests'] and not tests['numPendingTests']
            and tests['numPassedTests'] >= 1177, 'Frontend regression failed')
    copy = web.read_log(OUT / 'copy.log')
    build = web.read_log(OUT / 'build.log')
    require(all(re.search(r'\b' + key + r'\s+' + value + r'\s*$', copy, re.M) for key, value in
                [('tests','153'), ('pass','153'), ('fail','0'), ('skipped','0')]), 'Copy tests incomplete')
    require('PASS: 6934 editable UI texts; no unregistered display candidates.' in build and
            'precache' in build and 'dist/sw.js' in build, 'Missing build or copy checks')
    installer = web.read_log(OUT / 'installer-linux.log')
    require('Ran 23 tests' in installer and installer.strip().endswith('OK'), 'Linux installer regression incomplete')
    preview = load(PREVIEW / 'preview.json')
    require(preview['baseline'] == commit and not preview['productionInstallation'] and preview['network'] == 'disabled'
            and preview['localPreviewSha256'] == sha((PREVIEW / 'index.html').read_bytes()), 'Preview lineage differs')
    browser, mobile = (load(PREVIEW / name) for name in ('browser.json', 'mobile.json'))
    for result in (browser, mobile):
        require(result['passed'] and not result['errors'] and not result['externalRequests'] and not result['productionWrites']
                and result['buildId'] == preview['buildId'], 'Candidate browser checks failed')
    require(len({a['id'] for a in browser['activities'] if not a.get('automatic')}) == 36 and
            {x['width'] for x in mobile['checks'] if isinstance(x, dict)} == {390, 430, 1440}, 'Missing activity or viewport')
    require(pwa == load(OUT / 'build-inventory.json'), 'Build changed since validation')
    return {'passed': True, 'source_commit': commit, 'pwa_sha256': pwa, 'baseline': report,
            'frontend_passed': tests['numPassedTests'], 'copy_tests': 153, 'copy_coverage': 6934,
            'linux_installer_tests': 23, 'browser': browser, 'mobile': mobile,
            'limits': ['Disposable installer files with Docker, systemd, identity and public HTTP doubles.',
                       'Desktop browser automation only. Physical phone and owner VNC results are separate.']}


def main():
    require(not sys.argv[1:] and not git('status', '--porcelain').strip(), 'Clean release checkout required')
    require(not (OUT / 'published.json').exists(), 'Published output is immutable')
    commit = git('rev-parse', 'HEAD').decode().strip()
    subprocess.run(['git','merge-base','--is-ancestor',baseline.BASE_COMMIT,commit], cwd=ROOT, check=True)
    protected = ('backend/app','backend/alembic','backend/pyproject.toml','backend/ai_gateway','src/features/management',
                 'management-version.json','android','site')
    require(not git('diff','--name-only',baseline.BASE_COMMIT,commit,'--',*protected), 'Protected source differs')
    old, new = json.loads(git('show',baseline.BASE_COMMIT+':package-lock.json')), load(ROOT/'package-lock.json')
    require(new['packages'][''].get('dependencies',{}).pop('three') == '0.182.0' and
            new['packages'].pop('node_modules/three')['integrity'] ==
            'sha512-GbHabT+Irv+ihI1/f5kIIsZ+Ef9Sl5A1Y7imvS5RQjWgtTPfPnZ43JmlYI7NtCRDK9zir20lQpfg8/9Yd02OvQ==',
            'Expected pinned renderer')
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
    for name in ('upgrade-companion.py', 'resume-sms-0.28.0-r1.py', *web.HELPERS):
        files[name] = (ROOT/'backend/deploy'/name).read_bytes().replace(b'\r\n', b'\n')
        compile(files[name], name, 'exec')
    files['verification.json'] = encoded(evidence(commit,pwa))
    files['release-notes.md'] = NOTES.read_bytes()
    manifest = {k: previous[k] for k in ('management_version','api_source_contract','database_revision','baseline_web_sha256',
                                          'management_source_sha256','container')}
    manifest.update(tag=TAG, source_commit=commit, software_version=VERSION, build_time=version['buildTime'],
                    baseline_tag=previous['tag'], baseline_commit=baseline.BASE_COMMIT, baseline_manifest_sha256=baseline.MANIFEST_SHA,
                    baseline_pwa_sha256=previous['pwa_sha256'], pwa_sha256=pwa, database_migration_required=False,
                    api_source_unchanged=True, deployment_scope='pwa-only', web_dependency_added='three@0.182.0',
                    contains_credentials=False, contains_real_data=False, installed_on_server=False,
                    files_sha256={n:sha(b) for n,b in files.items()})
    files['validation.json'] = encoded(manifest)
    require(len(files) <= 2000 and sum(map(len, files.values())) <= 64*1024**2, 'Installer archive limit exceeded')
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
    commands = ['curl -4fL --proto \'=https\' --proto-redir \'=https\' https://github.com/mojtabaaomidvar/FinanicalManagement/releases/download/'+TAG+'/install.sh -o /root/ky029.sh',
                "echo '"+sha(assets['install.sh'])+"  /root/ky029.sh' | sha256sum -c - && bash /root/ky029.sh"]
    require(max(map(len,commands)) <= 400, 'VNC limit exceeded')
    for name, data in assets.items():
        (OUT/name).write_bytes(data)
    (OUT/'install-commands.txt').write_text('\n\n'.join(commands)+'\n',encoding='utf-8')
    print(json.dumps(dict(tag=TAG,commit=commit,pwa_files=len(pwa),archive_bytes=len(packed),archive_sha256=sha(packed),
                          installer_sha256=sha(assets['install.sh']),command_lengths=list(map(len,commands))),indent=2))


if __name__ == '__main__':
    main()
