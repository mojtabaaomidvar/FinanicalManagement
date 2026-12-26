"""Build the PWA 0.44.0 and management web 0.8.0 release from verified 0.43.0."""
from __future__ import annotations

import gzip
import importlib.util
import io
import json
import re
import subprocess
import sys
import tarfile
from pathlib import Path

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / ".local-test/growth-release"
PREVIEW = OUT / "preview"
VERSION, TAG, ARCHIVE = "0.44.0", "v0.44.0", "growth-0.44.0.tgz"
BASELINE_COMMIT = "9a48c666305602bad0f4ca983abc321a4dfeb424"
BASELINE_MANIFEST_SHA = "4b14f65d54baafc3ab10b03c1048e944da15259ca25f25dadc6728c62065ee56"
MANAGEMENT_VERSION = "0.8.0"
API_CONTRACT = "0.23.0"
BASELINE_REVISION = "0049_transaction_entry_source"
REVISION = "0050_weekly_growth"
PROTECTED_PATHS = ("backend/pyproject.toml", "backend/ai_gateway",
                   "backend/management-worker.py", "android", "site")
ASSETS = (ARCHIVE, "validation.json", "install.sh", "verification.json", "test-build.json", "SHA256SUMS")
HELPERS = (
    "upgrade-growth.py", "growth-container.py", "access-container.py", "asset-costs-container.py", "notification-container.py", "photos-container.py",
    "management/upgrade-analytics.py", "management/upgrade-management-web.py",
)
spec = importlib.util.spec_from_file_location("growth_pack_common", ROOT / "scripts/package-sms-auto-release.py")
web = importlib.util.module_from_spec(spec)
spec.loader.exec_module(web)
history = web.module("growth_history_pack", "scripts/package-history-release.py")
pack = web.module("growth_pack_common", "scripts/package-management-analytics.py")
sha, load, git = web.sha, web.load, web.git


def encoded(value):
    return (json.dumps(value, indent=2, sort_keys=True) + "\n").encode()


def require(ok, error):
    if not ok:
        raise ValueError(error)


def bootstrap(checksum):
    history.TAG, history.ARCHIVE = TAG, ARCHIVE
    value = history.bootstrap(checksum).decode()
    value = value.replace("history-0.15.1", "growth-0.44.0").replace("upgrade-history.py", "upgrade-growth.py")
    for marker in (ARCHIVE, "/opt/khaneyar-management/releases/growth-0.44.0", "upgrade-growth.py", TAG):
        require(marker in value, "Bootstrap template changed: " + marker)
    return value.encode()


