"""Package an immutable, installer-only compatibility revision and unchanged tests."""
from __future__ import annotations

import gzip
import hashlib
import importlib.util
import io
import json
import os
import re
import shutil
import subprocess
import tarfile
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / ".local-test/design-installer-r2"
R1_OUTPUT = ROOT.parents[2] / ".local-test/ky-032-installer-r1/source/.local-test/design-installer-r1"
ORIGINAL = ROOT.parents[2] / ".local-test/ky-032-release-candidate/source/.local-test/design-release"
TAG = "design-installer-v0.21.0-r2"
ARCHIVE = "design-installer-0.21.0-r2.tgz"
BASE = "0186384b9f1e09fd25082414bfdcf9151f50b5db"
REPOSITORY = "mojtabaaomidvar/FinanicalManagement"
SCOPE = (
    "backend/deploy/design-schema-compatibility-r2.py",
    "backend/deploy/resume-design-0.21.0-r2.py",
    "scripts/test-design-installer-r2.py",
    "scripts/test-design-installer-r2-postgres.py",
    "scripts/test-design-installer-r2-flow.py",
    "scripts/test-design-installer-r2-linux.py",
    "scripts/finalize-design-installer-r2-evidence.py",
    "scripts/package-design-installer-r2.py",
    "scripts/publish-design-installer-r2.py",
    "docs/deployment-design-installer-0.21.0-r2.md",
)
SOURCE_HASH_SCOPE = tuple(name for name in SCOPE if name != "scripts/finalize-design-installer-r2-evidence.py")
TEST_ASSETS = (
    "khaneyar-0.21.0-test.html",
    "khaneyar-management-0.4.4-test.html",
    "test-build.json",
    "verification.json",
)


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def load(path: Path):
    return json.loads(path.read_bytes())


def module(name, relative):
    spec = importlib.util.spec_from_file_location(name, ROOT / relative)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


def bootstrap(checksum: str) -> bytes:
    helper = module("r2_bootstrap_common", "scripts/package-history-compact-release.py")
    helper.TAG, helper.ARCHIVE = TAG, ARCHIVE
    value = helper.bootstrap(checksum).decode()
    return value.replace("history-0.16.1", "design-installer-0.21.0-r2").replace(
        "upgrade-history-compact.py", "resume-design-0.21.0-r2.py").encode()


def exact_asset(directory: Path, name: str, metadata: dict) -> bytes:
    data = (directory / name).read_bytes()
    if len(data) != metadata["bytes"] or sha(data) != metadata["sha256"]:
        raise ValueError("Previously delivered owner test asset changed: " + name)
    return data


def archive_check(path: Path, expected: dict[str, str]) -> None:
    with tarfile.open(path, "r:gz") as archive:
        members = archive.getmembers()
        if len(members) != len(expected) or {item.name for item in members} != set(expected):
            raise ValueError("R2 archive inventory differs")
        for item in members:
            if not item.isfile() or sha(archive.extractfile(item).read()) != expected[item.name]:
                raise ValueError("R2 archive file checksum differs: " + item.name)


