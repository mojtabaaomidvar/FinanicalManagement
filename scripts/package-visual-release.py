"""Package committed PWA assets and the reviewed resumable installer helpers."""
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
OUTPUT = ROOT / ".local-test/visual-release"
TAG, VERSION, ARCHIVE = "v0.19.0", "0.19.0", "visual-0.19.0.tgz"
BASELINE_COMMIT = "2272538dcd296f74a089aa7193b8e966596924cb"
BASELINE_SHA = "bf18218a8a07759ae5cc037991ab4ad603b323063fb414fadf6d92c73882ee5f"
ASSETS = (ARCHIVE, "validation.json", "install.sh", "khaneyar-0.19.0-test.html", "test-build.json", "SHA256SUMS")


def sha(value):
    return hashlib.sha256(value).hexdigest()


def module(name, path):
    spec = importlib.util.spec_from_file_location(name, ROOT / path)
    result = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(result)
    return result


def load(path):
    return json.loads(path.read_bytes())


def bootstrap(checksum):
    helper = module("visual_bootstrap", "scripts/package-wallet-compact-release.py")
    helper.VERSION, helper.TAG, helper.ARCHIVE = VERSION, TAG, ARCHIVE
    helper.INSTALLER = "upgrade-visual.py"
    return helper.bootstrap(checksum).replace(b"wallet-0.19.0", b"visual-0.19.0")