def evidence(commit, pwa):
    tests = load(OUT / "frontend-tests.json")
    require(tests.get("success") is True and not tests.get("numFailedTests")
            and tests.get("numPassedTests", 0) >= 1299, "Frontend regression failed")
    copy_tests = web.read_log(OUT / "copy-tests.log")
    require(all(re.search(r"\b" + key + r"\s+" + value + r"\s*$", copy_tests, re.M) for key, value in
                [("tests", "156"), ("pass", "156"), ("fail", "0"), ("skipped", "0")]), "Copy tests incomplete")
    build = web.read_log(OUT / "build.log")
    coverage = re.search(r"PASS: (\d+) editable UI texts; no unregistered display candidates\.", build)
    require(bool(coverage) and "precache" in build and "dist/sw.js" in build,
            "Missing build or copy coverage checks")
    require('PASS consent, withdrawal, offline retry, age gates' in web.read_log(ROOT.parent / 'consent.log')
            and 'PASS: 25 browser checks' in web.read_log(ROOT.parent / 'panel.log'), 'Missing growth checks')
    results = load(OUT / 'backend.json')
    require(results['backend_passed'] >= 285 and results['management_passed'] >= 226 and results['migration_passed'] == 1,
            'Backend suite or migration evidence missing')
    preview = load(PREVIEW / "test-build.json")
    browser = load(PREVIEW / "test-browser-result.json")
    require(preview.get("sourceCommit") == commit and preview.get("version") == VERSION
            and preview.get("feature") == "KY-013"
            and preview.get("managementVersion") == MANAGEMENT_VERSION
            and preview.get("apiSourceContract") == API_CONTRACT
            and preview.get("databaseRevision") == REVISION, "Preview lineage differs")
    require(browser.get("passed") is True and browser.get("build_id") == preview.get("buildId")
            and browser.get("source_hash") == preview.get("sourceHash")
            and not browser.get("errors") and not browser.get("external_requests")
            and [r['width'] for r in browser['checks']] == [320,375,390,1280], "Preview browser regression failed")
    for name, item in preview["files"].items():
        data = (PREVIEW / name).read_bytes()
        require(len(data) == item["bytes"] and sha(data) == item["sha256"], "Preview file differs: " + name)
    return {
        "passed": True, "source_commit": commit, "pwa_sha256": pwa,
        "protected_source_unchanged": False,
        "components": {"pwa": VERSION, "api": API_CONTRACT, "management": MANAGEMENT_VERSION,
                       "database": REVISION},
        "frontend_passed": tests["numPassedTests"],
        "copy_tests": 156, "copy_coverage": int(coverage.group(1)),
        "growth_browser": True, **results,
        "preview": {
            "buildId": preview["buildId"], "sourceHash": preview["sourceHash"],
            "webPreviewUrl": preview["webPreviewUrl"],
            "checks": len(browser["checks"]), "screenshots": len(browser["screenshots"]),
        },
        "limits": [
            "Automated browser and installer checks use local fixtures/doubles.",
            "Owner-accessible desktop and real-phone preview is delivered separately; automated viewports are not a device test.",
            "Publication is not installation; live server acceptance is recorded separately.",
        ],
    }


