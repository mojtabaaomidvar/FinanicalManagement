"""Package the exact approved docked-navigation PWA using existing release helpers."""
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
OUTPUT = ROOT / ".local-test/docked-nav-release"
VERSION, TAG, ARCHIVE = "0.21.3", "v0.21.3", "docked-nav-0.21.3.tgz"
BASE = "b619f45646b0223faff058141f3680d297c17db5"
BASE_SHA = "93958d84aba85c214fd5720e4762a5f98a2c49e2ae6753b088b30c8f0c9962ae"
EVIDENCE = OUTPUT / "verification.json"
NOTES = ROOT / "docs/deployment-docked-nav-0.21.3.md"
ASSETS = (ARCHIVE, "validation.json", "install.sh", "khaneyar-0.21.3-test.html", "test-build.json", "verification.json", "SHA256SUMS")
BROWSERS = {"navigation-result.json": 23, "docked-feature-access-result.json": 11, "save-and-insets.json": 4, "states-result.json": 5}


def sha(value):
    return hashlib.sha256(value).hexdigest()


def load(path):
    return json.loads(path.read_bytes())


def module(name, path):
    spec = importlib.util.spec_from_file_location(name, ROOT / path)
    value = importlib.util.module_from_spec(spec); spec.loader.exec_module(value)
    return value


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT)


def sources():
    names = git("ls-files", "--cached", "--others", "--exclude-standard", "-z", "--", "src", "index.html", "vite.config.ts",
        "package.json", "package-lock.json", "release-history.json", "backend/deploy", "scripts/package-docked-nav-release.py",
        "scripts/publish-docked-nav-release.py", "scripts/test-docked-nav-release.py", "scripts/check-docked-nav-feature-access.mjs",
        "scripts/check-postinstall-navigation.mjs", "scripts/check-postinstall-save-insets.mjs", "scripts/check-postinstall-states.mjs",
        "scripts/check-quick-add-built.mjs", "scripts/build-design-preview.mjs", "docs/deployment-docked-nav-0.21.3.md").decode().split("\0")
    return {n: sha((ROOT / n).read_bytes().replace(b"\r\n", b"\n")) for n in sorted(set(names) - {""}) if (ROOT / n).is_file()}


def bootstrap(checksum):
    helper = module("docked_bootstrap", "scripts/package-history-release.py")
    helper.TAG, helper.ARCHIVE = TAG, ARCHIVE
    return helper.bootstrap(checksum).decode().replace("history-0.15.1", "docked-nav-0.21.3").replace(
        '"$release/upgrade-history.py"', '"$release/upgrade-docked-nav.py"').encode()


