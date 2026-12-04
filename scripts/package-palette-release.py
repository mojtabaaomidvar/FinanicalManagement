"""Package the exact checked PWA-only palette candidate using existing release helpers."""
from __future__ import annotations

import gzip
import hashlib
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
OUTPUT = ROOT / ".local-test/palette-release"
VERSION, TAG, ARCHIVE = "0.21.1", "v0.21.1", "palette-0.21.1.tgz"
BASE = "4e2e4a2d84d27740268d88472633cfc7d87e826d"
BASE_SHA = "1f52a4dc33af290fd94854f804d06028972acd9090798410b666d751932538c4"
EVIDENCE = ROOT / "docs/palette-0.21.1-validation.json"
ASSETS = (ARCHIVE, "validation.json", "install.sh", "khaneyar-0.21.1-test.html", "test-build.json", "verification.json", "SHA256SUMS")
HELPERS = ("upgrade-palette.py", "upgrade-wallet-compact.py", "upgrade-history.py", "upgrade-home2.py",
           "management/upgrade-analytics.py", "management/analytics-container.py", "management/upgrade-management-web.py",
           "resume-design-0.21.0-r1.py", "notification-container.py", "design-schema-compatibility-r2.py")


def sha(value):
    return hashlib.sha256(value).hexdigest()


def load(path):
    return json.loads(path.read_bytes())


def module(name, filename):
    spec = importlib.util.spec_from_file_location(name, ROOT / filename)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


def sources():
    names = subprocess.check_output(["git", "ls-files", "--cached", "--others", "--exclude-standard", "-z", "--",
        "src", "index.html", "vite.config.ts", "package.json", "package-lock.json", "release-history.json",
        "backend/deploy", "scripts/package-palette-release.py", "scripts/test-palette-release.py",
        "scripts/build-design-preview.mjs", "scripts/check-palette-preview.mjs", "scripts/check-quick-add-built.mjs", "scripts/publish-palette-release.py"], cwd=ROOT).decode().split("\0")
    return {name: sha((ROOT / name).read_bytes().replace(b"\r\n", b"\n")) for name in sorted(set(names) - {""})}


def bootstrap(checksum):
    helper = module("palette_bootstrap", "scripts/package-history-release.py")
    helper.TAG, helper.ARCHIVE = TAG, ARCHIVE
    return helper.bootstrap(checksum).decode().replace("history-0.15.1", "palette-0.21.1").replace(
        '"$release/upgrade-history.py"', '"$release/upgrade-palette.py"').encode()


