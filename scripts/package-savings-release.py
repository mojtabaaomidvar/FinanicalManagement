"""Package a clean0.25.1 source with exact baseline/evidence and no private state."""
from __future__ import annotations
import gzip
import importlib.util
import io
import json
from pathlib import Path
import re
import subprocess
import sys
import tarfile

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / ".local-test/savings-release-r1"
BASE, BASE_SHA = "6e268df32a8708ed70a6eb28abf59ab61f83d01e", "5a59c898c5d41364ec62c17d4355ce9c5a32fc0ed4f48e9a5862af546e274bd3"
spec = importlib.util.spec_from_file_location("savings_package_base", ROOT / "scripts/package-notification-release.py")
base = importlib.util.module_from_spec(spec); spec.loader.exec_module(base)
sha, load, add_tree, normalized_tree = base.sha, base.load, base.add_tree, base.normalized_tree
HELPERS = ("upgrade-family-savings.py", "savings-release-container.py", "upgrade-assistant-evolution.py", "assistant-release-container.py",
           "upgrade-notification.py", "notification-container.py", "upgrade-home2.py", "management/analytics-container.py",
           "management/upgrade-analytics.py", "management/upgrade-management-web.py")


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT)


def source_hashes():
    result = {}
    for folder in ("backend/app", "backend/alembic", "backend/deploy", "src", "scripts", "tools/copy-workbench", "public"):
        for path in (ROOT / folder).rglob("*"):
            if path.is_file() and "__pycache__" not in path.parts and path.suffix != ".pyc" and not path.name.startswith(".env"):
                if path.is_symlink(): raise ValueError("Linked source")
                result[path.relative_to(ROOT).as_posix()] = sha(path.read_bytes().replace(b"\r\n", b"\n"))
    for name in ("package.json", "package-lock.json", "release-history.json", "index.html", "vite.config.ts", "backend/pyproject.toml"):
        result[name] = sha((ROOT / name).read_bytes().replace(b"\r\n", b"\n"))
    return result


def baseline():
    common = Path(git("rev-parse", "--path-format=absolute", "--git-common-dir").decode().strip()).parent
    directory = common / ".local-test/release-assistant-v0.24.0/source/.local-test/assistant-release"
    value = (directory / "validation.json").read_bytes()
    if sha(value) != BASE_SHA: raise ValueError("Pinned installed baseline manifest changed")
    installed = load(directory / "server-installed-verification.json")
    if not installed["passed"] or installed["source_commit"] != BASE or installed["database_revision"] != "0044_assistant_preferences":
        raise ValueError("Installed baseline evidence missing")
    return json.loads(value)


