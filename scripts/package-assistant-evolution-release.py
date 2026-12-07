"""Package source-bound PWA/API/gateway changes with the current immutable baseline."""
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

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / ".local-test/assistant-release"
VERSION, TAG, ARCHIVE = "0.24.0", "v0.24.0", "assistant-0.24.0.tgz"
BASE = "bd584d1b58190c87f4e0bf942dac6441b0bd2b62"
BASE_SHA = "6044fc6ecb91c25a3ae406ee75c6f55ed95914bf63953cfee3085194bab2e9d9"
spec = importlib.util.spec_from_file_location("assistant_package_base", ROOT / "scripts/package-notification-release.py")
base = importlib.util.module_from_spec(spec)
spec.loader.exec_module(base)
sha, load, add_tree, normalized_tree = base.sha, base.load, base.add_tree, base.normalized_tree
HELPERS = ("upgrade-assistant-evolution.py", "assistant-release-container.py", "upgrade-notification.py",
           "upgrade-home2.py", "notification-container.py", "management/analytics-container.py",
           "management/upgrade-analytics.py", "management/upgrade-management-web.py")


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT)


def source_hashes():
    result = {}
    for folder in ("backend/app", "backend/alembic", "backend/ai_gateway", "backend/deploy", "src", "scripts", "tools/copy-workbench", "public"):
        for path in (ROOT / folder).rglob("*"):
            if path.is_file() and "__pycache__" not in path.parts and path.suffix != ".pyc" and not path.name.startswith(".env"):
                if path.is_symlink():
                    raise ValueError("Linked source")
                result[path.relative_to(ROOT).as_posix()] = sha(path.read_bytes().replace(b"\r\n", b"\n"))
    for name in ("package.json", "package-lock.json", "release-history.json", "index.html", "vite.config.ts", "backend/pyproject.toml"):
        result[name] = sha((ROOT / name).read_bytes().replace(b"\r\n", b"\n"))
    return result


def baseline():
    common = Path(git("rev-parse", "--path-format=absolute", "--git-common-dir").decode().strip()).parent
    path = common / ".local-test/release-robot-v0.23.0/source/.local-test/robot-release/validation.json"
    value = path.read_bytes()
    if sha(value) != BASE_SHA:
        raise ValueError("Pinned installed baseline manifest changed")
    return json.loads(value)