def main():
    require(not sys.argv[1:] and not git("status", "--porcelain").strip(), "Clean committed release source required")
    require(not (OUT / "published.json").exists(), "Published output is immutable")
    commit = git("rev-parse", "HEAD").decode().strip()
    subprocess.run(["git", "merge-base", "--is-ancestor", BASELINE_COMMIT, commit], cwd=ROOT, check=True)
    require(json.loads((ROOT / "package.json").read_text())["version"] == VERSION, "Unexpected PWA version")
    require(json.loads((ROOT / "management-version.json").read_text())["version"] == MANAGEMENT_VERSION,
            "Unexpected management version")
    require(not git("diff", "--name-only", BASELINE_COMMIT, "HEAD", "--", *PROTECTED_PATHS).strip(),
            "Protected API/schema/management/platform source changed")
    raw = (OUT / "baseline-validation.json").read_bytes()
    require(sha(raw) == BASELINE_MANIFEST_SHA, "Original baseline manifest differs")
    previous = json.loads(raw)
    require((previous.get("tag"), previous.get("software_version"), previous.get("source_commit"),
             previous.get("api_source_contract"), previous.get("management_version"),
             previous.get("database_revision")) == (
              "v0.43.0", "0.43.0", BASELINE_COMMIT, "0.22.0", "0.7.0", BASELINE_REVISION),
             "Unexpected 0.43.0 baseline contract")
    old, new = json.loads(git("show", BASELINE_COMMIT + ":package-lock.json")), load(ROOT / "package-lock.json")
    for row in (old, new):
        row.pop("version")
        row["packages"][""].pop("version")
    require(old == new, "Unexpected dependency changes")

    files = history.collect_tree(ROOT / "dist", "pwa/")
    require(json.loads(files["pwa/version.json"])["version"] == VERSION and "pwa/sw.js" in files,
            "Unexpected PWA build version or worker")
    js = b"\n".join(data for name, data in files.items() if name.endswith(".js"))
    require(b"https://api.khaanehyar.ir" in js and not any(
        marker in js for marker in (b"__COPY_PREVIEW__", b"data-copy-sources", b"localhost:5701", b"127.0.0.1:5800")),
        "Production API or fixture isolation differs")

    management = history.collect_tree(ROOT / '.local-test/management-web', 'web/')
    require(json.loads(management['web/version.json'])['version'] == MANAGEMENT_VERSION
            and 'web/management.html' in management, 'Management build differs')
    files.update(management)
    for path in [*previous['management_source_sha256'], 'backend/app/management/weekly.py', 'backend/app/management/growth_demo.py']:
        require(path.startswith('backend/') and path.endswith('.py') and '..' not in path, 'Unexpected management path')
        files['source/' + path] = (ROOT / path).read_bytes().replace(b"\r\n", b"\n")
    pack.add_tree(files, ROOT / "backend/app", "api/app/", {".py", ".json"})
    files["api/app/data/iranian-banks/LICENSE"] = (ROOT / "backend/app/data/iranian-banks/LICENSE").read_bytes()
    pack.add_tree(files, ROOT / "backend/alembic", "api/alembic/", {".py", ".mako"})
    for name in ("pyproject.toml", "alembic.ini"):
        files["api/" + name] = (ROOT / "backend" / name).read_bytes()
    files["api/Dockerfile"] = b'''ARG KHANEYAR_BASE
FROM ${KHANEYAR_BASE}
USER root
COPY --chown=10001:10001 app /app/app
COPY --chown=10001:10001 alembic /app/alembic
COPY --chown=10001:10001 alembic.ini /app/alembic.ini
USER appuser
'''
    for name in HELPERS:
        files[name] = (ROOT / "backend/deploy" / name).read_bytes().replace(b"\r\n", b"\n")
        compile(files[name], name, "exec")
    pwa = {name[4:]: sha(data) for name, data in files.items() if name.startswith("pwa/")}
    verification = evidence(commit, pwa)
    files["verification.json"] = encoded(verification)
    files["release-notes.md"] = (ROOT / "docs/deployment-growth-0.44.0.md").read_bytes()

    hashes = {name: sha(data) for name, data in files.items()}
    subtree = lambda prefix: {name[len(prefix):]: value for name, value in hashes.items() if name.startswith(prefix)}
    old_container = previous["container"]
    pyproject = sha((ROOT / "backend/pyproject.toml").read_bytes().replace(b"\r\n", b"\n"))
    require(pyproject == old_container["pyproject_sha256"], "Offline API image must preserve dependencies")
    schema = load(OUT / 'schema.json')
    require(schema['baseline'] == old_container['target_schema_sha256'] and schema['target'] != schema['baseline'], 'Migration evidence differs')
    container = {
        "app_sha256": {name[len("api/app/"):]: sha(data.replace(b"\r\n", b"\n"))
                       for name, data in files.items() if name.startswith("api/app/")},
        "alembic_sha256": {name[len("api/alembic/"):]: sha(data.replace(b"\r\n", b"\n"))
                           for name, data in files.items() if name.startswith("api/alembic/")},
        "baseline_app_variants": [old_container["app_sha256"]],
        "baseline_alembic_sha256": old_container["alembic_sha256"],
        "pyproject_sha256": pyproject,
        "baseline_pyproject_sha256": old_container["pyproject_sha256"],
        "baseline_schema_sha256": schema["baseline"],
        "target_schema_sha256": schema["target"],
        "images": old_container["images"],
    }
    require(container["app_sha256"] not in container["baseline_app_variants"], "API source must differ from baseline")
    require(set(old_container['app_sha256']) <= set(container['app_sha256']), 'Offline image cannot remove API files')
    require(set(container['alembic_sha256']) - set(old_container['alembic_sha256']) == {'versions/0050_weekly_growth.py'}
            and all(container['alembic_sha256'].get(k) == v for k,v in old_container['alembic_sha256'].items()),
            'Expected one new migration and no changes to prior ones')
    manifest = {
        "tag": TAG, "source_commit": commit, "software_version": VERSION,
        "build_time": json.loads(files["pwa/version.json"])["buildTime"],
        "management_version": MANAGEMENT_VERSION, "api_source_contract": API_CONTRACT,
        "baseline_tag": previous["tag"], "baseline_commit": BASELINE_COMMIT,
        "baseline_manifest_sha256": BASELINE_MANIFEST_SHA, "baseline_pwa_version": previous["software_version"],
        "baseline_pwa_sha256": previous["pwa_sha256"], "pwa_sha256": pwa,
        "baseline_web_sha256": previous["web_sha256"], "web_sha256": {n[4:]: sha(b) for n,b in management.items()},
        "baseline_management_source_sha256": previous["management_source_sha256"],
        "management_source_sha256": subtree("source/"),
        "database_baseline_revision": BASELINE_REVISION, "database_revision": REVISION,
        "database_migration_required": True, "deployment_scope": "pwa-api-management",
        "api_source_unchanged": False, "dependencies_unchanged": True,
        "gateway_modified": False, "android_modified": False,
        "files_sha256": hashes, "container": container,
        "contains_credentials": False, "contains_real_data": False, "installed_on_server": False,
    }
    files["validation.json"] = encoded(manifest)
    require(len(files) <= 2000 and sum(map(len, files.values())) <= 64 * 1024 ** 2, "Installer archive limit exceeded")
    secrets = pack.secret_values()
    for name, data in files.items():
        if name.endswith(".py"):
            compile(data, name, "exec")
        require(not any(secret in data for secret in secrets) and not re.search(
            rb"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{40,}|[CD]:\\\\Users\\\\",
            data), "Private or platform data in " + name)
        require(not name.endswith((".apk", ".aab", ".sqlite3", ".keystore", ".jks", ".env")),
                "Private/runtime file in package: " + name)

    stream = io.BytesIO()
    with gzip.GzipFile(fileobj=stream, mode="wb", mtime=0) as zipped, \
            tarfile.open(fileobj=zipped, mode="w") as archive:
        for name, data in sorted(files.items()):
            item = tarfile.TarInfo(name)
            item.size, item.mode, item.mtime = len(data), 0o644, 0
            archive.addfile(item, io.BytesIO(data))
    packed = stream.getvalue()
    assets = {
        ARCHIVE: packed,
        "install.sh": bootstrap(sha(packed)),
        "validation.json": files["validation.json"],
        "verification.json": files["verification.json"],
        "test-build.json": (PREVIEW / "test-build.json").read_bytes(),
    }
    assets["SHA256SUMS"] = "".join(sha(data) + "  " + name + "\n" for name, data in assets.items()).encode()
    commands = [
        "curl -4fL --proto '=https' --proto-redir '=https' https://github.com/mojtabaaomidvar/FinanicalManagement/releases/download/"
        + TAG + "/install.sh -o /root/ky0440.sh",
        "echo '" + sha(assets["install.sh"]) + "  /root/ky0440.sh' | sha256sum -c - && bash /root/ky0440.sh",
    ]
    require(max(map(len, commands)) <= 400, "VNC command limit exceeded")
    for name, data in assets.items():
        target = OUT / name
        if target.exists() and target.read_bytes() != data:
            raise ValueError("Existing release output differs; preserved: " + name)
        target.write_bytes(data)
    (OUT / "install-commands.txt").write_text("\n\n".join(commands) + "\n", encoding="utf-8")
    print(json.dumps({
        "tag": TAG, "commit": commit, "pwa_files": len(pwa),
        "archive_bytes": len(packed), "archive_sha256": sha(packed),
        "installer_sha256": sha(assets["install.sh"]), "command_lengths": list(map(len, commands)),
        "copy_coverage": verification["copy_coverage"],
        "assets": list(assets),
    }, indent=2))


if __name__ == "__main__":
    main()