def main():
    git = lambda *args: subprocess.check_output(["git", *args], cwd=ROOT)
    if git("status", "--porcelain").strip():
        raise ValueError("Commit the reviewed r2 worktree before packaging")
    commit = git("rev-parse", "HEAD").decode().strip()
    if git("rev-parse", "HEAD^{}").decode().strip() != commit:
        raise ValueError("Unexpected r2 source commit")
    subprocess.run(["git", "merge-base", "--is-ancestor", BASE, commit], cwd=ROOT, check=True)
    changed = set(git("diff", "--name-only", BASE, "HEAD").decode().splitlines())
    allowed = set(SCOPE) | {"docs/design-installer-r2-validation.json"}
    if changed != allowed:
        raise ValueError("Unexpected source scope in the r2 revision")

    repair = module("r2_package_contract", "backend/deploy/resume-design-0.21.0-r2.py")
    compatibility = module("r2_package_compatibility", "backend/deploy/design-schema-compatibility-r2.py")
    validation = load(ROOT / "docs/design-installer-r2-validation.json")
    if not validation.get("passed") or validation.get("source_base_commit") != BASE:
        raise ValueError("R2 validation evidence is incomplete or for another source base")
    source_hashes = {name: sha((ROOT / name).read_bytes().replace(b"\r\n", b"\n"))
                     for name in SOURCE_HASH_SCOPE}
    if validation.get("source_sha256") != source_hashes:
        raise ValueError("R2 source differs from the evidence reviewed before commit")
    if validation.get("unit_tests", {}).get("passed") is not True:
        raise ValueError("R2 adversarial tests are not verified")
    if validation.get("postgres_tests", {}).get("passed") is not True:
        raise ValueError("Disposable PostgreSQL migration tests are not verified")
    if validation.get("linux_tests", {}).get("passed") is not True:
        raise ValueError("R2 isolated Linux lock/lifecycle checks are not verified")
    linux_report = OUTPUT / "linux-tests.json"
    if not linux_report.is_file() or sha(linux_report.read_bytes()) != validation["linux_tests"]["report_sha256"]:
        raise ValueError("R2 actual Linux test report differs")
    postgres_report = Path(os.environ.get("LOCALAPPDATA", tempfile.gettempdir())) / "Temp/opencode/design-r2-postgres-report.json"
    if not postgres_report.is_file() or sha(postgres_report.read_bytes()) != validation["postgres_tests"]["report_sha256"]:
        raise ValueError("Disposable PostgreSQL evidence differs")

    r1_published = load(R1_OUTPUT / "published.json")
    if (not r1_published.get("public_download_verified")
            or r1_published.get("source_commit") != BASE):
        raise ValueError("The exact official r1 recovery baseline is not independently verified")
    r1_validation = load(ROOT / "docs/design-installer-r1-validation.json")
    if r1_validation.get("tag") != "design-installer-v0.21.0-r1":
        raise ValueError("R1 validation source is missing or unexpected")

    repair_r1 = module("r2_r1_recovery_launcher", "backend/deploy/resume-design-0.21.0-r1.py")
    files = {
        "resume-design-0.21.0-r1.py": (ROOT / "backend/deploy/resume-design-0.21.0-r1.py").read_bytes(),
        "resume-design-0.21.0-r2.py": (ROOT / "backend/deploy/resume-design-0.21.0-r2.py").read_bytes(),
        "design-schema-compatibility-r2.py": (ROOT / "backend/deploy/design-schema-compatibility-r2.py").read_bytes(),
        "verification.json": (ROOT / "docs/design-installer-r2-validation.json").read_bytes(),
        "release-notes.md": (ROOT / "docs/deployment-design-installer-0.21.0-r2.md").read_bytes(),
    }
    for name, checksum in repair_r1.PINS.items():
        data = (R1_OUTPUT / "pinned" / name).read_bytes()
        if sha(data) != checksum:
            raise ValueError("Official r1-pinned archive bytes changed")
        files["pinned/" + name] = data

    build = load(R1_OUTPUT / "test-build.json")
    if (build.get("source_commit"), build.get("build_id")) != (
            "4e2e4a2d84d27740268d88472633cfc7d87e826d", "KY032-v0.21.0-4e2e4a2d84d2"):
        raise ValueError("Previously delivered candidate identity changed")
    previews = {name: exact_asset(R1_OUTPUT, name, build["files"][name])
                for name in build["files"]}
    original_published = load(ORIGINAL / "published.json")
    if not original_published.get("public_download_verified"):
        raise ValueError("Original public candidate delivery evidence is missing")
    notification_manifest = None
    visual_manifest = None
    for archive_name in repair_r1.PINS:
        with tarfile.open(R1_OUTPUT / "pinned" / archive_name, "r:gz") as archive:
            value = json.load(archive.extractfile("validation.json"))
        if archive_name == "notification-0.20.0.tgz":
            notification_manifest = value
        else:
            visual_manifest = value
    if notification_manifest is None or visual_manifest is None:
        raise ValueError("Pinned official package manifests are incomplete")
    if notification_manifest["container"] != visual_manifest["container"]:
        raise ValueError("Official API/schema contract differs between pinned packages")

    manifest = {
        "tag": TAG,
        "source_commit": commit,
        "release_role": "installer-only-revision",
        "software_version": "0.21.0",
        "management_version": "0.4.4",
        "official_source_commit": build["source_commit"],
        "api_source_contract": "0.15.0",
        "database_revision": "0043_notification_openings",
        "official_archive_sha256": repair.PINS,
        "official_archive_manifest_sha256": repair_r1.MANIFESTS,
        "container": notification_manifest["container"],
        "pwa_sha256": visual_manifest["pwa_sha256"],
        "web_sha256": visual_manifest["web_sha256"],
        "files_sha256": {name: sha(data) for name, data in files.items()},
        "runtime_bytes_unchanged": True,
        "approved_preview_build": build["build_id"],
        "compatibility": {
            "raw_exact_digest_first": True,
            "explicit_schema_alias_profile": compatibility.ALIASES,
            "complete_canonical_schema_digest_required": True,
            "baseline_schema_sha256": compatibility.SCHEMA_PINS["baseline_schema_sha256"],
            "target_schema_sha256": compatibility.SCHEMA_PINS["target_schema_sha256"],
        },
        "contains_credentials": False,
        "contains_real_data": False,
        "installed_on_server": False,
    }
    metadata = (json.dumps(manifest, indent=2, sort_keys=True) + "\n").encode()
    files["validation.json"] = metadata
    secret_scan = module("r2_private_scan", "scripts/package-management-analytics.py").secret_values()
    for name, data in (files | previews).items():
        if name.endswith(".py"):
            compile(data, name, "exec")
        if any(value in data for value in secret_scan) or re.search(
                rb"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{40,}", data):
            raise ValueError("Private runtime material found in public package")

    output = io.BytesIO()
    with gzip.GzipFile(fileobj=output, mode="wb", mtime=0) as compressed, tarfile.open(fileobj=compressed, mode="w") as archive:
        for name, data in sorted(files.items()):
            member = tarfile.TarInfo(name)
            member.size, member.mode, member.mtime = len(data), 0o644, 0
            archive.addfile(member, io.BytesIO(data))
    archive_bytes = output.getvalue()
    assets = {
        ARCHIVE: archive_bytes,
        "validation.json": metadata,
        "install.sh": bootstrap(sha(archive_bytes)),
        **previews,
        "test-build.json": (R1_OUTPUT / "test-build.json").read_bytes(),
        "verification.json": files["verification.json"],
    }
    assets["SHA256SUMS"] = "".join(sha(data) + "  " + name + "\n" for name, data in assets.items()).encode()
    if (OUTPUT / "published.json").exists() and any(
            not (OUTPUT / name).is_file() or (OUTPUT / name).read_bytes() != data for name, data in assets.items()):
        raise ValueError("An existing published r2 revision is immutable")
    OUTPUT.mkdir(parents=True, exist_ok=True)
    for name, data in assets.items():
        (OUTPUT / name).write_bytes(data)

    archive_check(OUTPUT / ARCHIVE, manifest["files_sha256"] | {"validation.json": sha(metadata)})
    verify_bundle = module("r2_bundle_verification", "backend/deploy/resume-design-0.21.0-r2.py")
    temp_root = Path(os.environ.get("LOCALAPPDATA", tempfile.gettempdir())) / "Temp/opencode"
    temp_root.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="design-r2-package-check-", dir=temp_root) as temporary:
        extracted = Path(temporary)
        with tarfile.open(OUTPUT / ARCHIVE, "r:gz") as package:
            for item in package.getmembers():
                target = extracted / item.name
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(package.extractfile(item).read())
        verify_bundle.verify_bundle(extracted)

    bash = str(Path(shutil.which("git")).resolve().parent.parent / "bin/bash.exe")
    subprocess.run([bash, "-n", str(OUTPUT / "install.sh")], check=True)
    base = "https://github.com/" + REPOSITORY + "/releases/download/" + TAG + "/"
    commands = [
        "curl -4fL --proto '=https' --proto-redir '=https' " + base + "install.sh -o /root/ky021r2.sh",
        "echo '" + sha(assets["install.sh"]) + "  /root/ky021r2.sh' | sha256sum -c - && bash /root/ky021r2.sh",
    ]
    if any(len(command) > 400 for command in commands):
        raise ValueError("Owner VNC command exceeds 400 characters")
    (OUTPUT / "install-commands.txt").write_text("\n\n".join(commands) + "\n", encoding="utf-8")
    print(json.dumps({
        "tag": TAG,
        "source_commit": commit,
        "archive_bytes": len(archive_bytes),
        "archive_sha256": sha(archive_bytes),
        "installer_sha256": sha(assets["install.sh"]),
        "assets": {name: {"bytes": len(data), "sha256": sha(data)} for name, data in assets.items()},
        "commands_characters": [len(command) for command in commands],
        "test_build": build["build_id"],
        "verification": "exact files, original pins, schema contracts, inventory and extraction passed",
    }, indent=2))


if __name__ == "__main__":
    main()
