"""Package the PWA and two OCR service files; reuse the installed OCR runtime."""
from pathlib import Path
import gzip
import io
import json
import re
import runpy
import subprocess
import tarfile

b = runpy.run_path(str(Path(__file__).with_name('package-receipt-release.py')))
root = b['ROOT']
out = root / '.local-test/expense-receipt-release'
preview_dir = out / 'preview'
sha, load, git, encode = b['sha'], b['load'], b['git'], b['encoded']
tag, version, api, revision = 'v0.52.1', '0.52.1', '0.28.1', '0052_purchase_receipts'
baseline = '8e0436e0204d7d6425ccb845adb7d66d19a37c99'
baseline_sha = '2f1763d9c4569dc33975a0c19ea173094cbe2ab6bee5ad343080352298b0dcf1'
archive_name = 'expense-receipt-0.52.1.tgz'
allowed = {'services/receipt_ocr.py', 'services/receipt_grid.py'}


def package():
    assert not git('status','--porcelain').strip() and not (out/'published.json').exists()
    commit = git('rev-parse','HEAD').decode().strip()
    subprocess.run(['git','merge-base','--is-ancestor',baseline,commit], cwd=root, check=True)
    raw = (out/'baseline-validation.json').read_bytes()
    old = json.loads(raw)
    assert sha(raw)==baseline_sha and old['source_commit']==baseline and old['software_version']=='0.52.0'
    assert old['database_revision']==revision and old['management_version']=='0.8.0'
    assert not git('diff','--name-only',baseline,'HEAD','--',*b['PROTECTED_PATHS'],'backend/alembic','backend/pyproject.toml').strip()
    assert load(root/'package.json')['version']==version and load(root/'management-version.json')['version']=='0.8.0'
    before, after = json.loads(git('show',baseline+':package-lock.json')), load(root/'package-lock.json')
    for lock in (before,after):
        del lock['version'], lock['packages']['']['version']
    assert before==after
    assert set(git('diff','--name-only',baseline,'HEAD','--','backend/app').decode().splitlines())=={'backend/app/'+p for p in allowed}
    files = b['history'].collect_tree(root/'dist','pwa/')
    # This authoring note contains a workstation path and is not a runtime asset.
    files.pop('pwa/meal-library/README.md', None)
    js = b'\n'.join(data for name,data in files.items() if name.endswith('.js'))
    assert b'https://api.khaanehyar.ir' in js and b'supp.khaanehyar.ir' in js
    assert not any(s in js for s in (b'__COPY_PREVIEW__',b'data-copy-sources',b'localhost:5701'))
    version_file=json.loads(files['pwa/version.json'])
    assert version_file['version']==version and 'pwa/sw.js' in files
    previous = old['container']
    container = dict(previous, baseline_app_variants=[previous['app_sha256']], app_sha256=previous['app_sha256'].copy(),
                     baseline_alembic_sha256=previous['alembic_sha256'], baseline_schema_sha256=previous['target_schema_sha256'], expense_receipt_entry=True)
    for name in sorted(allowed):
        path='backend/app/'+name
        if name == 'services/receipt_grid.py':
            assert name not in previous['app_sha256'] and not git('ls-tree', baseline, '--', path)
        else:
            assert previous['app_sha256'][name]==sha(git('show',baseline+':'+path).replace(b'\r\n',b'\n'))
        data=git('show','HEAD:'+path).replace(b'\r\n',b'\n')
        container['app_sha256'][name]=sha(data)
        files['api/app/'+name]=data
    files['api/Dockerfile']=b'ARG KHANEYAR_BASE\nFROM ${KHANEYAR_BASE}\nCOPY --chown=10001:10001 app /app/app\n'
    for name in (*b['HELPERS'],'upgrade-expense-receipt.py'):
        files[name]=(root/'backend/deploy'/name).read_bytes().replace(b'\r\n',b'\n')
    pwa={n[4:]:sha(data) for n,data in files.items() if n.startswith('pwa/')}
    tests=load(out/'frontend-tests.json')
    backend=b['web'].read_log(out/'backend.log')
    backend_count=sum(len(s) for s in re.findall(r'^([.]+) +\[',backend,re.M))
    copy=b['web'].read_log(out/'copy-tests.log')
    coverage=re.search(r'PASS: (\d+) editable UI texts',b['web'].read_log(out/'build.log'))
    meta, browser=load(preview_dir/'test-build.json'),load(preview_dir/'test-browser-result.json')
    assert tests['success'] and tests['numPassedTests']>=1314 and backend_count>=42 and '[100%]' in backend and not re.search(r'FAILED|ERRORS',backend)
    assert coverage and all(re.search(r'\b'+k+r'\s+'+v+r'\s*$',copy,re.M) for k,v in [('tests','157'),('pass','157'),('fail','0')])
    assert (meta['sourceCommit'],meta['version'],meta['apiSourceContract'],meta['databaseRevision'])==(commit,version,api,revision)
    assert meta['sourceHash']==sha((preview_dir/'index.html').read_bytes())==browser['source_hash'] and browser['passed'] and len(browser['checks'])==4 and not browser['errors'] and not browser['external_requests']
    files['verification.json']=encode(dict(source_commit=commit,passed=True,frontend_passed=tests['numPassedTests'],backend_passed=backend_count,
        copy_tests=157,copy_coverage=int(coverage[1]),browser=browser,preview=meta,installer_simulation='separate pre-publication check'))
    manifest=dict(tag=tag,source_commit=commit,software_version=version,api_source_contract=api,management_version='0.8.0',
        build_time=version_file['buildTime'],baseline_tag=old['tag'],baseline_commit=baseline,baseline_manifest_sha256=baseline_sha,
        baseline_pwa_version=old['software_version'],baseline_pwa_sha256=old['pwa_sha256'],pwa_sha256=pwa,baseline_web_sha256=old['web_sha256'],
        web_sha256=old['web_sha256'],management_source_sha256=old['management_source_sha256'],database_baseline_revision=revision,
        database_revision=revision,database_migration_required=False,deployment_scope='pwa-api',api_source_unchanged=False,dependencies_unchanged=True,
        gateway_modified=False,android_modified=False,container=container,files_sha256={n:sha(data) for n,data in files.items()},
        contains_credentials=False,contains_real_data=False,installed_on_server=False)
    files['validation.json']=encode(manifest)
    private=b['pack'].secret_values()
    for name,data in files.items():
        if name.endswith('.py'): compile(data,name,'exec')
        assert not any(v in data for v in private) and not re.search(rb'-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{40,}|[CD]:\\Users\\',data),name
    stream=io.BytesIO()
    with gzip.GzipFile(fileobj=stream, mode='wb', mtime=0) as zipped, tarfile.open(fileobj=zipped,mode='w') as archive:
        for name,data in sorted(files.items()):
            member=tarfile.TarInfo(name); member.size=len(data); member.mode=0o644
            archive.addfile(member,io.BytesIO(data))
    payload=stream.getvalue()
    history=b['history']; history.TAG,history.ARCHIVE=tag,archive_name
    script=history.bootstrap(sha(payload)).replace(b'history-0.15.1',b'expense-receipt-0.52.1').replace(b'upgrade-history.py',b'upgrade-expense-receipt.py')
    assert b'/opt/khaneyar-management/releases/expense-receipt-0.52.1' in script and archive_name.encode() in script
    assets={archive_name:payload,'install.sh':script,'validation.json':files['validation.json'],'verification.json':files['verification.json'],
            'test-build.json':(preview_dir/'test-build.json').read_bytes(),meta['buildId']+'.html':(preview_dir/'index.html').read_bytes()}
    assets['SHA256SUMS']=''.join(f'{sha(data)}  {name}\n' for name,data in assets.items()).encode()
    for name,data in assets.items():
        path=out/name
        if path.exists(): assert path.read_bytes()==data,name
        else: path.write_bytes(data)
    commands=[f"curl -4fL --proto '=https' --proto-redir '=https' https://github.com/mojtabaaomidvar/FinanicalManagement/releases/download/{tag}/install.sh -o /root/ky0521.sh",
              f"echo '{sha(script)}  /root/ky0521.sh' | sha256sum -c - && bash /root/ky0521.sh"]
    assert max(map(len,commands))<=400
    (out/'install-commands.txt').write_text('\n\n'.join(commands)+'\n',encoding='utf8')
    print(tag,commit,len(payload),sha(payload),sha(script),list(map(len,commands)))


if __name__=='__main__': package()
