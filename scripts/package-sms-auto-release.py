"""Build an immutable, source-bound, PWA-only 0.28.0 release from installed 0.27.0."""
from __future__ import annotations

import gzip
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import re
import subprocess
import sys
import tarfile

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / ".local-test/sms-release"
VERSION, TAG, ARCHIVE = "0.28.0", "v0.28.0", "sms-0.28.0.tgz"
BASE, BASE_SHA = "3c8c9e75d481ccf926e87a1c60b12ef53b94c357", "4bb66eb1357072c9adb3e80ae84dd87b3f67920c5598b01a114cac1a68337572"
TEST_HTML = "khaneyar-0.28.0-test.html"
HELPERS = ("upgrade-sms-auto.py", "upgrade-palette.py", "upgrade-wallet-compact.py", "upgrade-history.py",
    "upgrade-home2.py", "resume-design-0.21.0-r1.py", "notification-container.py", "savings-release-container.py",
    "management/upgrade-analytics.py", "management/upgrade-management-web.py", "management/analytics-container.py")
ASSETS = (ARCHIVE, "validation.json", "install.sh", TEST_HTML, "test-build.json", "verification.json", "SHA256SUMS")


def sha(value): return hashlib.sha256(value).hexdigest()
def load(path): return json.loads(path.read_bytes())
def git(*args): return subprocess.check_output(["git", *args], cwd=ROOT)


def module(name, filename):
    spec = importlib.util.spec_from_file_location(name, ROOT / filename)
    value = importlib.util.module_from_spec(spec); spec.loader.exec_module(value)
    return value


def sources():
    names = git("ls-files", "--cached", "--others", "--exclude-standard", "-z", "--", "src", "public", "backend/deploy", "scripts",
        "package.json", "package-lock.json", "release-history.json", "vite.config.ts", "index.html", "docs/deployment-sms-0.28.0.md").decode().split("\0")
    return {name: sha((ROOT / name).read_bytes().replace(b"\r\n", b"\n")) for name in sorted(set(names) - {""}) if (ROOT / name).is_file()}


def collect_tree(root, prefix):
    result = {}
    for path in root.rglob("*"):
        if path.is_symlink(): raise ValueError("Linked release output")
        if path.is_file(): result[prefix + path.relative_to(root).as_posix()] = path.read_bytes()
    return result


def read_log(path):
    raw = Path(path).read_bytes()
    encoding = "utf-16" if raw.startswith((b"\xff\xfe", b"\xfe\xff")) else "utf-8"
    return raw.decode(encoding)


def bootstrap(checksum):
    helper = module("sms_auto_bootstrap", "scripts/package-history-release.py")
    helper.TAG, helper.ARCHIVE = TAG, ARCHIVE
    result = helper.bootstrap(checksum).replace(b"history-0.15.1", b"sms-0.28.0").replace(b"upgrade-history.py", b"upgrade-sms-auto.py")
    return result


