"""Create the PWA and API 0.50.0 release from verified 0.49.0."""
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
OUT = ROOT / ".local-test/signup-release"
PREVIEW = OUT / "preview"
VERSION, TAG, ARCHIVE = "0.50.0", "v0.50.0", "signup-0.50.0.tgz"
BASELINE_COMMIT = "487431e335048e1630720c1299c9ec19f2d05a94"
BASELINE_MANIFEST_SHA = "68cd71ba191482c0e33d1a40a00290496935b314c436be3c8318e598183e3a2f"
MANAGEMENT_VERSION = "0.8.0"
API_CONTRACT = "0.26.0"
REVISION = "0051_family_referrals"
PROTECTED_PATHS = ("backend/alembic", "backend/pyproject.toml", "backend/ai_gateway",
                   "src/features/management", "management-version.json", "android")
ASSETS = (ARCHIVE, "validation.json", "install.sh", "verification.json", "test-build.json", "SHA256SUMS")
HELPERS = (
    "upgrade-signup.py", "referral-container.py", "growth-container.py", "access-container.py", "asset-costs-container.py", "notification-container.py", "photos-container.py",
    "management/upgrade-analytics.py", "management/upgrade-management-web.py",
)
spec = importlib.util.spec_from_file_location("signup_pack_common", ROOT / "scripts/package-sms-auto-release.py")
web = importlib.util.module_from_spec(spec)
spec.loader.exec_module(web)
history = web.module("signup_history_pack", "scripts/package-history-release.py")
pack = web.module("signup_pack_common", "scripts/package-management-analytics.py")
sha, load, git = web.sha, web.load, web.git


def encoded(value):
    return (json.dumps(value, indent=2, sort_keys=True) + "\n").encode()


def require(ok, error):
    if not ok:
        raise ValueError(error)


def bootstrap(checksum):
    history.TAG, history.ARCHIVE = TAG, ARCHIVE
    value = history.bootstrap(checksum).decode()
    value = value.replace("history-0.15.1", "signup-0.50.0").replace("upgrade-history.py", "upgrade-signup.py")
    for marker in (ARCHIVE, "/opt/khaneyar-management/releases/signup-0.50.0", "upgrade-signup.py", TAG):
        require(marker in value, "Bootstrap template changed: " + marker)
    return value.encode()


