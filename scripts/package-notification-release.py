"""Package the committed API/PWA notification release from the verified 0.19.0 baseline."""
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
OUTPUT = ROOT / ".local-test/notification-release"
BASELINE_DIR = ROOT.parents[2] / ".local-test/release-visual-v0.19.0/source/.local-test/visual-release"
VERSION = "0.20.0"
API_CONTRACT = "0.15.0"
MANAGEMENT_VERSION = "0.4.3"
BASELINE_VERSION = "0.19.0"
BASELINE_COMMIT = "bb05add3f01161fec876dd7f35dd0ac6da0bd9cd"
BASELINE_MANIFEST_SHA = "25ebb8aa8f75f88a12b784ce0e4769bd355a063d84e15dc73c0f017d215b0e0b"
TAG = "v" + VERSION
ARCHIVE = "notification-" + VERSION + ".tgz"
BASELINE_ARCHIVE = "visual-0.19.0.tgz"
PREVIEW = "khaneyar-" + VERSION + "-test.html"
VNC_PATH = "/root/ky020.sh"


def sha(value: bytes) -> str:
    return hashlib.sha256(value).hexdigest()


def load(path: Path):
    return json.loads(path.read_bytes())


def module(name: str, path: str):
    spec = importlib.util.spec_from_file_location(name, ROOT / path)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


def normalized_tree(root: Path, suffixes: set[str] | None = None) -> dict[str, str]:
    result = {}
    if root.is_symlink() or not root.is_dir():
        raise ValueError("Source directory missing or linked: " + str(root))
    for path in sorted(root.rglob("*")):
        if path.is_symlink():
            raise ValueError("Linked source file: " + str(path))
        if path.is_file() and "__pycache__" not in path.parts and path.suffix != ".pyc":
            if suffixes is not None and path.suffix not in suffixes:
                continue
            value = path.read_bytes()
            if path.suffix in {".py", ".json", ".mako", ".ini", ".toml"} or path.name == "LICENSE":
                value = value.replace(b"\r\n", b"\n")
            result[path.relative_to(root).as_posix()] = sha(value)
    return result


def add_tree(files: dict[str, bytes], origin: Path, prefix: str,
             suffixes: set[str] | None = None) -> None:
    if origin.is_symlink() or not origin.is_dir():
        raise ValueError("Required source tree missing or linked: " + str(origin))
    for path in sorted(origin.rglob("*")):
        if path.is_symlink():
            raise ValueError("Linked source file: " + str(path))
        if path.is_file() and "__pycache__" not in path.parts and path.suffix != ".pyc":
            if suffixes is None or path.suffix in suffixes:
                files[prefix + path.relative_to(origin).as_posix()] = path.read_bytes()


def bootstrap(checksum: str) -> bytes:
    common = module("notification_common_package", "scripts/package-management-analytics.py")
    template = common.bootstrap(checksum).decode()
    replacements = {
        "management-v0.3.0-r1": TAG,
        "management-0.3.0.tgz": ARCHIVE,
        "/opt/khaneyar-management/releases/analytics-0.3.0-r1": "/opt/khaneyar/releases/notification-" + VERSION,
        "/var/tmp/khaneyar-management-0.3.0.": "/var/tmp/khaneyar-notification-" + VERSION + ".",
        "upgrade-analytics.py": "upgrade-notification.py",
    }
    for old, new in replacements.items():
        if old not in template:
            raise ValueError("Bootstrap template differs: " + old)
        template = template.replace(old, new)
    return template.encode()


