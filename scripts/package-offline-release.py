"""Create the PWA-only 0.52.2 release from verified 0.52.1."""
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
OUT = ROOT / ".local-test/offline-release"
PREVIEW = OUT / "preview"
VERSION, TAG, ARCHIVE = "0.52.2", "v0.52.2", "offline-0.52.2.tgz"
BASELINE_COMMIT = "4d70c8c1953059311ccca6e7ca9cf2423fb3c0c4"
BASELINE_MANIFEST_SHA = "9348fcaf29d8ce1655f123f89ad41e642614a4ed7d5608ce79ba07ee66492698"
MANAGEMENT_VERSION = "0.8.0"
API_CONTRACT = "0.28.1"
REVISION = "0052_purchase_receipts"
PROTECTED_PATHS = ("backend/app", "backend/alembic", "backend/pyproject.toml", "backend/ai_gateway",
                   "src/features/management", "management-version.json", "android", "site")
ASSETS = (ARCHIVE, "validation.json", "install.sh", "verification.json", "test-build.json", "SHA256SUMS")
HELPERS = (
    "upgrade-offline.py", "receipt-container.py", "referral-container.py", "growth-container.py", "access-container.py", "asset-costs-container.py", "notification-container.py", "photos-container.py",
    "management/upgrade-analytics.py", "management/upgrade-management-web.py",
)
spec = importlib.util.spec_from_file_location("offline_pack_common", ROOT / "scripts/package-sms-auto-release.py")
web = importlib.util.module_from_spec(spec)
spec.loader.exec_module(web)
history = web.module("offline_history_pack", "scripts/package-history-release.py")
pack = web.module("offline_pack_common", "scripts/package-management-analytics.py")
sha, load, git = web.sha, web.load, web.git


def encoded(value):
    return (json.dumps(value, indent=2, sort_keys=True) + "\n").encode()


def require(ok, error):
    if not ok:
        raise ValueError(error)


def bootstrap(checksum):
    history.TAG, history.ARCHIVE = TAG, ARCHIVE
    value = history.bootstrap(checksum).decode()
    value = value.replace("history-0.15.1", "offline-0.52.2").replace("upgrade-history.py", "upgrade-offline.py")
    for marker in (ARCHIVE, "/opt/khaneyar-management/releases/offline-0.52.2", "upgrade-offline.py", TAG):
        require(marker in value, "Bootstrap template changed: " + marker)
    return value.encode()


def evidence(commit, pwa):
    web_tests = load(OUT / "frontend-tests.json")
    require(web_tests["success"] and web_tests["numPassedTests"] >= 1317 and not web_tests["numFailedTests"], "Frontend tests")
    copy = web.read_log(OUT / "copy-tests.log")
    for key, value in [("tests", 157), ("pass", 157), ("fail", 0), ("skipped", 0)]:
        require(re.search(r"\b" + key + r"\s+" + str(value) + r"\s*$", copy, re.M), "Copy tests: " + key)
    build = web.read_log(OUT / "build.log")
    coverage = re.search(r"PASS: (\d+) editable UI texts; no unregistered display candidates", build)
    require(coverage and int(coverage[1]) >= 7733 and "precache" in build and "dist/sw.js" in build, "Build incomplete")
    actions = ROOT / ".local-test/offline-actions"
    bills = load(actions / "result.json")["checks"]
    finance = load(actions / "finance-results.json")
    require(len(bills) == 14 and all(row["passed"] for row in bills), "Action scenarios")
    require(len({row["test"] for row in finance}) == 23 and all(not row["errors"] and not row["external"]
            and not row["reads"] and all(w["online"] for w in row["writes"]) for row in finance), "Financial scenarios")
    preview = load(PREVIEW / "test-build.json")
    browser = load(PREVIEW / "test-browser-result.json")
    require((preview["sourceCommit"], preview["version"], preview["apiSourceContract"], preview["databaseRevision"],
             preview["managementVersion"]) == (commit, VERSION, API_CONTRACT, REVISION, MANAGEMENT_VERSION), "Preview lineage")
    require(preview["sourceHash"] == browser["sourceHash"] == sha((PREVIEW / "index.html").read_bytes()) and browser["passed"]
            and not browser["errors"] and not browser["external_requests"] and len(browser["checks"]) == 4, "Offline test file")
    return dict(source_commit=commit, passed=True, frontend_passed=web_tests["numPassedTests"], copy_tests=157,
                copy_coverage=int(coverage[1]), browser=browser, preview=preview, actions=bills,
                finance_checks=[row["test"] for row in finance], pwa_files=len(pwa))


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
              "v0.52.1", "0.52.1", BASELINE_COMMIT, API_CONTRACT, MANAGEMENT_VERSION, REVISION),
             "Unexpected 0.52.1 baseline contract")
    old, new = json.loads(git("show", BASELINE_COMMIT + ":package-lock.json")), load(ROOT / "package-lock.json")
    for row in (old, new):
        row.pop("version")
        row["packages"][""].pop("version")
    require(old == new, "Unexpected dependency changes")

    files = history.collect_tree(ROOT / "dist", "pwa/")
    files.pop("pwa/meal-library/README.md", None)  # local authoring note
    require(not any(name.endswith((".map", ".log", ".db", ".pyc")) for name in files), "Unexpected build artifact")
    require(json.loads(files["pwa/version.json"])["version"] == VERSION and "pwa/sw.js" in files,
            "Unexpected PWA build version or worker")
    js = b"\n".join(data for name, data in files.items() if name.endswith(".js"))
    require(b"https://api.khaanehyar.ir" in js and not any(
        marker in js for marker in (b"__COPY_PREVIEW__", b"data-copy-sources", b"localhost:5701", b"127.0.0.1:5800")),
        "Production API or fixture isolation differs")

    for name in HELPERS:
        files[name] = (ROOT / "backend/deploy" / name).read_bytes().replace(b"\r\n", b"\n")
        compile(files[name], name, "exec")
    pwa = {name[4:]: sha(data) for name, data in files.items() if name.startswith("pwa/")}
    verification = evidence(commit, pwa)
    files["verification.json"] = encoded(verification)
    require(b"supp.khaanehyar.ir" in js, "Management host missing")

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
        "database_migration_required": False, "deployment_scope": "pwa-only",
        "api_source_unchanged": True, "dependencies_unchanged": True,
        "gateway_modified": False, "android_modified": False,
        "files_sha256": hashes, "container": previous["container"],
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
        verification["preview"]["buildId"] + ".html": (PREVIEW / "index.html").read_bytes(),
        "install.sh": bootstrap(sha(packed)),
        "validation.json": files["validation.json"],
        "verification.json": files["verification.json"],
        "test-build.json": (PREVIEW / "test-build.json").read_bytes(),
    }
    assets["SHA256SUMS"] = "".join(sha(data) + "  " + name + "\n" for name, data in assets.items()).encode()
    commands = [
        "curl -4fL --proto '=https' --proto-redir '=https' https://github.com/mojtabaaomidvar/FinanicalManagement/releases/download/"
        + TAG + "/install.sh -o /root/ky0522.sh",
        "echo '" + sha(assets["install.sh"]) + "  /root/ky0522.sh' | sha256sum -c - && bash /root/ky0522.sh",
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
