"""Source-bound PWA-only SMS release; reuse immutable existing packaging helpers."""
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
VERSION, TAG, ARCHIVE = "0.27.0", "v0.27.0", "sms-0.27.0.tgz"
BASE = "7619adadd8f5eb8cf97b1e2ade1d58802158d29f"
BASE_SHA = "f695466e5d114ec6a2162415778f038b7e0602f2033d9270dda167a0a3755933"
HELPERS = ("upgrade-sms-entry.py", "upgrade-palette.py", "upgrade-wallet-compact.py", "upgrade-history.py",
    "upgrade-home2.py", "resume-design-0.21.0-r1.py", "notification-container.py", "savings-release-container.py",
    "management/upgrade-analytics.py", "management/upgrade-management-web.py", "management/analytics-container.py")
ASSETS = (ARCHIVE, "validation.json", "install.sh", "khaneyar-0.27.0-test.html", "test-build.json", "verification.json", "SHA256SUMS")


def sha(value): return hashlib.sha256(value).hexdigest()
def load(path): return json.loads(path.read_bytes())
def module(name, filename):
    spec = importlib.util.spec_from_file_location(name, ROOT / filename)
    value = importlib.util.module_from_spec(spec); spec.loader.exec_module(value)
    return value
def git(*args): return subprocess.check_output(["git", *args], cwd=ROOT)


def sources():
    names = git("ls-files", "--cached", "--others", "--exclude-standard", "-z", "--", "src", "public", "backend/deploy", "scripts",
        "package.json", "package-lock.json", "release-history.json", "vite.config.ts", "index.html", "docs/deployment-sms-0.27.0.md").decode().split("\0")
    return {name: sha((ROOT / name).read_bytes().replace(b"\r\n", b"\n")) for name in sorted(set(names) - {""}) if (ROOT / name).is_file()}


def bootstrap(checksum):
    helper = module("sms_bootstrap", "scripts/package-history-release.py")
    helper.TAG, helper.ARCHIVE = TAG, ARCHIVE
    return helper.bootstrap(checksum).replace(b"history-0.15.1", b"sms-0.27.0").replace(b"upgrade-history.py", b"upgrade-sms-entry.py")


def collect_tree(root, prefix):
    result = {}
    for path in root.rglob("*"):
        if path.is_symlink(): raise ValueError("Linked build output")
        if path.is_file(): result[prefix + path.relative_to(root).as_posix()] = path.read_bytes()
    return result


