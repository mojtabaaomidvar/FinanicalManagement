"""Create the pinned PWA 0.37.0 / API 0.20.0 / management web 0.4.5 release."""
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
OUT = ROOT / ".local-test/sections-release"
PREVIEW = OUT / "preview"
VERSION, TAG, ARCHIVE = "0.37.0", "v0.37.0", "sections-0.37.0.tgz"
BASELINE_COMMIT = "4b809e81140b415478f2cd6bce2128c3041ac79f"
BASELINE_MANIFEST_SHA = "97e9230cf176b11fe227625431bade84e2db5d262aa5a6a38e9d816f7e0fddfb"
MANAGEMENT_VERSION = "0.4.5"
API_CONTRACT = "0.20.0"
REVISION = "0047_meal_images"
ASSETS = (ARCHIVE, "validation.json", "install.sh", "verification.json", "test-build.json", "SHA256SUMS")
HELPERS = (
    "upgrade-sections.py", "sections-container.py", "upgrade-home2.py",
    "notification-container.py", "photos-container.py",
    "management/upgrade-analytics.py", "management/upgrade-management-web.py",
)
spec = importlib.util.spec_from_file_location("sections_pack_common", ROOT / "scripts/package-sms-auto-release.py")
web = importlib.util.module_from_spec(spec)
spec.loader.exec_module(web)
history = web.module("sections_history_pack", "scripts/package-history-release.py")
pack = web.module("sections_pack_common", "scripts/package-management-analytics.py")
sha, load, git = web.sha, web.load, web.git


def encoded(value):
    return (json.dumps(value, indent=2, sort_keys=True) + "\n").encode()


def require(ok, error):
    if not ok:
        raise ValueError(error)


def bootstrap(checksum):
    history.TAG, history.ARCHIVE = TAG, ARCHIVE
    value = history.bootstrap(checksum).decode()
    value = value.replace("history-0.15.1", "sections-0.37.0").replace("upgrade-history.py", "upgrade-sections.py")
    for marker in (ARCHIVE, "/opt/khaneyar-management/releases/sections-0.37.0", "upgrade-sections.py", TAG):
        require(marker in value, "Bootstrap template changed: " + marker)
    return value.encode()


