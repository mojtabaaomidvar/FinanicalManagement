"""Package the exact KY-037 release; retain 0045 and all protected components."""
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
OUT = ROOT / ".local-test/instant-release"
VERSION, API, BASE = "0.26.0", "0.18.0", "d49ef0bf6452f238dab25b4c8cdad1692bf37d8b"
BASE_SHA = "d198a0d73d48788c43a6c071d3670985cce5c66cd62d0ad89200169922f8e70e"
spec = importlib.util.spec_from_file_location("instant_package_base", ROOT / "scripts/package-notification-release.py")
base = importlib.util.module_from_spec(spec)
spec.loader.exec_module(base)
sha, load, add_tree, normalized_tree = base.sha, base.load, base.add_tree, base.normalized_tree
HELPERS = ("upgrade-instant-interactions.py", "upgrade-family-savings.py", "savings-release-container.py",
           "upgrade-assistant-evolution.py", "assistant-release-container.py", "upgrade-notification.py",
           "notification-container.py", "upgrade-home2.py", "management/analytics-container.py",
           "management/upgrade-analytics.py", "management/upgrade-management-web.py")


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT)


def source_hashes():
    result = {}
    for folder in ("backend/app", "backend/alembic", "backend/deploy", "src", "scripts", "tools/copy-workbench", "public"):
        for path in (ROOT / folder).rglob("*"):
            if path.is_file() and "__pycache__" not in path.parts and path.suffix != ".pyc" and not path.name.startswith(".env"):
                if path.is_symlink():
                    raise ValueError("Linked release source")
                result[path.relative_to(ROOT).as_posix()] = sha(path.read_bytes().replace(b"\r\n", b"\n"))
    for name in ("package.json", "package-lock.json", "release-history.json", "index.html", "vite.config.ts", "backend/pyproject.toml"):
        result[name] = sha((ROOT / name).read_bytes().replace(b"\r\n", b"\n"))
    return result


def application_fingerprint():
    files = [path for folder in ("backend/app", "backend/alembic", "src", "public")
             for path in (ROOT / folder).rglob("*") if path.is_file() and "__pycache__" not in path.parts and path.suffix != ".pyc"]
    files += [ROOT / name for name in ("package.json", "package-lock.json", "release-history.json", "vite.config.ts", "index.html")]
    values = {path.relative_to(ROOT).as_posix(): sha(path.read_bytes().replace(b"\r\n", b"\n")) for path in sorted(files)}
    return sha(json.dumps(values, sort_keys=True).encode())


def baseline():
    common = Path(git("rev-parse", "--path-format=absolute", "--git-common-dir").decode().strip()).parent
    directory = common / ".local-test/release-family-savings-v0.25.1/source/.local-test/savings-release-r1"
    raw = (directory / "validation.json").read_bytes()
    installed = load(directory / "server-installed-verification.json")
    if sha(raw) != BASE_SHA or not installed["passed"] or installed["source_commit"] != BASE or installed["database_revision"] != "0045_family_savings":
        raise ValueError("Exact installed baseline evidence required")
    return json.loads(raw)


def bootstrap(checksum):
    base.TAG, base.ARCHIVE, base.VERSION = "v0.26.0", "instant-0.26.0.tgz", "0.26.0"
    return base.bootstrap(checksum).replace(b"upgrade-notification.py", b"upgrade-instant-interactions.py").replace(b"notification-0.26.0", b"instant-0.26.0")