def record_evidence():
    tests = load(OUT / "frontend-tests.json")
    checks = load(OUT / "check-results.json")
    browser = load(ROOT / ".local-test/sms-entry-check/browser.json")
    preview = load(ROOT / ".local-test/instant-release/portable-preview/build.json")
    if not tests["success"] or tests["numFailedTests"] or any(v["exit_code"] != 0 for v in checks.values()):
        raise ValueError("Required tests/checks failed")
    if not browser["passed"] or browser["buildId"] != preview["buildId"] or len(browser["checks"]) != 27 or browser["errors"] or browser["externalRequests"]:
        raise ValueError("Exact final SMS browser checks required")
    evidence = {"passed": True, "source_commit": git("rev-parse", "HEAD").decode().strip(), "source_sha256": sources(),
        "pwa_sha256": {n[4:]: sha(v) for n, v in collect_tree(ROOT / "dist", "pwa/").items()},
        "checks": checks, "frontend_passed": tests["numPassedTests"], "browser": browser,
        "limits": ["Physical phone observation and human acceptance are separate from owner test delivery.",
                   "Installer Docker/systemd/HTTPS and identity are explicit doubles; files,backups,journal,locks are real.",
                   "No backend/schema/dependency change or production financial test write."]}
    (OUT / "verification.json").write_text(json.dumps(evidence, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    print("Exact SMS source/build verification recorded")


def main():
    if sys.argv[1:] == ["--record-evidence"]: return record_evidence()
    if sys.argv[1:] or git("status", "--porcelain").strip(): raise ValueError("Clean committed release source required")
    commit = git("rev-parse", "HEAD").decode().strip()
    subprocess.run(["git", "merge-base", "--is-ancestor", BASE, commit], cwd=ROOT, check=True)
    if git("diff", "--name-only", BASE, "HEAD", "--", "backend/app", "backend/alembic", "backend/pyproject.toml", "backend/ai_gateway", "src/features/management", "management-version.json", "android", "site").strip():
        raise ValueError("Protected component changed")
    old, new = json.loads(git("show", BASE + ":package-lock.json")), load(ROOT / "package-lock.json")
    for row in (old, new): row.pop("version"); row["packages"][""].pop("version")
    if old != new: raise ValueError("Dependency contract changed")
    evidence = load(OUT / "verification.json")
    if not evidence["passed"] or evidence["source_commit"] != commit or evidence["source_sha256"] != sources(): raise ValueError("Evidence source differs")
    baseline_raw = (OUT / "baseline-validation.json").read_bytes()
    if sha(baseline_raw) != BASE_SHA: raise ValueError("Pinned baseline manifest differs")
    prior = json.loads(baseline_raw)
    if (prior["tag"], prior["source_commit"]) != ("v0.26.0", BASE): raise ValueError("Baseline lineage differs")
    files = collect_tree(ROOT / "dist", "pwa/")
    if {n[4:]: sha(v) for n, v in files.items()} != evidence["pwa_sha256"] or json.loads(files["pwa/version.json"])["version"] != VERSION: raise ValueError("Verified build differs")
    js = b"\n".join(value for name, value in files.items() if name.endswith(".js"))
    if b"https://api.khaanehyar.ir" not in js or any(v in js for v in (b"__COPY_PREVIEW__", b"data-copy-sources", b"localhost:5701")): raise ValueError("Production API/fixture isolation differs")
    for name in HELPERS: files[name] = (ROOT / "backend/deploy" / name).read_bytes().replace(b"\r\n", b"\n")
    files["verification.json"] = (OUT / "verification.json").read_bytes()
    files["release-notes.md"] = (ROOT / "docs/deployment-sms-0.27.0.md").read_bytes()
    manifest = {"tag": TAG, "source_commit": commit, "software_version": VERSION, "management_version": "0.4.4",
        "baseline_tag": "v0.26.0", "baseline_commit": BASE, "baseline_manifest_sha256": BASE_SHA,
        "api_source_contract": "0.18.0", "database_revision": "0045_family_savings", "database_migration_required": False,
        "deployment_scope": "pwa-only", "dependencies_unchanged": True, "api_source_unchanged": True,
        "files_sha256": {n: sha(v) for n, v in files.items()}, "pwa_sha256": evidence["pwa_sha256"],
        "baseline_pwa_sha256": prior["pwa_sha256"], "baseline_web_sha256": prior["baseline_web_sha256"],
        "management_source_sha256": prior["management_source_sha256"], "container": prior["container"],
        "contains_credentials": False, "contains_real_data": False, "installed_on_server": False}
    metadata = (json.dumps(manifest, indent=2, sort_keys=True) + "\n").encode(); files["validation.json"] = metadata
    preview = load(ROOT / ".local-test/instant-release/portable-preview/build.json"); html = Path(preview["path"]).read_bytes()
    if sha(html) != preview["sha256"] or preview["baseline"] != commit: raise ValueError("Exact committed preview required")
    private = module("sms_private_scan", "scripts/package-management-analytics.py").secret_values()
    for name, value in (files | {ASSETS[3]: html}).items():
        if name.endswith(".py"): compile(value, name, "exec")
        if any(secret in value for secret in private) or re.search(rb"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{40,}", value): raise ValueError("Private material found")
    stream = io.BytesIO()
    with gzip.GzipFile(fileobj=stream, mode="wb", mtime=0) as compressed, tarfile.open(fileobj=compressed, mode="w") as archive:
        for name, value in sorted(files.items()):
            item = tarfile.TarInfo(name); item.size, item.mode, item.mtime = len(value), 0o644, 0
            archive.addfile(item, io.BytesIO(value))
    packed = stream.getvalue()
    assets = {ARCHIVE: packed, "validation.json": metadata, "install.sh": bootstrap(sha(packed)), ASSETS[3]: html,
        "test-build.json": (json.dumps(preview | {"source_commit": commit, "version": VERSION}, indent=2) + "\n").encode(), "verification.json": files["verification.json"]}
    assets["SHA256SUMS"] = "".join(sha(v) + "  " + n + "\n" for n, v in assets.items()).encode()
    if (OUT / "published.json").exists(): raise ValueError("Published release output is immutable")
    for name, value in assets.items(): (OUT / name).write_bytes(value)
    commands = ["curl -4fL --proto '=https' --proto-redir '=https' https://github.com/mojtabaaomidvar/FinanicalManagement/releases/download/" + TAG + "/install.sh -o /root/ky027.sh",
                "echo '" + sha(assets["install.sh"]) + "  /root/ky027.sh' | sha256sum -c - && bash /root/ky027.sh"]
    if any(len(value) > 400 for value in commands): raise ValueError("VNC command exceeds limit")
    (OUT / "install-commands.txt").write_text("\n\n".join(commands) + "\n", encoding="utf-8")
    print(json.dumps({"tag": TAG, "source_commit": commit, "archive_sha256": sha(packed), "installer_sha256": sha(assets["install.sh"]), "command_lengths": list(map(len, commands))}))


if __name__ == "__main__": main()