def evidence(commit, pwa):
    tests = load(OUT / "frontend-tests.json")
    require(tests.get("success") is True and not tests.get("numFailedTests")
            and tests.get("numPassedTests", 0) >= 1300, "Frontend regression failed")
    copy_tests = web.read_log(OUT / "copy-tests.log")
    require(all(re.search(r"\b" + key + r"\s+" + value + r"\s*$", copy_tests, re.M) for key, value in
                [("tests", "157"), ("pass", "157"), ("fail", "0"), ("skipped", "0")]), "Copy tests incomplete")
    build = web.read_log(OUT / "build.log")
    coverage = re.search(r"PASS: (\d+) editable UI texts; no unregistered display candidates\.", build)
    require(bool(coverage) and "precache" in build and "dist/sw.js" in build,
            "Missing build or copy coverage checks")
    widths = [375, 320, 844, 1280]
    result = load(ROOT / '.local-test/copy-workbench/preview-results.json')
    checks = [c['name'] for c in result['checks']]
    require(all('scenario:first-join-login:' + case in checks for case in ('complete','skip-start','skip-middle','limited','none','dark','existing','escape'))
            and len(checks) >= 22 and 'scenario:auth-register' in checks and 'scenario:auth-otp:login' in checks and 'scenario:invite:retry' in checks
            and all(not result[k] for k in ('failures','pageErrors','blockedRequests','unknownEndpoints')), 'Signup regression')
    backend = web.read_log(OUT / 'backend.log')
    passed = sum(len(x) for x in re.findall(r'^([.]+) +\[',backend,re.M))
    require(passed == 122 and '[100%]' in backend and 'FAILED' not in backend and 'ERRORS' not in backend, 'Backend regression')
    preview = load(PREVIEW / "test-build.json")
    browser = load(PREVIEW / "test-browser-result.json")
    require(preview.get("sourceCommit") == commit and preview.get("version") == VERSION
            and preview.get("feature") == "KY-015"
            and preview.get("managementVersion") == MANAGEMENT_VERSION
            and preview.get("apiSourceContract") == API_CONTRACT
            and preview.get("databaseRevision") == REVISION, "Preview lineage differs")
    require(browser.get("passed") is True and browser.get("build_id") == preview.get("buildId")
            and browser.get("source_hash") == preview.get("sourceHash")
            and not browser.get("errors") and not browser.get("external_requests")
            and [c["width"] for c in browser["checks"]] == widths, "Preview browser regression failed")
    for name, item in preview["files"].items():
        data = (PREVIEW / name).read_bytes()
        require(len(data) == item["bytes"] and sha(data) == item["sha256"], "Preview file differs: " + name)
    return {
        "passed": True, "source_commit": commit, "pwa_sha256": pwa,
        "protected_source_unchanged": True,
        "backend_passed": passed, "frontend_passed": tests["numPassedTests"],
        "copy_tests": 157, "copy_coverage": int(coverage.group(1)),
        "signup_preview": {"widths": widths, "errors": 0, "external_requests": 0},
        "browser_checks": checks,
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
              "v0.49.0", "0.49.0", BASELINE_COMMIT, "0.25.0", MANAGEMENT_VERSION, REVISION),
             "Unexpected 0.49.0 baseline contract")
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

    allowed = {"services/auth.py", "schemas/auth.py"}
    paths = git("diff", "--name-only", BASELINE_COMMIT, "HEAD", "--", "backend/app").decode().splitlines()
    require(set(paths) == {"backend/app/" + path for path in allowed}, "Unexpected API changes")
    previous_container = previous["container"]
    container = dict(previous_container, baseline_app_variants=[previous_container["app_sha256"]],
                     baseline_alembic_sha256=previous_container["alembic_sha256"],
                     baseline_schema_sha256=previous_container["target_schema_sha256"],
                     app_sha256=previous_container["app_sha256"].copy())
    for path in sorted(allowed):
        data = git("show", "HEAD:backend/app/" + path).replace(b"\r\n", b"\n")
        require(sha(git("show", BASELINE_COMMIT + ":backend/app/" + path).replace(b"\r\n", b"\n"))
                == previous_container["app_sha256"][path], "API baseline mismatch")
        container["app_sha256"][path] = sha(data)
        files["api/app/" + path] = data
    files["api/Dockerfile"] = b"ARG KHANEYAR_BASE\nFROM ${KHANEYAR_BASE}\nUSER root\nCOPY --chown=10001:10001 app /app/app\nUSER appuser\n"
    require(git('diff','--name-only',BASELINE_COMMIT,'HEAD','--','site').decode().splitlines() == ['site/index.html'], 'Unrelated site changes')
    site = (OUT/'site-before.html').read_bytes()
    require(sha(site) == '5f2625c1c7ec54f6dd495c8106bedce776296640aab79541d87e1ae8fcfd39bd', 'Site baseline mismatch')
    snippet = re.search(rb'    <!-- KY-015 registration link -->.*?<!-- /KY-015 -->\n', git('show','HEAD:site/index.html'), re.S).group().replace(b'\n',b'\r\n')
    anchor = b'    <meta charset="utf-8" />\r\n'
    files['site/index.html'] = site.replace(anchor, anchor + snippet)
    require(sha(files['site/index.html']) == '53d963639836eeb6defe5178eb52ad4460ae2ac8b4ed7c1921c51b7b7cb602d6', 'Site differs')
    for name in HELPERS:
        files[name] = (ROOT / "backend/deploy" / name).read_bytes().replace(b"\r\n", b"\n")
        compile(files[name], name, "exec")
    pwa = {name[4:]: sha(data) for name, data in files.items() if name.startswith("pwa/")}
    verification = evidence(commit, pwa)
    files["verification.json"] = encoded(verification)
    files["release-notes.md"] = (ROOT / "docs/deployment-signup-0.50.0.md").read_bytes()

    hashes = {name: sha(data) for name, data in files.items()}
    manifest = {
        "tag": TAG, "source_commit": commit, "software_version": VERSION,
        "build_time": json.loads(files["pwa/version.json"])["buildTime"],
        "management_version": MANAGEMENT_VERSION, "api_source_contract": API_CONTRACT,
        "baseline_tag": previous["tag"], "baseline_commit": BASELINE_COMMIT,
        "baseline_manifest_sha256": BASELINE_MANIFEST_SHA, "baseline_pwa_version": previous["software_version"],
        "baseline_pwa_sha256": previous["pwa_sha256"], "pwa_sha256": pwa,
        "baseline_web_sha256": previous["web_sha256"], "web_sha256": previous["web_sha256"],
        "management_source_sha256": previous["management_source_sha256"],
        "database_baseline_revision": REVISION, "database_revision": REVISION,
        "database_migration_required": False, "deployment_scope": "pwa-api-site",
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
        + TAG + "/install.sh -o /root/ky0500.sh",
        "echo '" + sha(assets["install.sh"]) + "  /root/ky0500.sh' | sha256sum -c - && bash /root/ky0500.sh",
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