def record_evidence():
    app = load(OUT / "frontend-tests-final.json")
    if not app.get("success") or app.get("numFailedTests") or app.get("numFailedTestSuites"):
        raise ValueError("Frontend suite incomplete")
    checks = {name: load(OUT / (name + "-result.json")) for name in ("frontend", "copy", "build", "api", "installer")}
    if any(row["exit_code"] != 0 for row in checks.values()): raise ValueError("Required checks incomplete")
    migration, browser = load(OUT / "migration-test.json"), load(OUT / "candidate-browser.json")
    if not migration["passed"] or not migration["temporary_cluster_stopped"] or not browser["passed"]: raise ValueError("Migration/browser incomplete")
    evidence = {"passed": True, "source_commit": git("rev-parse", "HEAD").decode().strip(), "source_sha256": source_hashes(),
        "pwa_sha256": normalized_tree(ROOT / "dist"), "checks": checks, "migration": migration,
        "frontend_tests": app["numPassedTests"], "candidate_browser": browser,
        "limits": ["Physical phone observation is separate from browser emulation.", "Docker/systemd are explicit local installer doubles.", "No production data or billed inference used."]}
    (OUT / "verification.json").write_text(json.dumps(evidence, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    print("Source-bound release verification recorded")


def main():
    if sys.argv[1:] == ["--record-evidence"]: return record_evidence()
    if sys.argv[1:] or git("status", "--porcelain").strip(): raise ValueError("Clean committed release source required")
    commit = git("rev-parse", "HEAD").decode().strip()
    subprocess.run(["git", "merge-base", "--is-ancestor", BASE, commit], cwd=ROOT, check=True)
    if git("diff", "--name-only", BASE, "HEAD", "--", "android", "site", "backend/ai_gateway", "backend/app/management", "src/features/management", "backend/pyproject.toml", "management-version.json").strip():
        raise ValueError("Unrelated protected component changed")
    old, new = json.loads(git("show", BASE + ":package-lock.json")), load(ROOT / "package-lock.json")
    for row in (old, new): row.pop("version"); row["packages"][""].pop("version")
    if old != new: raise ValueError("Dependency tree changed")
    prior, evidence = baseline(), load(OUT / "verification.json")
    if not evidence["passed"] or evidence["source_commit"] != commit or evidence["source_sha256"] != source_hashes(): raise ValueError("Evidence source changed")
    if evidence["pwa_sha256"] != normalized_tree(ROOT / "dist") or load(ROOT / "dist/version.json")["version"] != "0.25.1": raise ValueError("Verified build changed")
    files = {}
    add_tree(files, ROOT / "backend/app", "api/app/", {".py", ".json"})
    files["api/app/data/iranian-banks/LICENSE"] = (ROOT / "backend/app/data/iranian-banks/LICENSE").read_bytes()
    add_tree(files, ROOT / "backend/alembic", "api/alembic/", {".py", ".mako"})
    for name in ("alembic.ini", "pyproject.toml"): files["api/" + name] = (ROOT / "backend" / name).read_bytes()
    files["api/Dockerfile"] = b"ARG KHANEYAR_BASE\nFROM ${KHANEYAR_BASE}\nUSER root\nCOPY --chown=10001:10001 app /app/app\nCOPY --chown=10001:10001 alembic /app/alembic\nCOPY --chown=10001:10001 alembic.ini /app/alembic.ini\nUSER appuser\n"
    for name in HELPERS: files[name] = (ROOT / "backend/deploy" / name).read_bytes().replace(b"\r\n", b"\n")
    add_tree(files, ROOT / "dist", "pwa/")
    js = b"\n".join(value for name, value in files.items() if name.startswith("pwa/") and name.endswith(".js"))
    if b"https://api.khaanehyar.ir" not in js or any(marker in js for marker in (b"__COPY_PREVIEW__", b"localhost:5701", b"data-copy-sources")): raise ValueError("Invalid production API origin")
    files["verification.json"] = (OUT / "verification.json").read_bytes()
    files["release-notes.md"] = (ROOT / "docs/deployment-savings-0.25.1.md").read_bytes()
    container = {"app_sha256": normalized_tree(ROOT / "backend/app", {".py", ".json"}), "alembic_sha256": normalized_tree(ROOT / "backend/alembic", {".py", ".mako"}),
        "baseline_app_variants": [prior["container"]["app_sha256"]], "baseline_alembic_sha256": prior["container"]["alembic_sha256"],
        "pyproject_sha256": prior["container"]["pyproject_sha256"], "baseline_schema_sha256": evidence["migration"]["baseline_schema_sha256"],
        "target_schema_sha256": evidence["migration"]["target_schema_sha256"]}
    container["app_sha256"]["data/iranian-banks/LICENSE"] = sha(files["api/app/data/iranian-banks/LICENSE"].replace(b"\r\n", b"\n"))
    manifest = {"tag": "v0.25.1", "software_version": "0.25.1", "source_commit": commit, "api_source_contract": "0.17.0", "management_version": "0.4.4",
        "baseline_tag": "v0.24.0", "baseline_commit": BASE, "baseline_pwa_version": "0.24.0", "baseline_manifest_sha256": BASE_SHA,
        "database_baseline_revision": "0044_assistant_preferences", "database_revision": "0045_family_savings", "database_migration_required": True,
        "gateway_catalog_version": 1, "container": container, "baseline_pwa_sha256": prior["pwa_sha256"], "baseline_web_sha256": prior["baseline_web_sha256"],
        "management_source_sha256": prior["management_source_sha256"], "pwa_sha256": {n[4:]: sha(v) for n, v in files.items() if n.startswith("pwa/")},
        "files_sha256": {n: sha(v) for n, v in files.items()}, "contains_credentials": False, "contains_real_data": False, "installed_on_server": False}
    private = base.module("savings_private_scan", "scripts/package-management-analytics.py").secret_values()
    for name, value in files.items():
        if any(part.startswith(".env") for part in Path(name).parts) or name.endswith((".map", ".sqlite", ".sqlite3", ".key", ".pem")): raise ValueError("Private/debug file in release")
        if any(secret in value for secret in private) or re.search(rb"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{40,}", value): raise ValueError("Private material in release")
        if name.endswith(".py"): compile(value, name, "exec")
    metadata = (json.dumps(manifest, indent=2, sort_keys=True) + "\n").encode(); files["validation.json"] = metadata
    content = io.BytesIO()
    with gzip.GzipFile(fileobj=content, mode="wb", mtime=0) as compressed, tarfile.open(fileobj=compressed, mode="w") as bundle:
        for name, value in sorted(files.items()):
            item = tarfile.TarInfo(name); item.size = len(value); item.mode = 0o644; item.mtime = 0
            bundle.addfile(item, io.BytesIO(value))
    packed = content.getvalue()
    base.TAG, base.ARCHIVE, base.VERSION = "v0.25.1", "savings-0.25.1.tgz", "0.25.1"
    installer = base.bootstrap(sha(packed)).replace(b"upgrade-notification.py", b"upgrade-family-savings.py").replace(b"notification-0.25.1", b"savings-0.25.1")
    assets = {"savings-0.25.1.tgz": packed, "validation.json": metadata, "install.sh": installer, "verification.json": files["verification.json"]}
    assets["SHA256SUMS"] = "".join(sha(value) + "  " + name + "\n" for name, value in assets.items()).encode()
    if (OUT / "published.json").exists(): raise ValueError("Published output immutable")
    for name, value in assets.items(): (OUT / name).write_bytes(value)
    print(json.dumps({"tag": "v0.25.1", "source_commit": commit, "installer_sha256": sha(installer), "archive_sha256": sha(packed)}))


if __name__ == "__main__": main()