def record_evidence():
    checks = {name: load(OUT / (name + "-result.json")) for name in ("frontend", "copy", "build", "api", "installer", "installer-linux", "coverage")}
    if any(row["exit_code"] != 0 for row in checks.values()):
        raise ValueError("Required release checks incomplete")
    app = load(OUT / "frontend-tests.json")
    database, browser = load(OUT / "database-check.json"), load(OUT / "candidate-browser.json")
    if not app["success"] or app["numFailedTests"] or not database["passed"] or not database["temporary_cluster_stopped"] or not browser["passed"]:
        raise ValueError("Required source-bound evidence incomplete")
    if browser["fingerprint"] != application_fingerprint() or len(browser["checks"]) != 12 or browser["errors"] or browser["externalRequests"]:
        raise ValueError("Application source differs from the final full browser candidate")
    evidence = {"passed": True, "source_commit": git("rev-parse", "HEAD").decode().strip(), "source_sha256": source_hashes(),
                "pwa_sha256": normalized_tree(ROOT / "dist"), "checks": checks, "database": database,
                "frontend_tests": app["numPassedTests"], "candidate_browser": browser,
                "application_fingerprint": application_fingerprint(),
                "limits": ["Physical phone observation is distinct from browser emulation and owner test delivery.",
                           "Docker/systemd and public HTTP are explicit local installer doubles.",
                           "No production data or billed inference used."]}
    (OUT / "verification.json").write_text(json.dumps(evidence, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    print("Source-bound instant release verification recorded")


def main():
    if sys.argv[1:] == ["--record-evidence"]:
        return record_evidence()
    if sys.argv[1:] or git("status", "--porcelain").strip():
        raise ValueError("Clean committed release source required")
    commit = git("rev-parse", "HEAD").decode().strip()
    subprocess.run(["git", "merge-base", "--is-ancestor", BASE, commit], cwd=ROOT, check=True)
    if git("diff", "--name-only", BASE, "HEAD", "--", "android", "site", "backend/ai_gateway", "backend/app/management", "src/features/management", "backend/pyproject.toml", "management-version.json", "backend/alembic").strip():
        raise ValueError("Protected component or schema changed")
    old, new = json.loads(git("show", BASE + ":package-lock.json")), load(ROOT / "package-lock.json")
    for row in (old, new):
        row.pop("version")
        row["packages"][""].pop("version")
    if old != new:
        raise ValueError("Dependency contract changed")
    prior, evidence = baseline(), load(OUT / "verification.json")
    if not evidence["passed"] or evidence["source_commit"] != commit or evidence["source_sha256"] != source_hashes():
        raise ValueError("Release source differs from verification")
    if evidence["pwa_sha256"] != normalized_tree(ROOT / "dist") or load(ROOT / "dist/version.json")["version"] != VERSION:
        raise ValueError("Verified production build changed")
    if evidence["database"]["schema_sha256"] != prior["container"]["target_schema_sha256"]:
        raise ValueError("Database schema differs from installed 0045")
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
        raise ValueError("Production API origin or preview isolation differs")
    files["verification.json"] = (OUT / "verification.json").read_bytes()
    files["release-notes.md"] = (ROOT / "docs/deployment-instant-0.26.0.md").read_bytes()
    container = {"app_sha256": normalized_tree(ROOT / "backend/app", {".py", ".json"}),
                 "alembic_sha256": normalized_tree(ROOT / "backend/alembic", {".py", ".mako"}),
                 "baseline_app_variants": [prior["container"]["app_sha256"]],
                 "baseline_alembic_sha256": prior["container"]["alembic_sha256"],
                 "pyproject_sha256": prior["container"]["pyproject_sha256"],
                 "baseline_schema_sha256": prior["container"]["target_schema_sha256"],
                 "target_schema_sha256": prior["container"]["target_schema_sha256"]}
    container["app_sha256"]["data/iranian-banks/LICENSE"] = sha(files["api/app/data/iranian-banks/LICENSE"].replace(b"\r\n", b"\n"))
    manifest = {"tag": "v0.26.0", "software_version": VERSION, "source_commit": commit, "api_source_contract": API, "management_version": "0.4.4",
                "baseline_tag": "v0.25.1", "baseline_commit": BASE, "baseline_pwa_version": "0.25.1", "baseline_manifest_sha256": BASE_SHA,
                "database_baseline_revision": "0045_family_savings", "database_revision": "0045_family_savings", "database_migration_required": False,
                "gateway_catalog_version": 1, "container": container, "baseline_pwa_sha256": prior["pwa_sha256"],
                "baseline_web_sha256": prior["baseline_web_sha256"], "management_source_sha256": prior["management_source_sha256"],
                "pwa_sha256": {name[4:]: sha(value) for name, value in files.items() if name.startswith("pwa/")},
                "files_sha256": {name: sha(value) for name, value in files.items()}, "contains_credentials": False, "contains_real_data": False, "installed_on_server": False}
    private = base.module("instant_private_scan", "scripts/package-management-analytics.py").secret_values()
    for name, value in files.items():
        if any(part.startswith(".env") for part in Path(name).parts) or name.endswith((".map", ".sqlite", ".sqlite3", ".key", ".pem")):
            raise ValueError("Private or debug file in release")
        if any(secret in value for secret in private) or re.search(rb"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{40,}", value):
            raise ValueError("Private material in release")
        if name.endswith(".py"):
            compile(value, name, "exec")
    metadata = (json.dumps(manifest, indent=2, sort_keys=True) + "\n").encode()
    files["validation.json"] = metadata
    content = io.BytesIO()
    with gzip.GzipFile(fileobj=content, mode="wb", mtime=0) as compressed, tarfile.open(fileobj=compressed, mode="w") as bundle:
        for name, value in sorted(files.items()):
            item = tarfile.TarInfo(name)
            item.size, item.mode, item.mtime = len(value), 0o644, 0
            bundle.addfile(item, io.BytesIO(value))
    packed = content.getvalue()
    installer = bootstrap(sha(packed))
    assets = {"instant-0.26.0.tgz": packed, "validation.json": metadata, "install.sh": installer, "verification.json": files["verification.json"]}
    assets["SHA256SUMS"] = "".join(sha(value) + "  " + name + "\n" for name, value in assets.items()).encode()
    if (OUT / "published.json").exists():
        raise ValueError("Published output is immutable")
    for name, value in assets.items():
        (OUT / name).write_bytes(value)
    print(json.dumps({"tag": "v0.26.0", "source_commit": commit, "installer_sha256": sha(installer), "archive_sha256": sha(packed)}))


if __name__ == "__main__":
    main()