def record_evidence():
    app = load(OUTPUT / "frontend-tests.json")
    if not app.get("success") or app.get("numFailedTests") or app.get("numFailedTestSuites"):
        raise ValueError("Frontend tests incomplete")
    checks = load(OUTPUT / "check-results.json")
    if set(checks) != {"build", "copy-tests", "installer-windows", "installer-linux"} or any(v["exit_code"] != 0 for v in checks.values()):
        raise ValueError("Required release checks incomplete")
    preview = load(ROOT / ".local-test/postinstall/spotlight/build.json")
    browsers = {}
    for name, count in BROWSERS.items():
        path = ROOT / ".local-test/postinstall/spotlight" / name
        r = load(path)
        if r.get("passed") is not True or r.get("buildId") != preview["buildId"] or len(r["checks"]) != count:
            raise ValueError("Incomplete exact-preview browser checks: " + name)
        if any(r.get(k) for k in ("errors", "consoleErrors", "externalRequests", "failure")):
            raise ValueError("Browser errors: " + name)
        browsers[name] = {"groups": count, "sha256": sha(path.read_bytes())}
    built = load(ROOT / ".local-test/quick-add-built/result.json")
    if len(built["checks"]) != 4 or any(built.get(k) for k in ("errors", "externalRequests", "failure")):
        raise ValueError("Production/offline bundle check incomplete")
    collect = module("docked_collect_evidence", "scripts/package-history-release.py").collect_tree
    data = {"passed": True, "source_commit": git("rev-parse", "HEAD").decode().strip(), "source_sha256": sources(),
        "frontend_passed": app["numPassedTests"], "checks": checks, "browser_reports": browsers, "production_browser_groups": 4,
        "production_browser_sha256": sha((ROOT / ".local-test/quick-add-built/result.json").read_bytes()),
        "artifacts_sha256": {n: sha(v) for n, v in collect(ROOT / "dist", "pwa/").items()},
        "limits": ["Physical-phone/human acceptance is separate from automated tests.",
            "Authenticated production failure not traced; exact existing disabled/read-only contract tested with isolated fixtures.",
            "Installer uses real temporary files/journals/locks with Docker/systemd/HTTPS doubles; no production test writes."],
        "prior_corrected_checks": ["Development test's temporary dark attribute was overwritten by settings; final tests use the real appearance radio and assert theme."]}
    EVIDENCE.write_text(json.dumps(data, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    print("Source-bound docked-navigation evidence recorded")


def main():
    if sys.argv[1:] == ["--record-evidence"]:
        return record_evidence()
    if sys.argv[1:]:
        raise ValueError("Unsupported arguments")
    if git("status", "--porcelain").strip():
        raise ValueError("Commit checked release source before packaging")
    commit = git("rev-parse", "HEAD").decode().strip()
    subprocess.run(["git", "merge-base", "--is-ancestor", BASE, commit], cwd=ROOT, check=True)
    approved = load(ROOT / "docs/docked-nav-feature-access-validation.json")["source_files_sha256"]
    approved.update(load(ROOT / "docs/docked-nav-depth-validation.json")["changed_files_sha256"])
    changed = git("diff", "--name-only", BASE, "HEAD", "--", "src").decode().splitlines()
    if any(n not in approved or sha((ROOT / n).read_bytes().replace(b"\r\n", b"\n")) != approved[n] for n in changed):
        raise ValueError("Application differs from the approved source")
    if git("diff", "--name-only", BASE, "HEAD", "--", "backend/app", "backend/alembic", "backend/pyproject.toml", "backend/ai_gateway",
        "src/domain", "src/application", "src/sw.ts", "src/features/management", "management-version.json", "android", "site").strip():
        raise ValueError("Protected contracts changed")
    deploy = git("diff", "--name-only", BASE, "HEAD", "--", "backend/deploy").decode().splitlines()
    if deploy != ["backend/deploy/upgrade-docked-nav.py"]:
        raise ValueError("Existing installer helpers changed")
    old, new = json.loads(git("show", BASE + ":package-lock.json")), load(ROOT / "package-lock.json")
    for value in (old, new): value.pop("version"); value["packages"][""].pop("version")
    if old != new: raise ValueError("Dependencies changed")
    evidence = load(EVIDENCE)
    if not evidence["passed"] or evidence["source_commit"] != commit or evidence["source_sha256"] != sources():
        raise ValueError("Source changed since checks")
    baseline_bytes = (OUTPUT / "baseline-validation.json").read_bytes()
    if sha(baseline_bytes) != BASE_SHA: raise ValueError("Pinned 0.21.2 manifest differs")
    baseline = json.loads(baseline_bytes)
    if (baseline["tag"], baseline["source_commit"]) != ("v0.21.2", BASE): raise ValueError("Baseline source differs")
    collect = module("docked_collect_final", "scripts/package-history-release.py").collect_tree
    files = collect(ROOT / "dist", "pwa/")
    if {n: sha(v) for n, v in files.items()} != evidence["artifacts_sha256"]: raise ValueError("Build changed since checks")
    if (load(ROOT / "package.json")["version"], json.loads(files["pwa/version.json"])["version"]) != (VERSION, VERSION):
        raise ValueError("Version differs")
    for n, h in baseline["pwa_sha256"].items():
        if n.startswith("meal-library/") and sha(files["pwa/" + n]) != h: raise ValueError("Recipe corpus changed")
    javascript = b"\n".join(v for n, v in files.items() if n.endswith(".js"))
    if b"https://api.khaanehyar.ir" not in javascript or any(v in javascript for v in (b"__COPY_PREVIEW__", b"data-copy-sources", b"localhost:5701")):
        raise ValueError("Production/fixture separation differs")
    helpers = module("docked_palette_helpers", "scripts/package-palette-release.py").HELPERS + ("upgrade-docked-nav.py",)
    for n in helpers: files[n] = (ROOT / "backend/deploy" / n).read_bytes().replace(b"\r\n", b"\n")
    files["verification.json"], files["release-notes.md"] = EVIDENCE.read_bytes(), NOTES.read_bytes()
    manifest = {"tag": TAG, "source_commit": commit, "software_version": VERSION, "management_version": "0.4.4",
        "baseline_tag": "v0.21.2", "baseline_commit": BASE, "baseline_manifest_sha256": BASE_SHA,
        "api_source_contract": "0.15.0", "database_revision": "0043_notification_openings", "database_migration_required": False,
        "deployment_scope": "pwa-only", "files_sha256": {n: sha(v) for n, v in files.items()},
        "pwa_sha256": {n[4:]: sha(v) for n, v in files.items() if n.startswith("pwa/")},
        "baseline_pwa_sha256": baseline["pwa_sha256"], "baseline_web_sha256": baseline["baseline_web_sha256"],
        "management_source_sha256": baseline["management_source_sha256"], "container": baseline["container"],
        "dependencies_unchanged": True, "api_source_unchanged": True, "contains_credentials": False, "contains_real_data": False, "installed_on_server": False}
    metadata = (json.dumps(manifest, indent=2, sort_keys=True) + "\n").encode(); files["validation.json"] = metadata
    preview = load(ROOT / ".local-test/postinstall/spotlight/build.json"); preview_bytes = Path(preview["path"]).read_bytes()
    if preview["baseline"] != commit or sha(preview_bytes) != preview["sha256"]: raise ValueError("Exact committed preview required")
    private = module("docked_private_scan", "scripts/package-management-analytics.py").secret_values()
    for n, v in (files | {ASSETS[3]: preview_bytes}).items():
        if n.endswith(".py"): compile(v, n, "exec")
        if any(secret in v for secret in private) or re.search(rb"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{40,}", v):
            raise ValueError("Private material in release")
    content = io.BytesIO()
    with gzip.GzipFile(fileobj=content, mode="wb", mtime=0) as compressed, tarfile.open(fileobj=compressed, mode="w") as archive:
        for n, v in sorted(files.items()):
            item = tarfile.TarInfo(n); item.size, item.mode, item.mtime = len(v), 0o644, 0; archive.addfile(item, io.BytesIO(v))
    packed = content.getvalue()
    test_build = {k: preview[k] for k in ("buildId", "sourceHash", "createdAt", "bytes", "sha256", "fixture", "network")}
    test_build.update(source_commit=commit, version=VERSION, asset=ASSETS[3], productionInstallation=False)
    assets = {ARCHIVE: packed, "validation.json": metadata, "install.sh": bootstrap(sha(packed)), ASSETS[3]: preview_bytes,
        "test-build.json": (json.dumps(test_build, indent=2) + "\n").encode(), "verification.json": EVIDENCE.read_bytes()}
    assets["SHA256SUMS"] = "".join(sha(v) + "  " + n + "\n" for n, v in assets.items()).encode()
    if (OUTPUT / "published.json").exists() and any((OUTPUT / n).read_bytes() != v for n, v in assets.items()):
        raise ValueError("Published assets immutable")
    for n, v in assets.items(): (OUTPUT / n).write_bytes(v)
    bash = str(Path(shutil.which("git")).resolve().parent.parent / "bin/bash.exe")
    subprocess.run([bash, "-n", str(OUTPUT / "install.sh")], check=True)
    commands = ["curl -4fL --proto '=https' --proto-redir '=https' https://github.com/mojtabaaomidvar/FinanicalManagement/releases/download/" + TAG + "/install.sh -o /root/ky0213.sh",
        "echo '" + sha(assets["install.sh"]) + "  /root/ky0213.sh' | sha256sum -c - && bash /root/ky0213.sh"]
    if any(len(v) > 400 for v in commands): raise ValueError("VNC command too long")
    (OUTPUT / "install-commands.txt").write_text("\n\n".join(commands) + "\n", encoding="utf-8")
    print(json.dumps({"tag": TAG, "source_commit": commit, "pwa_files": len(manifest["pwa_sha256"]), "archive_sha256": sha(packed),
        "installer_sha256": sha(assets["install.sh"]), "command_lengths": list(map(len, commands)), "private_scan": "passed"}, indent=2))


if __name__ == "__main__": main()
