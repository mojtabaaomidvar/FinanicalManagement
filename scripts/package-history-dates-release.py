"""Package the dated shared history as a PWA and management web-only patch."""
from __future__ import annotations

import gzip
import hashlib
import importlib.util
import io
import json
import re
import shutil
import subprocess
import tarfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / ".local-test/history-dates-release"
TAG = "v0.18.1"
ARCHIVE = "history-dates-0.18.1.tgz"
BASELINE_COMMIT = "dfa2aed398d53a8664703699aaf19879081fce7d"
BASELINE_MANIFEST_SHA = "35ba14e1c42df0986acd72fa438d96eb132618a0c4d1233ec0dafed00b18181a"
EVIDENCE = ROOT / "docs/history-dates-release-validation.json"


def module(name, path):
    spec = importlib.util.spec_from_file_location(name, ROOT / path)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


def sha(value):
    return hashlib.sha256(value).hexdigest()


def load(path):
    return json.loads(path.read_bytes())


def bootstrap(checksum):
    previous = module("history_dates_packaging_helpers", "scripts/package-history-compact-release.py")
    previous.TAG, previous.ARCHIVE = TAG, ARCHIVE
    value = previous.bootstrap(checksum).decode()
    return value.replace("history-0.16.1", "history-dates-0.18.1").replace(
        "upgrade-history-compact.py", "upgrade-history-dates.py").encode()