def main() -> None:
    git = lambda *args: subprocess.check_output(["git", *args], cwd=ROOT)
    if git("status", "--porcelain").strip():
        raise ValueError("Commit the reviewed release source before packaging")
    commit = git("rev-parse", "HEAD").decode().strip()
    subprocess.run(["git", "merge-base", "--is-ancestor", BASELINE_COMMIT, commit], cwd=ROOT, check=True)
    changed = git("diff", "--name-only", BASELINE_COMMIT, "HEAD").decode().splitlines()
    forbidden_prefixes = ("android/", "site/", "backend/ai_gateway/", "backend/app/management/",
                          "backend/management-worker.py", "management-version.json", "src/features/management/")
    if any(name.startswith(forbidden_prefixes) for name in changed):
        raise ValueError("Release changes an unrelated Android/site/management/gateway component")

    published = load(BASELINE_DIR / "published.json")
    installed = load(BASELINE_DIR / "installed-verification.json")
    baseline_bytes = (BASELINE_DIR / "validation.json").read_bytes()
    baseline = json.loads(baseline_bytes)
    if (sha(baseline_bytes) != BASELINE_MANIFEST_SHA or published.get("public_download_verified") is not True
            or not installed.get("passed") or installed.get("tag") != "v" + BASELINE_VERSION
            or installed.get("source_commit") != BASELINE_COMMIT
            or (baseline.get("tag"), baseline.get("source_commit"), baseline.get("software_version"),
                baseline.get("database_revision"), baseline.get("management_version")) != (
                "v" + BASELINE_VERSION, BASELINE_COMMIT, BASELINE_VERSION,
                "0042_meal_inventory_links", MANAGEMENT_VERSION)):
        raise ValueError("Published and installed PWA 0.19.0 baseline is not verified")
    if sha((BASELINE_DIR / BASELINE_ARCHIVE).read_bytes()) != published.get("archive_sha256"):
        raise ValueError("Pinned baseline archive bytes differ")

    package = load(ROOT / "package.json")
    lock = load(ROOT / "package-lock.json")
    if package.get("version") != VERSION or lock.get("version") != VERSION or lock.get("packages", {}).get("", {}).get("version") != VERSION:
        raise ValueError("PWA source and lock versions differ")
    old_lock = json.loads(git("show", BASELINE_COMMIT + ":package-lock.json"))
    for value in (old_lock, lock):
        value.pop("version", None)
        value["packages"][""].pop("version", None)
    if old_lock != lock:
        raise ValueError("Frontend dependencies changed")
    if git("show", BASELINE_COMMIT + ":backend/pyproject.toml").replace(b"\r\n", b"\n") != (
            ROOT / "backend/pyproject.toml").read_bytes().replace(b"\r\n", b"\n"):
        raise ValueError("API dependency contract changed")

    baseline_container = baseline["container"]
    baseline_app = baseline_container["app_sha256"]
    baseline_alembic = baseline_container["alembic_sha256"]
    if not baseline_app or not baseline_alembic:
        raise ValueError("Pinned installed API baseline manifest is incomplete")

    checks = load(OUTPUT / "check-results.json")
    required = ("frontend", "copy_coverage", "copy_tests", "build", "notifications_browser",
                "quick_add_browser", "release_preview_browser", "api_postgres", "release_migration",
                "release_installer")
    for name in required:
        result = checks.get(name, {})
        if result.get("exit_code") != 0 or result.get("passed") is not True:
            raise ValueError("Required release check did not pass: " + name)
    if checks["api_postgres"].get("assertions_passed", 0) < 100:
        raise ValueError("API/RLS PostgreSQL assertion count is incomplete")
    if checks["api_postgres"].get("runner_cleanup_exit_code", 0) not in (0, 1) or (
            checks["api_postgres"].get("runner_cleanup_exit_code", 0) == 1
            and checks["api_postgres"].get("temporary_cluster_absent") is not True):
        raise ValueError("Disposable PostgreSQL runner cleanup is not verified")
    migration_test = load(OUTPUT / "migration-test.json")
    if (migration_test.get("passed") is not True or migration_test.get("cleanup_exit_code") != 0
            or not re.fullmatch(r"[0-9a-f]{64}", migration_test.get("baseline_schema_sha256", ""))
            or not re.fullmatch(r"[0-9a-f]{64}", migration_test.get("target_schema_sha256", ""))):
        raise ValueError("Disposable PostgreSQL release migration rehearsal is incomplete")
    if (checks["release_migration"].get("baseline_schema_sha256") != migration_test["baseline_schema_sha256"]
            or checks["release_migration"].get("target_schema_sha256") != migration_test["target_schema_sha256"]):
        raise ValueError("Migration rehearsal evidence differs from its recorded check")

    preview_meta = load(OUTPUT / "test-build.json")
    preview_bytes = (OUTPUT / PREVIEW).read_bytes()
    preview_digest = sha(preview_bytes)
    if (preview_meta.get("source_commit") != commit or preview_meta.get("version") != VERSION
            or preview_meta.get("api_source_contract") != API_CONTRACT
            or preview_meta.get("database_revision") != "0043_notification_openings"
            or preview_meta.get("sha256") != preview_digest or preview_meta.get("bytes") != len(preview_bytes)):
        raise ValueError("Desktop/mobile test asset does not match committed release source")
    browser_preview = load(OUTPUT / "test-browser-result.json")
    if (browser_preview.get("passed") is not True or len(browser_preview.get("checks", [])) != 5
            or browser_preview.get("errors") or browser_preview.get("external_requests")):
        raise ValueError("Release preview browser evidence is incomplete")

    files: dict[str, bytes] = {}
    add_tree(files, ROOT / "backend/app", "api/app/", {".py", ".json"})
    files["api/app/data/iranian-banks/LICENSE"] = (ROOT / "backend/app/data/iranian-banks/LICENSE").read_bytes()
    add_tree(files, ROOT / "backend/alembic", "api/alembic/", {".py", ".mako"})
    for name in ("pyproject.toml", "alembic.ini"):
        files["api/" + name] = (ROOT / "backend" / name).read_bytes()
    files["api/Dockerfile"] = b'''ARG KHANEYAR_BASE
FROM ${KHANEYAR_BASE}
USER root
COPY --chown=10001:10001 app /app/app
COPY --chown=10001:10001 alembic /app/alembic
COPY --chown=10001:10001 alembic.ini /app/alembic.ini
USER appuser
'''
    for name in ("upgrade-notification.py", "upgrade-home2.py", "notification-container.py",
                 "management/analytics-container.py", "management/upgrade-analytics.py",
                 "management/upgrade-management-web.py"):
        path = ROOT / "backend/deploy" / name
        files[name] = path.read_bytes().replace(b"\r\n", b"\n")
    for path in sorted((ROOT / "dist").rglob("*")):
        if path.is_symlink():
            raise ValueError("Linked PWA build output")
        if path.is_file():
            if path.suffix in {".map", ".db", ".sqlite", ".sqlite3", ".pem", ".key", ".apk"} or path.name.startswith(".env"):
                raise ValueError("Private, runtime or debug build output")
            files["pwa/" + path.relative_to(ROOT / "dist").as_posix()] = path.read_bytes()
    if json.loads(files["pwa/version.json"]) != load(ROOT / "dist/version.json") or load(ROOT / "dist/version.json").get("version") != VERSION:
        raise ValueError("Production PWA version differs")
    for name, digest in baseline["pwa_sha256"].items():
        if name.startswith("meal-library/") and sha(files["pwa/" + name]) != digest:
            raise ValueError("Unrelated meal corpus changed")
    javascript = b"\n".join(value for name, value in files.items() if name.startswith("pwa/") and name.endswith(".js"))
    if (b"https://api.khaanehyar.ir" not in javascript or any(marker in javascript for marker in (
            b"__COPY_PREVIEW__", b"data-copy-sources", b"localhost:5701", b"127.0.0.1:5800"))):
        raise ValueError("Production PWA projection differs")

    verify = load(ROOT / "docs/notification-0.20.0-validation.json")
    if (verify.get("passed") is not True or not verify.get("source_commit")
            or verify.get("baseline_commit") != BASELINE_COMMIT or verify.get("pwa_version") != VERSION
            or verify.get("api_source_contract") != API_CONTRACT):
        raise ValueError("Release verification evidence is incomplete or stale")
    subprocess.run(["git", "merge-base", "--is-ancestor", verify["source_commit"], commit],
                   cwd=ROOT, check=True)
    evidence_helper = module("notification_evidence_fingerprints", "scripts/finalize-notification-evidence.py")
    if verify.get("source_sha256") != evidence_helper.source_hashes():
        raise ValueError("Runtime or installer source changed after validation evidence was recorded")
    files["verification.json"] = (json.dumps(verify, indent=2, sort_keys=True) + "\n").encode()
    files["release-notes.md"] = (ROOT / "docs/deployment-notification-2026-11-30.md").read_bytes()

    app_hashes = normalized_tree(ROOT / "backend/app", {".py", ".json"})
    app_hashes["data/iranian-banks/LICENSE"] = sha((ROOT / "backend/app/data/iranian-banks/LICENSE").read_bytes().replace(b"\r\n", b"\n"))
    alembic_hashes = normalized_tree(ROOT / "backend/alembic", {".py", ".mako"})
    baseline_alembic_hashes = baseline_alembic
    if app_hashes != {name[len("api/app/"):]: sha(value.replace(b"\r\n", b"\n"))
                      for name, value in files.items() if name.startswith("api/app/")}:
        raise ValueError("API app source manifest differs")
    if alembic_hashes != {name[len("api/alembic/"):]: sha(value.replace(b"\r\n", b"\n"))
                          for name, value in files.items() if name.startswith("api/alembic/")}:
        raise ValueError("API migration manifest differs")
    management_source = baseline["management_source_sha256"]
    management_web = baseline["baseline_web_sha256"]
    for path, minimum in ((".local-test/notification-openings-browser/result.json", 17),
                          (".local-test/quick-add-browser/result.json", 19)):
        result = load(ROOT / path)
        if (len(result.get("checks", [])) < minimum or result.get("errors")
                or result.get("externalRequests") or result.get("productionWrites") or result.get("manualWrites")):
            raise ValueError("Isolated browser checks incomplete: " + path)

    hashes = {name: sha(value) for name, value in files.items()}
    subtree = lambda prefix: {name[len(prefix):]: value for name, value in hashes.items() if name.startswith(prefix)}
    manifest = {
        "tag": TAG, "source_commit": commit, "software_version": VERSION, "api_source_contract": API_CONTRACT,
        "management_version": MANAGEMENT_VERSION, "baseline_tag": "v" + BASELINE_VERSION,
        "baseline_pwa_version": BASELINE_VERSION,
        "baseline_commit": BASELINE_COMMIT, "baseline_manifest_sha256": BASELINE_MANIFEST_SHA,
        "baseline_installed_verified_at": installed["verified_at"],
        "database_baseline_revision": "0042_meal_inventory_links",
        "database_revision": "0043_notification_openings", "database_migration_required": True,
        "database_baseline_schema_sha256": migration_test["baseline_schema_sha256"],
        "database_target_schema_sha256": migration_test["target_schema_sha256"],
        "deployment_scope": "api-pwa-only", "management_modified": False, "android_modified": False,
        "site_modified": False, "dependencies_unchanged": True, "contains_credentials": False,
        "contains_real_data": False, "installed_on_server": False,
        "files_sha256": hashes, "pwa_sha256": subtree("pwa/"),
        "baseline_pwa_sha256": baseline["pwa_sha256"],
        "baseline_web_sha256": management_web,
        "management_source_sha256": management_source,
        "container": {
            "app_sha256": {name[len("api/app/"):]: sha(data.replace(b"\r\n", b"\n"))
                            for name, data in files.items() if name.startswith("api/app/")},
            "baseline_app_variants": [baseline_app],
            "alembic_sha256": {name[len("api/alembic/"):]: sha(data.replace(b"\r\n", b"\n"))
                                for name, data in files.items() if name.startswith("api/alembic/")},
            "baseline_alembic_sha256": baseline_alembic_hashes,
            "pyproject_sha256": sha(files["api/pyproject.toml"].replace(b"\r\n", b"\n")),
            "baseline_schema_sha256": migration_test["baseline_schema_sha256"],
            "target_schema_sha256": migration_test["target_schema_sha256"],
        },
        "verification_summary": verify,
    }
    metadata = (json.dumps(manifest, indent=2, sort_keys=True) + "\n").encode()
    files["validation.json"] = metadata

    secret_scan = module("notification_secret_scan", "scripts/package-management-analytics.py")
    secrets = secret_scan.secret_values()
    for name, value in (files | {PREVIEW: preview_bytes}).items():
        if name.endswith(".py"):
            compile(value, name, "exec")
        if (any(secret in value for secret in secrets)
                or re.search(rb"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|github_pat_[A-Za-z0-9_]{40,}|ghp_[A-Za-z0-9]{36}", value)):
            raise ValueError("Private material detected; packaging refused")
        if Path(name).suffix.lower() in {".db", ".sqlite", ".sqlite3", ".pem", ".key", ".apk", ".map"}:
            raise ValueError("Private/runtime/debug artifact in release")

    OUTPUT.mkdir(parents=True, exist_ok=True)
    content = io.BytesIO()
    with gzip.GzipFile(fileobj=content, mode="wb", mtime=0) as compressed:
        with tarfile.open(fileobj=compressed, mode="w") as archive:
            for name, value in sorted(files.items()):
                item = tarfile.TarInfo(name)
                item.size, item.mode, item.mtime = len(value), 0o644, 0
                archive.addfile(item, io.BytesIO(value))
    archive_bytes = content.getvalue()
    assets = {
        ARCHIVE: archive_bytes,
        "validation.json": metadata,
        "install.sh": bootstrap(sha(archive_bytes)),
        PREVIEW: preview_bytes,
        "test-build.json": (OUTPUT / "test-build.json").read_bytes(),
        "verification.json": files["verification.json"],
    }
    assets["SHA256SUMS"] = "".join(sha(value) + "  " + name + "\n" for name, value in assets.items()).encode()
    if (OUTPUT / "published.json").exists():
        for name, value in assets.items():
            existing = OUTPUT / name
            if not existing.is_file() or existing.read_bytes() != value:
                raise ValueError("Published package bytes are immutable; refusing replacement: " + name)
    for name, value in assets.items():
        (OUTPUT / name).write_bytes(value)
    bash = str(Path(shutil.which("git")).resolve().parent.parent / "bin/bash.exe")
    subprocess.run([bash, "-n", str(OUTPUT / "install.sh")], check=True)
    commands = [
        "curl -4fL --proto '=https' --proto-redir '=https' https://github.com/mojtabaaomidvar/FinanicalManagement/releases/download/"
        + TAG + "/install.sh -o " + VNC_PATH,
        "echo '" + sha(assets["install.sh"]) + "  " + VNC_PATH + "' | sha256sum -c - && bash " + VNC_PATH,
    ]
    if any(len(command) > 400 for command in commands):
        raise ValueError("VNC command exceeds the 400-character limit")
    (OUTPUT / "install-commands.txt").write_text("\n\n".join(commands) + "\n", encoding="utf-8")
    print(json.dumps({"source_commit": commit, "files": len(files), "pwa_files": len(manifest["pwa_sha256"]),
                      "archive_bytes": len(archive_bytes), "archive_sha256": sha(archive_bytes),
                      "installer_sha256": sha(assets["install.sh"]),
                      "vnc_command_lengths": list(map(len, commands)), "private_scan": "passed"}, indent=2))


if __name__ == "__main__":
    main()