def record_evidence():
    app = load(OUT / "frontend-tests-final.json")
    if not app.get("success") or app.get("numFailedTests") or app.get("numFailedTestSuites"):
        raise ValueError("Frontend suite incomplete")
    checks = {name: load(OUT / (name + "-result.json")) for name in ("frontend-final", "copy-tests", "build", "api", "installer")}
    if any(value.get("exit_code") != 0 for value in checks.values()):
        raise ValueError("Required release checks incomplete")
    migration, gateway = load(OUT / "migration-test.json"), load(OUT / "gateway-smoke-latest.json")
    if not migration["passed"] or not migration["temporary_cluster_stopped"] or not gateway["passed"] or not gateway["production_gateway_unchanged"]:
        raise ValueError("Migration or isolated model smoke incomplete")
    value = {"passed": True, "source_commit": git("rev-parse", "HEAD").decode().strip(),
             "source_sha256": source_hashes(), "checks": checks, "migration": migration,
             "gateway_smoke": gateway, "frontend_tests": app["numPassedTests"],
             "pwa_sha256": normalized_tree(ROOT / "dist"),
             "limits": ["Small synthetic model smoke only; no population accuracy claim.",
                        "Physical device and Persian human quality review remain separate.",
                        "No real user transcripts or financial assistant writes."]}
    (OUT / "verification.json").write_text(json.dumps(value, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    print("Recorded source-bound checks for", value["source_commit"])


def main():
    if sys.argv[1:] == ["--record-evidence"]:
        return record_evidence()
    if sys.argv[1:] or git("status", "--porcelain").strip():
        raise ValueError("A clean committed release worktree is required")
    commit = git("rev-parse", "HEAD").decode().strip()
    subprocess.run(["git", "merge-base", "--is-ancestor", BASE, commit], cwd=ROOT, check=True)
    if git("diff", "--name-only", BASE, "HEAD", "--", "android", "site", "backend/app/management", "management-version.json", "src/features/management", "backend/pyproject.toml").strip():
        raise ValueError("Unrelated protected contracts changed")
    old, new = json.loads(git("show", BASE + ":package-lock.json")), load(ROOT / "package-lock.json")
    for value in (old, new):
        value.pop("version"); value["packages"][""].pop("version")
    if old != new:
        raise ValueError("Frontend dependencies changed")
    prior, evidence = baseline(), load(OUT / "verification.json")
    if not evidence["passed"] or evidence["source_commit"] != commit or evidence["source_sha256"] != source_hashes():
        raise ValueError("Evidence source changed")
    if evidence["pwa_sha256"] != normalized_tree(ROOT / "dist"):
        raise ValueError("Build changed since verification")
    if load(ROOT / "dist/version.json")["version"] != VERSION:
        raise ValueError("Build version changed")
    files = {}
    add_tree(files, ROOT / "backend/app", "api/app/", {".py", ".json"})
    files["api/app/data/iranian-banks/LICENSE"] = (ROOT / "backend/app/data/iranian-banks/LICENSE").read_bytes()
    add_tree(files, ROOT / "backend/alembic", "api/alembic/", {".py", ".mako"})
    for name in ("alembic.ini", "pyproject.toml"):
        files["api/" + name] = (ROOT / "backend" / name).read_bytes()
    files["api/Dockerfile"] = b"ARG KHANEYAR_BASE\nFROM ${KHANEYAR_BASE}\nUSER root\nCOPY --chown=10001:10001 app /app/app\nCOPY --chown=10001:10001 alembic /app/alembic\nCOPY --chown=10001:10001 alembic.ini /app/alembic.ini\nUSER appuser\n"
    for name in HELPERS:
        files[name] = (ROOT / "backend/deploy" / name).read_bytes().replace(b"\r\n", b"\n")
    add_tree(files, ROOT / "dist", "pwa/")
    js = b"\n".join(value for name, value in files.items() if name.startswith("pwa/") and name.endswith(".js"))
    if b"https://api.khaanehyar.ir" not in js or any(marker in js for marker in (b"__COPY_PREVIEW__", b"localhost:5701", b"data-copy-sources")):
        raise ValueError("Production build points to a test service")
    for name, expected in prior["pwa_sha256"].items():
        if name.startswith("meal-library/") and sha(files["pwa/" + name]) != expected:
            raise ValueError("Recipe corpus changed")
    gateway = ROOT / ".local-test/ai-gateway/khaneyar-ai-gateway.tgz"
    if sha(gateway.read_bytes()) != evidence["gateway_smoke"]["archive_sha256"]:
        raise ValueError("Gateway archive changed after the smoke test")
    files["gateway.tgz"] = gateway.read_bytes()
    files["verification.json"] = (OUT / "verification.json").read_bytes()
    files["release-notes.md"] = (ROOT / "docs/deployment-assistant-0.24.0.md").read_bytes()
    container = {"app_sha256": normalized_tree(ROOT / "backend/app", {".py", ".json"}),
                 "alembic_sha256": normalized_tree(ROOT / "backend/alembic", {".py", ".mako"}),
                 "baseline_app_variants": [prior["container"]["app_sha256"]],
                 "baseline_alembic_sha256": prior["container"]["alembic_sha256"],
                 "pyproject_sha256": prior["container"]["pyproject_sha256"],
                 "baseline_schema_sha256": evidence["migration"]["baseline_schema_sha256"],
                 "target_schema_sha256": evidence["migration"]["target_schema_sha256"]}
    container["app_sha256"]["data/iranian-banks/LICENSE"] = sha(files["api/app/data/iranian-banks/LICENSE"].replace(b"\r\n", b"\n"))
    manifest = {"tag": TAG, "software_version": VERSION, "source_commit": commit,
                "api_source_contract": "0.16.0", "management_version": "0.4.4",
                "baseline_tag": "v0.23.0", "baseline_commit": BASE, "baseline_pwa_version": "0.23.0",
                "baseline_manifest_sha256": BASE_SHA, "database_baseline_revision": "0043_notification_openings",
                "database_revision": "0044_assistant_preferences", "database_migration_required": True,
                "gateway_catalog_version": 1, "container": container,
                "baseline_pwa_sha256": prior["pwa_sha256"], "baseline_web_sha256": prior["baseline_web_sha256"],
                "management_source_sha256": prior["management_source_sha256"],
                "pwa_sha256": {n[4:]:sha(v) for n,v in files.items() if n.startswith("pwa/")},
                "files_sha256": {n:sha(v) for n,v in files.items()}, "contains_credentials": False,
                "contains_real_data": False, "installed_on_server": False}
    private_scan = base.module("assistant_release_private_scan", "scripts/package-management-analytics.py")
    private = private_scan.secret_values()
    for name, value in files.items():
        if any(part.startswith(".env") for part in Path(name).parts) or name.endswith((".map", ".sqlite", ".sqlite3", ".key", ".pem")):
            raise ValueError("Private/debug file in release")
        if any(secret in value for secret in private) or re.search(rb"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{40,}", value):
            raise ValueError("Private material in release")
        if name.endswith(".py"):
            compile(value, name, "exec")
    metadata = (json.dumps(manifest, indent=2, sort_keys=True) + "\n").encode()
    files["validation.json"] = metadata
    content = io.BytesIO()
    with gzip.GzipFile(fileobj=content, mode="wb", mtime=0) as compressed, tarfile.open(fileobj=compressed, mode="w") as bundle:
        for name, value in sorted(files.items()):
            item = tarfile.TarInfo(name); item.size=len(value);item.mode=0o644;item.mtime=0
            bundle.addfile(item, io.BytesIO(value))
    packed = content.getvalue()
    base.TAG, base.ARCHIVE, base.VERSION = TAG, ARCHIVE, VERSION
    installer = base.bootstrap(sha(packed)).replace(b"upgrade-notification.py", b"upgrade-assistant-evolution.py").replace(b"notification-0.24.0", b"assistant-0.24.0")
    assets = {ARCHIVE: packed, "validation.json": metadata, "install.sh": installer,
              "verification.json": files["verification.json"]}
    assets["SHA256SUMS"] = "".join(sha(v)+"  "+n+"\n" for n,v in assets.items()).encode()
    if (OUT / "published.json").exists():
        raise ValueError("Published output is immutable")
    for name, value in assets.items():
        (OUT / name).write_bytes(value)
    print(json.dumps({"tag":TAG,"source_commit":commit,"pwa_files":len(manifest["pwa_sha256"]),"archive_sha256":sha(packed),"installer_sha256":sha(installer)},indent=2))


if __name__ == "__main__":
    main()
