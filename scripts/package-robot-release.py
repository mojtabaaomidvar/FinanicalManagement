"""Package the approved robot/refresh release using the existing PWA lifecycle."""
from __future__ import annotations

import gzip
import importlib.util
import io
import json
import re
import shutil
import subprocess
import sys
import tarfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('robot_pack_core', ROOT / 'scripts/package-docked-nav-release.py')
core = importlib.util.module_from_spec(spec)
spec.loader.exec_module(core)
sha, load, git, module = core.sha, core.load, core.git, core.module
OUTPUT = ROOT / '.local-test/robot-release'
PREVIEW = OUTPUT / 'preview'
VERSION, TAG, ARCHIVE = '0.23.0', 'v0.23.0', 'robot-0.23.0.tgz'
BASE = '032183477ec43d8d78e6898f6cc2614abb0b8f83'
APPROVED = '2d22237fc190ab8b8cbcd127f011e901e42c8cb2'
BASE_SHA = '96d03380e53fee22a1e1a257616f9c2bc533dbbf4991aeab8afe1169efcc989d'
NOTES = ROOT / 'docs/deployment-robot-0.23.0.md'
EVIDENCE = OUTPUT / 'verification.json'
ASSETS = (ARCHIVE, 'validation.json', 'install.sh', 'khaneyar-0.23.0-test.html', 'test-build.json', 'verification.json', 'SHA256SUMS')


def sources():
    names = git('ls-files', '-z', '--', 'src', 'scripts', 'tools/copy-workbench', 'backend/deploy', 'index.html', 'vite.config.ts',
        'package.json', 'package-lock.json', 'release-history.json', 'docs/deployment-robot-0.23.0.md').decode().split('\0')
    return {n: sha((ROOT / n).read_bytes().replace(b'\r\n', b'\n')) for n in sorted(set(names) - {''})}


def bootstrap(checksum):
    helper = module('robot_bootstrap', 'scripts/package-history-release.py')
    helper.TAG, helper.ARCHIVE = TAG, ARCHIVE
    return helper.bootstrap(checksum).decode().replace('history-0.15.1', 'robot-0.23.0').replace(
        '"$release/upgrade-history.py"', '"$release/upgrade-robot.py"').encode()


def record_evidence():
    app = load(OUTPUT / 'frontend-final-tests.json')
    if not app.get('success') or app.get('numFailedTests') or app.get('numFailedTestSuites'):
        raise ValueError('Frontend tests incomplete')
    checks = {n: load(OUTPUT / (n + '-result.json')) for n in ('frontend-final', 'build', 'copy-tests-final', 'installer-windows', 'installer-linux')}
    if any(v['exit_code'] != 0 for v in checks.values()):
        raise ValueError('Required checks incomplete')
    preview = load(PREVIEW / 'build.json')
    paths = {'preview/mobile-insets-assistant-result.json': 78, 'navigation/nav-size-home-root.json': 13,
        'features/docked-feature-access-result.json': 11, 'settings/settings-refresh-billboard.json': 18,
        'gesture/pull-robot-glass.json': 29, '../quick-add-built/result.json': 4}
    reports = {}
    for name, count in paths.items():
        path = OUTPUT / name
        report = load(path)
        if len(report['checks']) != count or any(report.get(k) for k in ('errors', 'consoleErrors', 'externalRequests', 'failure')):
            raise ValueError('Browser check incomplete: ' + name)
        if 'buildId' in report and report['buildId'] != preview['buildId']:
            raise ValueError('Browser checks belong to another preview')
        reports[name] = {'groups': count, 'sha256': sha(path.read_bytes())}
    contrast_path = OUTPUT / 'gesture/glass-reading.json'
    contrast = load(contrast_path)
    if contrast.get('passed') is not True or len(contrast.get('observations', [])) != 108:
        raise ValueError('Glass reading matrix incomplete')
    reports['glass_reading'] = {'observations': len(contrast['observations']), 'sha256': sha(contrast_path.read_bytes())}
    collect = module('robot_collect_evidence', 'scripts/package-history-release.py').collect_tree
    evidence = {'passed': True, 'source_commit': git('rev-parse', 'HEAD').decode().strip(), 'source_sha256': sources(),
        'frontend_passed': app['numPassedTests'], 'checks': checks, 'browser_reports': reports,
        'artifacts_sha256': {n: sha(v) for n, v in collect(ROOT / 'dist', 'pwa/').items()},
        'limits': ['Physical phone, hardware vibration and human screen-reader acceptance are separate from automated checks.',
            'WebKit availability is recorded in the mobile report; Chromium layout/keyboard simulation is not physical Safari testing.',
            'Installer exercises real temporary filesystem/locks/journals; external Docker/systemd/HTTPS are doubles.']}
    EVIDENCE.write_text(json.dumps(evidence, indent=2, sort_keys=True) + '\n', encoding='utf-8')
    print('Source-bound robot release evidence recorded')