def record_evidence():
    checks = {name: load(OUTPUT / (name + "-result.json")) for name in ("frontend", "copy", "build", "installer", "built", "palette")}
    if any(row.get("exit_code") != 0 for row in checks.values()):
        raise ValueError("Required checks incomplete")
    app = load(OUTPUT / "frontend-tests.json")
    if not app.get("success") or app.get("numFailedTests") or app.get("numFailedTestSuites"):
        raise ValueError("Frontend assertions incomplete")
    result = load(OUTPUT / "palette-matrix.json")
    if len(result["checks"]) != 10 or any(result[key] for key in ("errors", "consoleErrors", "externalRequests")):
        raise ValueError("Palette matrix incomplete")
    if result["buildId"] != load(ROOT / ".local-test/design-system/preview/build.json")["buildId"]:
        raise ValueError("Palette matrix belongs to another application source")
    built = load(ROOT / ".local-test/quick-add-built/result.json")
    if len(built["checks"]) != 4 or built["errors"] or built["externalRequests"]:
        raise ValueError("Production/PWA checks incomplete")
    if built.get("expectedApiOrigin") != "https://api.khaanehyar.ir" or built.get("apiOrigins") != ["https://api.khaanehyar.ir"]:
        raise ValueError("Production browser API origin was not verified")
    data = {"passed": True, "source_sha256": sources(), "frontend_passed": app["numPassedTests"],
        "checks": checks, "browser_groups": len(result["checks"]), "production_groups": len(built["checks"]),
        "production_api_origin": built["expectedApiOrigin"],
        "limits": ["Physical phone and human screen reader not observed; desktop/mobile test delivery recorded separately.",
                   "Installer tests use real temporary files/journals, Docker/systemd/HTTPS doubles; no production mutation."],
        "artifacts_sha256": {name: sha(value) for name, value in module("palette_collect", "scripts/package-history-release.py").collect_tree(ROOT / "dist", "pwa/").items()}}
    EVIDENCE.write_text(json.dumps(data, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    print("Source-bound release evidence recorded")


def main():
    if sys.argv[1:] == ["--record-evidence"]:
        return record_evidence()
    if sys.argv[1:]:
        raise ValueError("Unsupported arguments")
    git = lambda *args: subprocess.check_output(["git", *args], cwd=ROOT)
    if git("status", "--porcelain").strip():
        raise ValueError("Commit checked release source before packaging")
    commit = git("rev-parse", "HEAD").decode().strip()
    subprocess.run(["git", "merge-base", "--is-ancestor", BASE, commit], cwd=ROOT, check=True)
    if git("diff", "--name-only", BASE, "HEAD", "--", "backend/app", "backend/alembic", "backend/pyproject.toml",
        "src/domain", "src/application", "src/infrastructure", "src/app", "src/sw.ts", "src/features/management",
        "management-version.json", "android", "site").strip():
        raise ValueError("Protected application or unrelated product changed")
    original = json.loads(git("show", BASE + ":package-lock.json"))
    current = load(ROOT / "package-lock.json")
    for value in (original, current):
        value.pop("version"); value["packages"][""].pop("version")
    if original != current:
        raise ValueError("Dependencies changed")
    baseline_bytes = (OUTPUT / "baseline-validation.json").read_bytes()
    if sha(baseline_bytes) != BASE_SHA:
        raise ValueError("Baseline manifest bytes differ")
    baseline, evidence = json.loads(baseline_bytes), load(EVIDENCE)
    if not evidence["passed"] or evidence["source_sha256"] != sources():
        raise ValueError("Source changed since validation")
    helper = module("palette_collect_final", "scripts/package-history-release.py")
    files = helper.collect_tree(ROOT / "dist", "pwa/")
    if {name: sha(value) for name, value in files.items()} != evidence["artifacts_sha256"]:
        raise ValueError("Build changed since validation")
    if (load(ROOT / "package.json")["version"], json.loads(files["pwa/version.json"])["version"]) != (VERSION, VERSION):
        raise ValueError("Release version differs")
    for name, checksum in baseline["pwa_sha256"].items():
        if name.startswith("meal-library/") and sha(files["pwa/" + name]) != checksum:
            raise ValueError("Unrelated recipe corpus changed")
    javascript = b"\n".join(value for name, value in files.items() if name.endswith(".js"))
    if b"https://api.khaanehyar.ir" not in javascript:
        raise ValueError("Production API origin missing; build with the pinned VITE_API_URL")
    if any(value in javascript for value in (b"__COPY_PREVIEW__", b"data-copy-sources", b"127.0.0.1:5800", b"localhost:5701")):
        raise ValueError("Fixture or local sandbox code in production build")
    for name in HELPERS:
        files[name] = (ROOT / "backend/deploy" / name).read_bytes().replace(b"\r\n", b"\n")
    files["verification.json"], files["release-notes.md"] = EVIDENCE.read_bytes(), (ROOT / "docs/deployment-palette-0.21.1.md").read_bytes()
    manifest = {"tag": TAG, "source_commit": commit, "software_version": VERSION, "management_version": "0.4.4",
        "baseline_tag": "v0.21.0", "baseline_commit": BASE, "baseline_manifest_sha256": BASE_SHA,
        "api_source_contract": "0.15.0", "database_revision": "0043_notification_openings", "database_migration_required": False,
        "deployment_scope": "pwa-only", "files_sha256": {name: sha(value) for name, value in files.items()},
        "pwa_sha256": {name[4:]: sha(value) for name, value in files.items() if name.startswith("pwa/")},
        "baseline_pwa_sha256": baseline["pwa_sha256"], "baseline_web_sha256": baseline["web_sha256"],
        "management_source_sha256": baseline["management_source_sha256"], "container": baseline["container"],
        "dependencies_unchanged": True, "api_source_unchanged": True, "contains_credentials": False,
        "contains_real_data": False, "installed_on_server": False}
    metadata = (json.dumps(manifest, indent=2, sort_keys=True) + "\n").encode()
    files["validation.json"] = metadata
    preview = load(ROOT / ".local-test/design-system/preview/build.json")
    preview_bytes = Path(preview["path"]).read_bytes()
    browser = load(ROOT / ".local-test/design-system/preview/palette-result.json")
    if preview["baseline"] != commit or sha(preview_bytes) != preview["sha256"] or browser["buildId"] != preview["buildId"] or any(
            browser[key] for key in ("errors", "consoleErrors", "externalRequests")):
        raise ValueError("Exact candidate preview verification differs")
    private = module("palette_private_scan", "scripts/package-management-analytics.py").secret_values()
    for name, value in (files | {ASSETS[3]: preview_bytes}).items():
        if name.endswith(".py"):
            compile(value, name, "exec")
        if any(secret in value for secret in private) or re.search(rb"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{40,}", value):
            raise ValueError("Private material in release")
    content = io.BytesIO()
    with gzip.GzipFile(fileobj=content, mode="wb", mtime=0) as compressed, tarfile.open(fileobj=compressed, mode="w") as archive:
        for name, value in sorted(files.items()):
            item = tarfile.TarInfo(name); item.size, item.mode, item.mtime = len(value), 0o644, 0
            archive.addfile(item, io.BytesIO(value))
    packed = content.getvalue()
    assets = {ARCHIVE: packed, "validation.json": metadata, "install.sh": bootstrap(sha(packed)), ASSETS[3]: preview_bytes,
        "test-build.json": (json.dumps(preview | {"source_commit": commit, "version": VERSION}, indent=2) + "\n").encode(),
        "verification.json": EVIDENCE.read_bytes()}
    assets["SHA256SUMS"] = "".join(sha(value) + "  " + name + "\n" for name, value in assets.items()).encode()
    if (OUTPUT / "published.json").exists() and any((OUTPUT / name).read_bytes() != value for name, value in assets.items()):
        raise ValueError("Published assets are immutable")
    for name, value in assets.items():
        (OUTPUT / name).write_bytes(value)
    bash = str(Path(shutil.which("git")).resolve().parent.parent / "bin/bash.exe")
    subprocess.run([bash, "-n", str(OUTPUT / "install.sh")], check=True)
    commands = ["curl -4fL --proto '=https' --proto-redir '=https' https://github.com/mojtabaaomidvar/FinanicalManagement/releases/download/" + TAG + "/install.sh -o /root/ky0211.sh",
        "echo '" + sha(assets["install.sh"]) + "  /root/ky0211.sh' | sha256sum -c - && bash /root/ky0211.sh"]
    if any(len(value) > 400 for value in commands):
        raise ValueError("VNC command too long")
    (OUTPUT / "install-commands.txt").write_text("\n\n".join(commands) + "\n", encoding="utf-8")
    print(json.dumps({"tag": TAG, "source_commit": commit, "pwa_files": len(manifest["pwa_sha256"]), "archive_sha256": sha(packed),
        "installer_sha256": sha(assets["install.sh"]), "command_lengths": list(map(len, commands)), "private_scan": "passed"}, indent=2))


if __name__ == "__main__":
    main()