def main():
    git = lambda *args: subprocess.check_output(["git", *args], cwd=ROOT)
    if git("status", "--porcelain").strip():
        raise ValueError("Commit reviewed release source before packaging")
    commit = git("rev-parse", "HEAD").decode().strip()
    subprocess.run(["git", "merge-base", "--is-ancestor", BASELINE_COMMIT, commit], cwd=ROOT, check=True)
    if git("diff", "--name-only", BASELINE_COMMIT, "HEAD", "--", "backend/app", "backend/alembic",
           "backend/pyproject.toml", "backend/Dockerfile", "backend/ai_gateway", "backend/management-worker.py",
           "management-version.json", "src/features/management", "android", "site").strip():
        raise ValueError("PWA-only release changed protected component source")
    old_lock = json.loads(git("show", BASELINE_COMMIT + ":package-lock.json"))
    new_lock = load(ROOT / "package-lock.json")
    if (load(ROOT / "package.json")["version"], new_lock["version"], load(ROOT / "management-version.json")["version"]) != (VERSION, VERSION, "0.4.3"):
        raise ValueError("Source versions differ")
    for lock in (old_lock, new_lock):
        lock.pop("version")
        lock["packages"][""].pop("version")
    if old_lock != new_lock:
        raise ValueError("Dependencies changed")
    baseline_bytes = (OUTPUT / "baseline-validation.json").read_bytes()
    baseline = json.loads(baseline_bytes)
    if sha(baseline_bytes) != BASELINE_SHA or baseline["source_commit"] != BASELINE_COMMIT or not load(OUTPUT / "baseline-check.json")["passed"]:
        raise ValueError("Pinned installed baseline verification incomplete")
    names = ("frontend", "copy", "build", "visual", "quick", "navigation", "finance", "wallet", "wallet-access", "history", "built", "installer", "portable")
    for name in names:
        if load(OUTPUT / (name + "-result.json"))["exit_code"] != 0:
            raise ValueError("Validation failed: " + name)
    frontend = load(OUTPUT / "frontend-tests.json")
    evidence_path = ROOT / "docs/visual-0.19.0-validation.json"
    evidence = load(evidence_path)
    if not frontend["success"] or frontend["numFailedTests"] or frontend["numFailedTestSuites"] or not evidence["passed"]:
        raise ValueError("Release validation incomplete")
    if frontend["numPassedTests"] != evidence["frontend_passed"]:
        raise ValueError("Validation evidence differs")
    for path, minimum in (("visual-experience/result.json", 42), ("wallet-integrity/result.json", 18), ("wallet-access-browser/results.json", 23), ("history-browser/result.json", 7)):
        report = load(ROOT / ".local-test" / path)
        if len(report["checks"]) < minimum or any(report.get(key) for key in ("errors", "externalRequests", "productionWrites", "manualWrites")):
            raise ValueError("Isolated browser verification incomplete: " + path)
    preview = load(OUTPUT / "test-build.json")
    if preview["source_commit"] != commit or preview["version"] != VERSION or sha((OUTPUT / ASSETS[3]).read_bytes()) != preview["sha256"]:
        raise ValueError("Owner preview source or checksum differs")
    helpers = module("visual_tree_helpers", "scripts/package-history-release.py")
    files = helpers.collect_tree(ROOT / "dist", "pwa/")
    if load(ROOT / "dist/version.json")["version"] != VERSION:
        raise ValueError("Production build version differs")
    for name, digest in baseline["pwa_sha256"].items():
        if name.startswith("meal-library/") and sha(files["pwa/" + name]) != digest:
            raise ValueError("Recipe corpus changed")
    javascript = b"\n".join(value for name, value in files.items() if name.endswith(".js"))
    technical = [note["text"] for item in load(ROOT / "release-history.json")["releases"] for note in item["technical_notes"]]
    if b"https://api.khaanehyar.ir" not in javascript or any(marker in javascript for marker in (b"__COPY_PREVIEW__", b"data-copy-sources", b"localhost:5701", b"127.0.0.1:5800")) or any(text and text.encode() in javascript for text in technical):
        raise ValueError("Production build projection differs")
    for name in ("upgrade-visual.py", "upgrade-wallet-compact.py", "upgrade-history.py", "upgrade-home2.py", "home2-container.py",
                 "management/upgrade-analytics.py", "management/analytics-container.py", "management/upgrade-management-web.py"):
        files[name] = (ROOT / "backend/deploy" / name).read_bytes().replace(b"\r\n", b"\n")
    files["verification.json"] = evidence_path.read_bytes()
    private = module("visual_private_scan", "scripts/package-management-analytics.py").secret_values()
    for name, value in (files | {ASSETS[3]: (OUTPUT / ASSETS[3]).read_bytes()}).items():
        if name.endswith(".py"):
            compile(value, name, "exec")
        if any(secret in value for secret in private) or re.search(rb"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{40,}", value):
            raise ValueError("Private runtime value detected")
    hashes = {name: sha(value) for name, value in files.items()}
    manifest = {"tag": TAG, "source_commit": commit, "software_version": VERSION, "management_version": "0.4.3",
                "baseline_tag": "v0.18.1", "baseline_commit": BASELINE_COMMIT, "baseline_manifest_sha256": BASELINE_SHA,
                "deployment_scope": "pwa-only", "database_migration_required": False, "database_revision": "0042_meal_inventory_links",
                "files_sha256": hashes, "pwa_sha256": {name[4:]: digest for name, digest in hashes.items() if name.startswith("pwa/")},
                "baseline_pwa_sha256": baseline["pwa_sha256"], "baseline_web_sha256": baseline["web_sha256"],
                "container": baseline["container"], "management_source_sha256": baseline["management_source_sha256"],
                "dependencies_unchanged": True, "api_source_unchanged": True,
                "contains_credentials": False, "contains_real_data": False, "installed_on_server": False}
    metadata = (json.dumps(manifest, indent=2, sort_keys=True) + "\n").encode()
    files["validation.json"] = metadata
    content = io.BytesIO()
    with gzip.GzipFile(fileobj=content, mode="wb", mtime=0) as compressed, tarfile.open(fileobj=compressed, mode="w") as archive:
        for name, value in sorted(files.items()):
            item = tarfile.TarInfo(name)
            item.size, item.mode, item.mtime = len(value), 0o644, 0
            archive.addfile(item, io.BytesIO(value))
    archive = content.getvalue()
    assets = {ARCHIVE: archive, "validation.json": metadata, "install.sh": bootstrap(sha(archive)),
              ASSETS[3]: (OUTPUT / ASSETS[3]).read_bytes(), "test-build.json": (OUTPUT / "test-build.json").read_bytes()}
    assets["SHA256SUMS"] = "".join(sha(value) + "  " + name + "\n" for name, value in assets.items()).encode()
    if (OUTPUT / "published.json").exists() and any((OUTPUT / name).read_bytes() != value for name, value in assets.items()):
        raise ValueError("Published package bytes cannot be changed")
    for name, value in assets.items():
        (OUTPUT / name).write_bytes(value)
    bash = str(Path(shutil.which("git")).resolve().parent.parent / "bin/bash.exe")
    subprocess.run([bash, "-n", str(OUTPUT / "install.sh")], check=True)
    commands = ["curl -4fL --proto '=https' --proto-redir '=https' https://github.com/mojtabaaomidvar/FinanicalManagement/releases/download/" + TAG + "/install.sh -o /root/ky019.sh",
                "echo '" + sha(assets["install.sh"]) + "  /root/ky019.sh' | sha256sum -c - && bash /root/ky019.sh"]
    if any(len(command) > 400 for command in commands):
        raise ValueError("VNC command exceeds limit")
    (OUTPUT / "install-commands.txt").write_text("\n\n".join(commands) + "\n", encoding="utf-8")
    print(json.dumps({"source_commit": commit, "pwa_files": len(manifest["pwa_sha256"]), "archive_bytes": len(archive),
                      "installer_sha256": sha(assets["install.sh"]), "command_lengths": list(map(len, commands))}, indent=2))


if __name__ == "__main__":
    main()