def evidence(commit, pwa):
    tests = load(OUT / "frontend-tests.json")
    require(tests.get("success") is True and not tests.get("numFailedTests")
            and tests.get("numPassedTests", 0) >= 1200, "Frontend regression failed")
    management_tests = web.read_log(OUT / "management-tests.log")
    match = re.search(r"(\d+) passed, (\d+) skipped", management_tests)
    require(match and int(match.group(1)) >= 155 and int(match.group(2)) <= 5, "Management regression incomplete")
    copy_tests = web.read_log(OUT / "copy-tests.log")
    require(all(re.search(r"\b" + key + r"\s+" + value + r"\s*$", copy_tests, re.M) for key, value in
                [("tests", "153"), ("pass", "153"), ("fail", "0"), ("skipped", "0")]), "Copy tests incomplete")
    build = web.read_log(OUT / "build.log")
    require("PASS: 7053 editable UI texts; no unregistered display candidates." in build
            and "precache" in build and "dist/sw.js" in build, "Missing build or copy coverage checks")
    backend = web.read_log(OUT / "backend-contract.log")
    require("ALL BACKEND KY-042 CHECKS PASSED" in backend, "Backend contract checks incomplete")
    browser_dirs = sorted((ROOT / ".local-test/management-browser").glob("*/results.json"))
    require(bool(browser_dirs), "Management browser evidence missing")
    management_browser = load(browser_dirs[-1])
    require(len(management_browser.get("checks", [])) >= 23
            and not management_browser.get("consoleErrors") and not management_browser.get("pageErrors")
            and not management_browser.get("externalRequests")
            and len(management_browser.get("screenshots", [])) >= 37, "Management browser regression failed")
    preview = load(PREVIEW / "test-build.json")
    browser = load(PREVIEW / "test-browser-result.json")
    require(preview.get("sourceCommit") == commit and preview.get("version") == VERSION
            and preview.get("managementVersion") == MANAGEMENT_VERSION
            and preview.get("apiSourceContract") == API_CONTRACT
            and preview.get("databaseRevision") == REVISION, "Preview lineage differs")
    require(browser.get("passed") is True and browser.get("build_id") == preview.get("buildId")
            and browser.get("source_hash") == preview.get("sourceHash")
            and not browser.get("errors") and not browser.get("external_requests")
            and len(browser.get("checks", [])) >= 6, "Preview browser regression failed")
    for name, item in preview["files"].items():
        data = (PREVIEW / name).read_bytes()
        require(len(data) == item["bytes"] and sha(data) == item["sha256"], "Preview file differs: " + name)
    return {
        "passed": True, "source_commit": commit, "pwa_sha256": pwa,
        "frontend_passed": tests["numPassedTests"],
        "management_tests": {"passed": int(match.group(1)), "skipped": int(match.group(2))},
        "copy_tests": 153, "copy_coverage": 7053,
        "management_browser": {
            "checks": len(management_browser["checks"]),
            "screenshots": len(management_browser["screenshots"]),
            "console_errors": 0, "page_errors": 0, "external_requests": 0,
        },
        "backend_contract": "passed",
        "preview": {
            "buildId": preview["buildId"], "sourceHash": preview["sourceHash"],
            "webPreviewUrl": preview["webPreviewUrl"],
            "checks": len(browser["checks"]), "screenshots": len(browser["screenshots"]),
        },
        "limits": [
            "Automated browser, API contract and installer checks use local fixtures/doubles.",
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
    raw = (OUT / "baseline-validation.json").read_bytes()
    require(sha(raw) == BASELINE_MANIFEST_SHA, "Original baseline manifest differs")
    previous = json.loads(raw)
    require((previous.get("tag"), previous.get("software_version"), previous.get("source_commit"),
             previous.get("api_source_contract"), previous.get("database_revision")) == (
             "v0.36.1", "0.36.1", BASELINE_COMMIT, "0.19.0", REVISION), "Unexpected 0.36.1 baseline contract")
    old, new = json.loads(git("show", BASELINE_COMMIT + ":package-lock.json")), load(ROOT / "package-lock.json")
    for row in (old, new):
        row.pop("version")
        row["packages"][""].pop("version")
    require(old == new, "Unexpected dependency changes")

    files = history.collect_tree(ROOT / "dist", "pwa/") | history.collect_tree(ROOT / ".local-test/management-web", "web/")
    require(json.loads(files["pwa/version.json"])["version"] == VERSION and "pwa/sw.js" in files,
            "Unexpected PWA build version or worker")
    require(json.loads(files["web/version.json"])["version"] == MANAGEMENT_VERSION, "Unexpected management web build")
    js = b"\n".join(data for name, data in files.items() if name.endswith(".js"))
    require(b"https://api.khaanehyar.ir" in js and not any(
        marker in js for marker in (b"__COPY_PREVIEW__", b"data-copy-sources", b"localhost:5701", b"127.0.0.1:5800")),
        "Production API or fixture isolation differs")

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
    files["release-notes.md"] = (ROOT / "docs/deployment-sections-0.37.0.md").read_bytes()

    hashes = {name: sha(data) for name, data in files.items()}
    subtree = lambda prefix: {name[len(prefix):]: value for name, value in hashes.items() if name.startswith(prefix)}
    old_container = previous["container"]
    pyproject = sha((ROOT / "backend/pyproject.toml").read_bytes().replace(b"\r\n", b"\n"))
    require(pyproject == old_container["pyproject_sha256"], "Offline API image must preserve dependencies")
    container = {
        "app_sha256": {name[len("api/app/"):]: sha(data.replace(b"\r\n", b"\n"))
                       for name, data in files.items() if name.startswith("api/app/")},
        "alembic_sha256": {name[len("api/alembic/"):]: sha(data.replace(b"\r\n", b"\n"))
                           for name, data in files.items() if name.startswith("api/alembic/")},
        "baseline_app_variants": [old_container["app_sha256"], *old_container["baseline_app_variants"]],
        "baseline_alembic_sha256": old_container["alembic_sha256"],
        "pyproject_sha256": pyproject,
        "baseline_pyproject_sha256": old_container["pyproject_sha256"],
        "baseline_schema_sha256": old_container["baseline_schema_sha256"],
        "target_schema_sha256": old_container["target_schema_sha256"],
        "images": old_container["images"],
    }
    require(container["app_sha256"] not in container["baseline_app_variants"], "API source must differ from baseline")
    manifest = {
        "tag": TAG, "source_commit": commit, "software_version": VERSION,
        "build_time": json.loads(files["pwa/version.json"])["buildTime"],
        "management_version": MANAGEMENT_VERSION, "api_source_contract": API_CONTRACT,
        "baseline_tag": previous["tag"], "baseline_commit": BASELINE_COMMIT,
        "baseline_manifest_sha256": BASELINE_MANIFEST_SHA, "baseline_pwa_version": previous["software_version"],
        "baseline_pwa_sha256": previous["pwa_sha256"], "pwa_sha256": pwa,
        "baseline_web_sha256": previous["baseline_web_sha256"], "web_sha256": subtree("web/"),
        "management_source_sha256": previous["management_source_sha256"],
        "database_baseline_revision": REVISION, "database_revision": REVISION,
        "database_migration_required": False, "deployment_scope": "pwa-api-management-web",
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
        + TAG + "/install.sh -o /root/ky037.sh",
        "echo '" + sha(assets["install.sh"]) + "  /root/ky037.sh' | sha256sum -c - && bash /root/ky037.sh",
    ]
    require(max(map(len, commands)) <= 400, "VNC command limit exceeded")
    for name, data in assets.items():
        target = OUT / name
        if target.exists() and target.read_bytes() != data:
            raise ValueError("Existing release output differs; preserved: " + name)
        target.write_bytes(data)
    (OUT / "install-commands.txt").write_text("\n\n".join(commands) + "\n", encoding="utf-8")
    print(json.dumps({
        "tag": TAG, "commit": commit, "pwa_files": len(pwa), "web_files": len(subtree("web/")),
        "archive_bytes": len(packed), "archive_sha256": sha(packed),
        "installer_sha256": sha(assets["install.sh"]), "command_lengths": list(map(len, commands)),
        "assets": list(assets),
    }, indent=2))


if __name__ == "__main__":
    main()
