"""Package the checked visual-only step and the exact public prerequisite installer."""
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
OUTPUT = ROOT / ".local-test/design-release"
BASELINE = ROOT.parents[2] / ".local-test/ky-032-install-readiness"
VERSION = "0.21.0"
MANAGEMENT_VERSION = "0.4.4"
TAG = "v" + VERSION
ARCHIVE = "design-" + VERSION + ".tgz"
BASELINE_COMMIT = "da6b8b6d2b12294992a7b5182182484dc9f4b0db"
BASELINE_MANIFEST = "c1805c61415e0e77e548cda0119ddbd1f5ee77e5e09e8359f891abeb24f7f7bc"
PREREQUISITE_SHA = "47e7112f5bdab61472ea1f6ccea48b664894f3ddd9f0a1fdc324c9084fa3538d"
SCOPE = ("src", "index.html", "vite.config.ts", "vite.management.config.ts", "management-version.json",
         "package.json", "package-lock.json", "release-history.json", "backend/deploy/upgrade-design.py",
         "scripts/build-design-release-test.mjs", "scripts/check-design-release-test.mjs",
         "scripts/package-design-release.py", "scripts/test-design-release.py", "scripts/finalize-design-evidence.py")


def sha(value):
    return hashlib.sha256(value).hexdigest()


def load(path):
    return json.loads(path.read_bytes())


def module(name, path):
    spec = importlib.util.spec_from_file_location(name, ROOT / path)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


def source_hashes():
    paths = subprocess.check_output(["git", "ls-files", "--cached", "--others", "--exclude-standard", "-z", "--", *SCOPE], cwd=ROOT).decode().split("\0")
    return {name: sha((ROOT / name).read_bytes().replace(b"\r\n", b"\n")) for name in sorted(set(paths) - {""})}


def bootstrap(checksum):
    helper = module("design_atomic_package", "scripts/package-history-compact-release.py")
    helper.TAG, helper.ARCHIVE = TAG, ARCHIVE
    value = helper.bootstrap(checksum).decode()
    return value.replace("history-0.16.1", "design-" + VERSION).replace(
        "upgrade-history-compact.py", "upgrade-design.py").encode()