def main():
    if sys.argv[1:] == ['--record-evidence']:
        return record_evidence()
    if sys.argv[1:] or git('status', '--porcelain').strip():
        raise ValueError('Use clean committed release source')
    commit = git('rev-parse', 'HEAD').decode().strip()
    subprocess.run(['git', 'merge-base', '--is-ancestor', BASE, commit], cwd=ROOT, check=True)
    if git('diff', '--name-only', APPROVED, 'HEAD', '--', 'src', 'index.html').strip():
        raise ValueError('Application differs from approved source')
    if git('diff', '--name-only', BASE, 'HEAD', '--', 'backend/app', 'backend/alembic', 'backend/pyproject.toml',
        'backend/ai_gateway', 'src/domain', 'src/application', 'src/infrastructure', 'src/sw.ts', 'src/features/management',
        'management-version.json', 'android', 'site').strip():
        raise ValueError('Protected contracts changed')
    if git('diff', '--name-only', BASE, 'HEAD', '--', 'backend/deploy').decode().splitlines() != ['backend/deploy/upgrade-robot.py']:
        raise ValueError('Existing installer helpers changed')
    old, new = json.loads(git('show', BASE + ':package-lock.json')), load(ROOT / 'package-lock.json')
    for value in (old, new):
        value.pop('version')
        value['packages'][''].pop('version')
    if old != new:
        raise ValueError('Dependencies changed')
    evidence = load(EVIDENCE)
    if not evidence['passed'] or evidence['source_commit'] != commit or evidence['source_sha256'] != sources():
        raise ValueError('Source changed since checks')
    baseline_bytes = (OUTPUT / 'baseline-validation.json').read_bytes()
    if sha(baseline_bytes) != BASE_SHA:
        raise ValueError('Pinned manifest differs')
    baseline = json.loads(baseline_bytes)
    if (baseline['tag'], baseline['source_commit']) != ('v0.22.2', BASE):
        raise ValueError('Baseline source differs')
    files = module('robot_collect_final', 'scripts/package-history-release.py').collect_tree(ROOT / 'dist', 'pwa/')
    if {n: sha(v) for n, v in files.items()} != evidence['artifacts_sha256']:
        raise ValueError('Build changed since checks')
    if (load(ROOT / 'package.json')['version'], json.loads(files['pwa/version.json'])['version']) != (VERSION, VERSION):
        raise ValueError('Version differs')
    for name, digest in baseline['pwa_sha256'].items():
        if name.startswith('meal-library/') and sha(files['pwa/' + name]) != digest:
            raise ValueError('Recipe corpus changed')
    javascript = b'\n'.join(v for n, v in files.items() if n.endswith('.js'))
    if b'https://api.khaanehyar.ir' not in javascript or any(v in javascript for v in (b'__COPY_PREVIEW__', b'data-copy-sources', b'localhost:5701')):
        raise ValueError('Production/fixture separation differs')
    helpers = module('robot_palette_helpers', 'scripts/package-palette-release.py').HELPERS + ('upgrade-robot.py',)
    for name in helpers:
        files[name] = (ROOT / 'backend/deploy' / name).read_bytes().replace(b'\r\n', b'\n')
    files['verification.json'], files['release-notes.md'] = EVIDENCE.read_bytes(), NOTES.read_bytes()
    manifest = {'tag': TAG, 'source_commit': commit, 'software_version': VERSION, 'management_version': '0.4.4',
        'baseline_tag': 'v0.22.2', 'baseline_commit': BASE, 'baseline_manifest_sha256': BASE_SHA,
        'api_source_contract': '0.15.0', 'database_revision': '0043_notification_openings', 'database_migration_required': False,
        'deployment_scope': 'pwa-only', 'files_sha256': {n: sha(v) for n, v in files.items()},
        'pwa_sha256': {n[4:]: sha(v) for n, v in files.items() if n.startswith('pwa/')},
        'baseline_pwa_sha256': baseline['pwa_sha256'], 'baseline_web_sha256': baseline['baseline_web_sha256'],
        'management_source_sha256': baseline['management_source_sha256'], 'container': baseline['container'],
        'dependencies_unchanged': True, 'api_source_unchanged': True, 'contains_credentials': False, 'contains_real_data': False, 'installed_on_server': False}
    metadata = (json.dumps(manifest, indent=2, sort_keys=True) + '\n').encode()
    files['validation.json'] = metadata
    preview = load(PREVIEW / 'build.json')
    preview_bytes = Path(preview['path']).read_bytes()
    if preview['baseline'] != commit or sha(preview_bytes) != preview['sha256']:
        raise ValueError('Exact committed preview required')
    private = module('robot_private_scan', 'scripts/package-management-analytics.py').secret_values()
    for name, value in (files | {ASSETS[3]: preview_bytes}).items():
        if name.endswith('.py'):
            compile(value, name, 'exec')
        if any(secret in value for secret in private) or re.search(rb'-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{40,}', value):
            raise ValueError('Private material in release')
    content = io.BytesIO()
    with gzip.GzipFile(fileobj=content, mode='wb', mtime=0) as compressed, tarfile.open(fileobj=compressed, mode='w') as archive:
        for name, value in sorted(files.items()):
            item = tarfile.TarInfo(name)
            item.size, item.mode, item.mtime = len(value), 0o644, 0
            archive.addfile(item, io.BytesIO(value))
    packed = content.getvalue()
    test_build = {k: preview[k] for k in ('buildId', 'sourceHash', 'createdAt', 'bytes', 'sha256', 'fixture', 'network')}
    test_build.update(source_commit=commit, version=VERSION, asset=ASSETS[3], productionInstallation=False)
    assets = {ARCHIVE: packed, 'validation.json': metadata, 'install.sh': bootstrap(sha(packed)), ASSETS[3]: preview_bytes,
        'test-build.json': (json.dumps(test_build, indent=2) + '\n').encode(), 'verification.json': EVIDENCE.read_bytes()}
    assets['SHA256SUMS'] = ''.join(sha(v) + '  ' + n + '\n' for n, v in assets.items()).encode()
    if (OUTPUT / 'published.json').exists() and any((OUTPUT / n).read_bytes() != v for n, v in assets.items()):
        raise ValueError('Published assets immutable')
    for name, value in assets.items():
        (OUTPUT / name).write_bytes(value)
    bash = str(Path(shutil.which('git')).resolve().parent.parent / 'bin/bash.exe')
    subprocess.run([bash, '-n', str(OUTPUT / 'install.sh')], check=True)
    commands = ["curl -4fL --proto '=https' --proto-redir '=https' https://github.com/mojtabaaomidvar/FinanicalManagement/releases/download/" + TAG + '/install.sh -o /root/ky0230.sh',
        "echo '" + sha(assets['install.sh']) + "  /root/ky0230.sh' | sha256sum -c - && bash /root/ky0230.sh"]
    if any(len(v) > 400 for v in commands):
        raise ValueError('Fallback command too long')
    (OUTPUT / 'install-commands.txt').write_text('\n\n'.join(commands) + '\n', encoding='utf-8')
    print(json.dumps({'tag': TAG, 'source_commit': commit, 'pwa_files': len(manifest['pwa_sha256']), 'archive_sha256': sha(packed),
        'installer_sha256': sha(assets['install.sh']), 'command_lengths': list(map(len, commands)), 'private_scan': 'passed'}, indent=2))


if __name__ == '__main__':
    main()