def main():
    git = lambda *args: subprocess.check_output(["git", *args], cwd=ROOT)
    if git("status", "--porcelain").strip():
        raise ValueError("Commit reviewed release source before packaging")
    commit = git("rev-parse", "HEAD").decode().strip()
    subprocess.run(["git", "merge-base", "--is-ancestor", BASELINE_COMMIT, commit], cwd=ROOT, check=True)
    if git("diff", "--name-only", BASELINE_COMMIT, "HEAD", "--", "backend/app", "backend/alembic",
           "backend/pyproject.toml", "backend/Dockerfile", "backend/management-worker.py",
           "backend/ai_gateway", "src/features/accounts", "src/features/management", "android", "site").strip():
        raise ValueError("History patch cannot change API, schema, wallet, management operations or Android")
    old_lock, new_lock = json.loads(git("show", BASELINE_COMMIT + ":package-lock.json")), load(ROOT / "package-lock.json")
    if (load(ROOT / "package.json")["version"], new_lock["version"], load(ROOT / "management-version.json")["version"]) != ("0.18.1", "0.18.1", "0.4.3"):
        raise ValueError("Source versions differ")
    for lock in (old_lock, new_lock):
        lock.pop("version")
        lock["packages"][""].pop("version")
    if old_lock != new_lock:
        raise ValueError("Frontend dependencies changed")
    baseline_bytes = (OUTPUT / "baseline-validation.json").read_bytes()
    if sha(baseline_bytes) != BASELINE_MANIFEST_SHA:
        raise ValueError("Pinned published baseline manifest differs")
    old = json.loads(baseline_bytes)
    if old["source_commit"] != BASELINE_COMMIT or not load(OUTPUT / "baseline-check.json")["passed"]:
        raise ValueError("Installed baseline verification incomplete")
    for name in ("frontend", "copy", "build", "management-build", "wallet", "history", "installer"):
        if load(OUTPUT / (name + "-result.json"))["exit_code"] != 0:
            raise ValueError("Validation failed: " + name)
    frontend, evidence = load(OUTPUT / "frontend-tests.json"), load(EVIDENCE)
    if not frontend["success"] or frontend["numFailedTests"] or frontend["numFailedTestSuites"]:
        raise ValueError("Frontend regressions incomplete")
    if not evidence["passed"] or frontend["numPassedTests"] != evidence["frontend_passed"]:
        raise ValueError("Validation evidence differs")
    for path, minimum in (("history-browser/result.json", 7), ("wallet-access-browser/results.json", 21)):
        report = load(ROOT / ".local-test" / path)
        if len(report["checks"]) < minimum or report["errors"] or report["externalRequests"] or report["productionWrites"] or report["manualWrites"]:
            raise ValueError("Isolated browser verification incomplete")
    helpers = module("history_dates_tree_helpers", "scripts/package-history-compact-release.py")
    files = helpers.collect_tree(ROOT / "dist", "pwa/") | helpers.collect_tree(ROOT / ".local-test/management-web", "web/")
    if (json.loads(files["pwa/version.json"])["version"], json.loads(files["web/version.json"])["version"]) != ("0.18.1", "0.4.3"):
        raise ValueError("Build versions differ")
    for name, digest in old["pwa_sha256"].items():
        if name.startswith("meal-library/") and sha(files["pwa/" + name]) != digest:
            raise ValueError("Unrelated recipe corpus changed")
    public = b"\n".join(value for name, value in files.items() if name.startswith("pwa/") and name.endswith(".js"))
    technical = [note["text"] for release in load(ROOT / "release-history.json")["releases"] for note in release["technical_notes"]]
    if (b"https://api.khaanehyar.ir" not in public
            or any(marker in public for marker in (b"data-copy-sources", b"__COPY_PREVIEW__", b"localhost:5701", b"127.0.0.1:5800"))
            or any(text and text.encode() in public for text in technical)):
        raise ValueError("Production public history projection differs")
    for name in ("upgrade-history-dates.py", "upgrade-history-compact.py", "upgrade-home2.py", "home2-container.py",
                 "management/upgrade-analytics.py", "management/analytics-container.py", "management/upgrade-management-web.py"):
        files[name] = (ROOT / "backend/deploy" / name).read_bytes().replace(b"\r\n", b"\n")
    files["verification.json"] = EVIDENCE.read_bytes()
    private = module("history_dates_secret_scan", "scripts/package-management-analytics.py").secret_values()
    for name, value in files.items():
        if name.endswith(".py"):
            compile(value, name, "exec")
        if any(secret in value for secret in private) or re.search(rb"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{40,}", value):
            raise ValueError("Private runtime value detected")
    hashes = {name: sha(value) for name, value in files.items()}
    manifest = {"tag": TAG, "source_commit": commit, "software_version": "0.18.1", "management_version": "0.4.3",
        "baseline_tag": "v0.18.0", "baseline_commit": BASELINE_COMMIT, "baseline_manifest_sha256": BASELINE_MANIFEST_SHA,
        "deployment_scope": "pwa-and-management-web-only", "database_migration_required": False,
        "database_revision": "0042_meal_inventory_links", "files_sha256": hashes,
        "pwa_sha256": {name[4:]: value for name, value in hashes.items() if name.startswith("pwa/")},
        "web_sha256": {name[4:]: value for name, value in hashes.items() if name.startswith("web/")},
        "baseline_pwa_sha256": old["pwa_sha256"], "baseline_web_sha256": old["baseline_web_sha256"],
        "container": old["container"], "management_source_sha256": old["management_source_sha256"],
        "dependencies_unchanged": True, "api_source_unchanged": True,
        "installed_on_server": False, "contains_credentials": False, "contains_real_data": False}
    metadata = (json.dumps(manifest, indent=2, sort_keys=True) + "\n").encode()
    files["validation.json"] = metadata
    content = io.BytesIO()
    with gzip.GzipFile(fileobj=content, mode="wb", mtime=0) as compressed, tarfile.open(fileobj=compressed, mode="w") as archive:
        for name, value in sorted(files.items()):
            item = tarfile.TarInfo(name)
            item.size, item.mode, item.mtime = len(value), 0o644, 0
            archive.addfile(item, io.BytesIO(value))
    archive = content.getvalue()
    assets = {ARCHIVE: archive, "validation.json": metadata, "install.sh": bootstrap(sha(archive))}
    assets["SHA256SUMS"] = "".join(sha(value) + "  " + name + "\n" for name, value in assets.items()).encode()
    if (OUTPUT / "published.json").exists() and any((OUTPUT / name).read_bytes() != value for name, value in assets.items()):
        raise ValueError("Published package bytes cannot be changed")
    for name, value in assets.items():
        (OUTPUT / name).write_bytes(value)
    bash = str(Path(shutil.which("git")).resolve().parent.parent / "bin/bash.exe")
    subprocess.run([bash, "-n", str(OUTPUT / "install.sh")], check=True)
    installer = sha(assets["install.sh"])
    commands = ["curl -4fL --proto '=https' --proto-redir '=https' https://github.com/mojtabaaomidvar/FinanicalManagement/releases/download/" + TAG + "/install.sh -o /root/history0181.sh",
                "echo '" + installer + "  /root/history0181.sh' | sha256sum -c - && bash /root/history0181.sh"]
    if any(len(command) > 300 for command in commands):
        raise ValueError("VNC command exceeds limit")
    (OUTPUT / "install-commands.txt").write_text("\n\n".join(commands) + "\n", encoding="utf-8")
    print(json.dumps({"source_commit": commit, "files": len(files), "archive_bytes": len(archive),
        "archive_sha256": sha(archive), "installer_sha256": installer, "command_lengths": list(map(len, commands))}, indent=2))


if __name__ == "__main__":
    main()