def record_evidence():
    checks = load(OUT / "check-results.json")
    app = load(OUT / "frontend-tests.json")
    automation = load(ROOT / ".local-test/sms-auto-check/browser-auto.json")
    regression = load(ROOT / ".local-test/sms-entry-check/browser.json")
    preview = load(ROOT / ".local-test/instant-release/portable-preview/build.json")
    baseline = load(OUT / "baseline-check.json")
    copy_coverage = read_log(OUT / "copy-coverage.log")
    copy_tests = read_log(OUT / "copy-tests.log")
    if not baseline["passed"] or not app["success"] or app["numFailedTests"] or any(value["exit_code"] for value in checks.values()):
        raise ValueError("Required tests/build/baseline checks did not pass")
    if (not automation["passed"] or len(automation["checks"]) != 21 or automation["errors"] or automation["externalRequests"]
            or automation["productionWrites"] != 0 or automation["buildId"] != preview["buildId"] or automation["sourceHash"] != preview["sourceHash"]):
        raise ValueError("Exact final 21-group auto-processing browser proof required")
    if (not regression["passed"] or len(regression["checks"]) != 27 or regression["errors"] or regression["externalRequests"]
            or regression["productionWrites"] != 0 or regression["buildId"] != preview["buildId"]
            or regression["sourceHash"] != preview["sourceHash"]):
        raise ValueError("Exact final SMS-entry regression browser proof required")
    if not re.search(r"PASS: 6907 editable UI texts; no unregistered display candidates\.", copy_coverage):
        raise ValueError("Copy-editor coverage must match the final release source")
    copy_match = re.search(r"ℹ tests (\d+)\s+ℹ suites (\d+)\s+ℹ pass (\d+)\s+ℹ fail (\d+)", copy_tests)
    if not copy_match or copy_match.groups() != ("153", "0", "153", "0"):
        raise ValueError("Copy-editor tests must pass on the final release source")
    report = {"passed": True, "source_commit": git("rev-parse", "HEAD").decode().strip(), "source_sha256": sources(),
        "pwa_sha256": {name[4:]: sha(data) for name, data in collect_tree(ROOT / "dist", "pwa/").items()},
        "checks": checks, "frontend_passed": app["numPassedTests"], "baseline": baseline,
        "auto_processing_browser": automation, "sms_entry_browser": regression,
        "copy_coverage": "6907 editable texts; no unregistered UI candidates", "copy_tests": {"passed": 153, "failed": 0},
        "limits": ["Real-phone and owner access review must precede installation; automated viewport is not device handoff.",
                   "No backend/schema/dependency change or production financial test write."]}
    (OUT / "verification.json").write_text(json.dumps(report, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    print("Source-bound SMS 0.28.0 evidence recorded")


def main():
    if sys.argv[1:] == ["--record-evidence"]: return record_evidence()
    if sys.argv[1:] or git("status", "--porcelain").strip(): raise ValueError("Clean committed release source required")
    commit = git("rev-parse", "HEAD").decode().strip()
    subprocess.run(["git", "merge-base", "--is-ancestor", BASE, commit], cwd=ROOT, check=True)
    protected = git("diff", "--name-only", BASE, "HEAD", "--", "backend/app", "backend/alembic", "backend/pyproject.toml",
        "backend/ai_gateway", "src/features/management", "management-version.json", "android", "site").strip()
    if protected: raise ValueError("Protected API/schema/management/platform source changed")
    old, new = json.loads(git("show", BASE + ":package-lock.json")), load(ROOT / "package-lock.json")
    for row in (old, new): row.pop("version"); row["packages"][""].pop("version")
    if old != new: raise ValueError("Dependency contract changed")
    baseline_raw = (OUT / "baseline-validation.json").read_bytes()
    if sha(baseline_raw) != BASE_SHA: raise ValueError("Pinned 0.27 baseline manifest differs")
    previous = json.loads(baseline_raw)
    if (previous.get("tag"), previous.get("software_version"), previous.get("source_commit"), previous.get("api_source_contract"), previous.get("database_revision")) != (
            "v0.27.0", "0.27.0", BASE, "0.18.0", "0045_family_savings"):
        raise ValueError("Unexpected previous release contract")
    evidence = load(OUT / "verification.json")
    if not evidence["passed"] or evidence["source_commit"] != commit or evidence["source_sha256"] != sources():
        raise ValueError("Verified evidence source differs")
    files = collect_tree(ROOT / "dist", "pwa/")
    if {name[4:]: sha(data) for name, data in files.items()} != evidence["pwa_sha256"] or json.loads(files["pwa/version.json"])["version"] != VERSION:
        raise ValueError("Verified production build differs")
    js = b"\n".join(data for name, data in files.items() if name.endswith(".js"))
    if b"https://api.khaanehyar.ir" not in js or any(marker in js for marker in (b"__COPY_PREVIEW__", b"data-copy-sources", b"localhost:5701")):
        raise ValueError("Production API/fixture isolation differs")
    for name in HELPERS: files[name] = (ROOT / "backend/deploy" / name).read_bytes().replace(b"\r\n", b"\n")
    files["verification.json"] = (OUT / "verification.json").read_bytes()
    files["release-notes.md"] = (ROOT / "docs/deployment-sms-0.28.0.md").read_bytes()
    manifest = {"tag": TAG, "source_commit": commit, "software_version": VERSION, "management_version": "0.4.4",
        "baseline_tag": "v0.27.0", "baseline_commit": BASE, "baseline_manifest_sha256": BASE_SHA,
        "api_source_contract": "0.18.0", "database_revision": "0045_family_savings", "database_migration_required": False,
        "deployment_scope": "pwa-only", "dependencies_unchanged": True, "api_source_unchanged": True,
        "files_sha256": {name: sha(data) for name, data in files.items()}, "pwa_sha256": evidence["pwa_sha256"],
        "baseline_pwa_sha256": previous["pwa_sha256"], "baseline_web_sha256": previous["baseline_web_sha256"],
        "management_source_sha256": previous["management_source_sha256"], "container": previous["container"],
        "contains_credentials": False, "contains_real_data": False, "installed_on_server": False}
    metadata = (json.dumps(manifest, indent=2, sort_keys=True) + "\n").encode(); files["validation.json"] = metadata
    preview = load(ROOT / ".local-test/instant-release/portable-preview/build.json"); html = Path(preview["path"]).read_bytes()
    if sha(html) != preview["sha256"] or preview["baseline"] != commit: raise ValueError("Exact committed 0.28 preview required")
    private = module("sms_auto_private_scan", "scripts/package-management-analytics.py").secret_values()
    for name, data in (files | {TEST_HTML: html}).items():
        if name.endswith(".py"): compile(data, name, "exec")
        if any(secret in data for secret in private) or re.search(rb"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{40,}", data):
            raise ValueError("Private release material found")
    stream = io.BytesIO()
    with gzip.GzipFile(fileobj=stream, mode="wb", mtime=0) as compressed, tarfile.open(fileobj=compressed, mode="w") as archive:
        for name, data in sorted(files.items()):
            item = tarfile.TarInfo(name); item.size, item.mode, item.mtime = len(data), 0o644, 0
            archive.addfile(item, io.BytesIO(data))
    packed = stream.getvalue()
    test_build = {key: preview[key] for key in ("buildId", "sourceHash", "baseline", "createdAt", "bytes", "sha256", "fixture", "network", "productionInstallation")}
    test_build.update({"source_commit": commit, "version": VERSION})
    assets = {ARCHIVE: packed, "validation.json": metadata, "install.sh": bootstrap(sha(packed)), TEST_HTML: html,
        "test-build.json": (json.dumps(test_build, indent=2) + "\n").encode(),
        "verification.json": files["verification.json"]}
    assets["SHA256SUMS"] = "".join(sha(data) + "  " + name + "\n" for name, data in assets.items()).encode()
    if (OUT / "published.json").exists(): raise ValueError("Published 0.28 release output is immutable")
    OUT.mkdir(parents=True, exist_ok=True)
    for name, data in assets.items(): (OUT / name).write_bytes(data)
    commands = ["curl -4fL --proto '=https' --proto-redir '=https' https://github.com/mojtabaaomidvar/FinanicalManagement/releases/download/" + TAG + "/install.sh -o /root/ky028.sh",
        "echo '" + sha(assets["install.sh"]) + "  /root/ky028.sh' | sha256sum -c - && bash /root/ky028.sh"]
    if any(len(command) > 400 for command in commands): raise ValueError("VNC command exceeds 400 characters")
    (OUT / "install-commands.txt").write_text("\n\n".join(commands) + "\n", encoding="utf-8")
    print(json.dumps({"tag": TAG, "source_commit": commit, "archive_sha256": sha(packed), "installer_sha256": sha(assets["install.sh"]),
        "asset_sha256": {name: sha(data) for name, data in assets.items()}, "command_lengths": [len(command) for command in commands]}, indent=2))


if __name__ == "__main__": main()