def main():
    git = lambda *args: subprocess.check_output(["git", *args], cwd=ROOT)
    if git("status", "--porcelain").strip():
        raise ValueError("Commit the reviewed source before packaging")
    commit = git("rev-parse", "HEAD").decode().strip()
    subprocess.run(["git", "merge-base", "--is-ancestor", BASELINE_COMMIT, commit], cwd=ROOT, check=True)
    if git("diff", "--name-only", BASELINE_COMMIT, "HEAD", "--", "backend/app", "backend/alembic",
           "backend/pyproject.toml", "backend/Dockerfile", "backend/management-worker.py", "backend/ai_gateway", "android", "site").strip():
        raise ValueError("Visual release cannot change protected runtime, database or unrelated products")
    management_changes = git("diff", "--name-only", BASELINE_COMMIT, "HEAD", "--", "src/features/management").decode().splitlines()
    if management_changes != ["src/features/management/management.css"]:
        raise ValueError("Only the approved management CSS may change")
    subprocess.run(["node", "scripts/check-design-protection.mjs"], cwd=ROOT, check=True)
    baseline_bytes = (BASELINE / "baseline-0.20.0-validation.json").read_bytes()
    prerequisite = (BASELINE / "baseline-0.20.0-install.sh").read_bytes()
    if sha(baseline_bytes) != BASELINE_MANIFEST or sha(prerequisite) != PREREQUISITE_SHA:
        raise ValueError("Public pinned prerequisite bytes differ")
    old = json.loads(baseline_bytes)
    if (old["tag"], old["source_commit"], old["software_version"], old["api_source_contract"], old["management_version"]) != (
            "v0.20.0", BASELINE_COMMIT, "0.20.0", "0.15.0", "0.4.3"):
        raise ValueError("Unexpected published prerequisite")
    if (load(ROOT / "package.json")["version"], load(ROOT / "management-version.json")["version"]) != (VERSION, MANAGEMENT_VERSION):
        raise ValueError("Source release versions differ")
    verify = load(ROOT / "docs/design-0.21.0-validation.json")
    if not verify.get("passed") or verify.get("source_sha256") != source_hashes():
        raise ValueError("Release evidence is incomplete or source changed after checks")
    for key in ("build", "management_build", "installer", "design_browser", "management_browser", "production_bundle", "copy_coverage", "release_history"):
        if verify["checks"].get(key, {}).get("passed") is not True:
            raise ValueError("Required validation incomplete: " + key)
    preview = load(OUTPUT / "test-build.json")
    browser = load(OUTPUT / "test-browser-result.json")
    if (preview.get("source_commit") != commit or browser.get("build_id") != preview["build_id"]
            or browser.get("passed") is not True or len(browser.get("checks", [])) != 4
            or browser.get("errors") or browser.get("external_requests")):
        raise ValueError("Exact candidate owner previews did not pass")
    preview_files = {}
    for name, meta in preview["files"].items():
        data = (OUTPUT / name).read_bytes()
        if sha(data) != meta["sha256"] or len(data) != meta["bytes"]:
            raise ValueError("Owner preview bytes differ")
        preview_files[name] = data
    helper = module("design_web_tree", "scripts/package-history-compact-release.py")
    files = helper.collect_tree(ROOT / "dist", "pwa/") | helper.collect_tree(ROOT / ".local-test/management-web", "web/")
    if {name: sha(data) for name, data in files.items()} != verify.get("production_artifacts_sha256"):
        raise ValueError("Production artifacts changed after verification")
    if (json.loads(files["pwa/version.json"])["version"], json.loads(files["web/version.json"])["version"]) != (VERSION, MANAGEMENT_VERSION):
        raise ValueError("Production build versions differ")
    for name, expected in old["pwa_sha256"].items():
        if name.startswith("meal-library/") and sha(files["pwa/" + name]) != expected:
            raise ValueError("Unrelated recipe corpus changed")
    public_js = b"\n".join(data for name, data in files.items() if name.startswith("pwa/") and name.endswith(".js"))
    if b"https://api.khaanehyar.ir" not in public_js or any(marker in public_js for marker in (
            b"__COPY_PREVIEW__", b"data-copy-sources", b"localhost:5701", b"127.0.0.1:5800")):
        raise ValueError("Production API origin or preview separation differs")
    for name in ("upgrade-design.py", "upgrade-history.py", "upgrade-home2.py", "notification-container.py",
                 "management/upgrade-analytics.py", "management/analytics-container.py", "management/upgrade-management-web.py"):
        files[name] = (ROOT / "backend/deploy" / name).read_bytes().replace(b"\r\n", b"\n")
    files["prerequisite/install-notification.sh"] = prerequisite
    files["verification.json"] = (ROOT / "docs/design-0.21.0-validation.json").read_bytes()
    files["release-notes.md"] = (ROOT / "docs/deployment-design-0.21.0.md").read_bytes()
    hashes = {name: sha(data) for name, data in files.items()}
    subtree = lambda prefix: {name[len(prefix):]: value for name, value in hashes.items() if name.startswith(prefix)}
    manifest = {"tag": TAG, "source_commit": commit, "software_version": VERSION, "management_version": MANAGEMENT_VERSION,
        "api_source_contract": "0.15.0", "baseline_tag": "v0.20.0", "baseline_commit": BASELINE_COMMIT,
        "baseline_manifest_sha256": BASELINE_MANIFEST, "database_revision": "0043_notification_openings",
        "database_migration_required": False, "deployment_scope": "pwa-and-management-web-only",
        "prerequisite": {"tag": "v0.20.0", "from_pwa": "0.19.0", "migration": "0042 to 0043 only through the immutable official installer",
                         "installer_sha256": PREREQUISITE_SHA, "required_if_uninstalled": True},
        "files_sha256": hashes, "pwa_sha256": subtree("pwa/"), "web_sha256": subtree("web/"),
        "baseline_pwa_sha256": old["pwa_sha256"], "baseline_web_sha256": old["baseline_web_sha256"],
        "container": old["container"], "management_source_sha256": old["management_source_sha256"],
        "api_source_unchanged_from_0_20_0": True, "dependencies_unchanged": True,
        "contains_credentials": False, "contains_real_data": False, "installed_on_server": False}
    manifest_bytes = (json.dumps(manifest, indent=2, sort_keys=True) + "\n").encode()
    files["validation.json"] = manifest_bytes
    secrets = module("design_release_private_scan", "scripts/package-management-analytics.py").secret_values()
    for name, data in (files | preview_files).items():
        if name.endswith(".py"):
            compile(data, name, "exec")
        if (any(value in data for value in secrets)
                or re.search(rb"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{40,}", data)
                or Path(name).suffix.lower() in {".db", ".sqlite", ".sqlite3", ".map", ".key", ".pem", ".apk"}):
            raise ValueError("Private, runtime or debug material detected")
    content = io.BytesIO()
    with gzip.GzipFile(fileobj=content, mode="wb", mtime=0) as compressed, tarfile.open(fileobj=compressed, mode="w") as archive:
        for name, data in sorted(files.items()):
            item = tarfile.TarInfo(name)
            item.size, item.mode, item.mtime = len(data), 0o644, 0
            archive.addfile(item, io.BytesIO(data))
    archive_bytes = content.getvalue()
    assets = {ARCHIVE: archive_bytes, "validation.json": manifest_bytes, "install.sh": bootstrap(sha(archive_bytes)),
              **preview_files, "test-build.json": (OUTPUT / "test-build.json").read_bytes(), "verification.json": files["verification.json"]}
    assets["SHA256SUMS"] = "".join(sha(data) + "  " + name + "\n" for name, data in assets.items()).encode()
    if (OUTPUT / "published.json").exists() and any((OUTPUT / name).read_bytes() != data for name, data in assets.items()):
        raise ValueError("Published assets are immutable")
    for name, data in assets.items():
        (OUTPUT / name).write_bytes(data)
    bash = str(Path(shutil.which("git")).resolve().parent.parent / "bin/bash.exe")
    subprocess.run([bash, "-n", str(OUTPUT / "install.sh")], check=True)
    commands = ["curl -4fL --proto '=https' --proto-redir '=https' https://github.com/mojtabaaomidvar/FinanicalManagement/releases/download/" + TAG + "/install.sh -o /root/ky021.sh",
                "echo '" + sha(assets["install.sh"]) + "  /root/ky021.sh' | sha256sum -c - && bash /root/ky021.sh"]
    if any(len(command) > 400 for command in commands):
        raise ValueError("VNC command too long")
    (OUTPUT / "install-commands.txt").write_text("\n\n".join(commands) + "\n", encoding="utf-8")
    print(json.dumps({"source_commit": commit, "files": len(files), "pwa_files": len(manifest["pwa_sha256"]),
        "management_files": len(manifest["web_sha256"]), "archive_bytes": len(archive_bytes), "archive_sha256": sha(archive_bytes),
        "installer_sha256": sha(assets["install.sh"]), "command_lengths": list(map(len, commands)), "private_scan": "passed"}, indent=2))


if __name__ == "__main__":
    main()
