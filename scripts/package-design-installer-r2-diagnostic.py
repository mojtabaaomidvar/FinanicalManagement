"""Build a private, checksum-pinned r2 diagnostic bundle; never publish it."""
from __future__ import annotations

import gzip
import hashlib
import importlib.util
import io
import json
import os
import re
import subprocess
import sys
import tarfile
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / ".local-test/design-installer-r2-diagnostic"
TEST_OUTPUT = Path(os.environ.get("LOCALAPPDATA", tempfile.gettempdir())) / "Temp/opencode"
POSTGRES_REPORT = TEST_OUTPUT / "design-r2-diagnostic-postgres-report.json"
LINUX_REPORT = TEST_OUTPUT / "design-r2-diagnostic-linux-report.json"
ARCHIVE = "khaneyar-r2-diagnostic-0.21.0.tgz"
SOURCES = {
    "diagnose-design-installer-r2.py": ROOT / "backend/deploy/diagnose-design-installer-r2.py",
    "resume-design-0.21.0-r1.py": ROOT / "backend/deploy/resume-design-0.21.0-r1.py",
    "resume-design-0.21.0-r2.py": ROOT / "backend/deploy/resume-design-0.21.0-r2.py",
}
UNIT_TEST = ROOT / "scripts/test-design-installer-r2-diagnostic.py"


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def load(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    if spec is None or spec.loader is None:
        raise ValueError("Required local verifier is unavailable")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def unit_test_count() -> int:
    result = subprocess.run([sys.executable, str(UNIT_TEST)], cwd=ROOT, capture_output=True,
                            text=True, timeout=120, check=False)
    if result.returncode:
        raise ValueError("Diagnostic unit tests did not pass")
    match = re.search(r"Ran (\d+) tests? in ", result.stderr)
    if not match or "\nOK\n" not in result.stderr:
        raise ValueError("Diagnostic unit-test summary is incomplete")
    return int(match.group(1))


def archive_bytes(files: dict[str, bytes]) -> bytes:
    content = io.BytesIO()
    with gzip.GzipFile(fileobj=content, mode="wb", mtime=0) as compressed:
        with tarfile.open(fileobj=compressed, mode="w") as archive:
            for name, data in sorted(files.items()):
                item = tarfile.TarInfo(name)
                item.size, item.mode, item.mtime = len(data), 0o600, 0
                archive.addfile(item, io.BytesIO(data))
    return content.getvalue()


def main() -> None:
    allowed_outputs = {ARCHIVE, "validation.json", "SHA256SUMS", "run-commands.txt"}
    if OUTPUT.is_symlink() or (OUTPUT.exists() and any(
            item.is_symlink() or item.name not in allowed_outputs for item in OUTPUT.iterdir())):
        raise ValueError("Diagnostic output directory contains unexpected content; preserve and inspect it first")
    if (OUTPUT / "published.json").exists():
        raise ValueError("An immutable published diagnostic package must not be rebuilt")

    r1 = load("diagnostic_package_r1", SOURCES["resume-design-0.21.0-r1.py"])
    r2 = load("diagnostic_package_r2", SOURCES["resume-design-0.21.0-r2.py"])
    if r2.REVISION != "design-installer-v0.21.0-r2" or r1.REVISION != "design-installer-v0.21.0-r1":
        raise ValueError("Unexpected official recovery helper revisions")

    unit_count = unit_test_count()
    if not POSTGRES_REPORT.is_file():
        raise ValueError("Disposable PostgreSQL diagnostic report is missing")
    postgres = json.loads(POSTGRES_REPORT.read_bytes())
    if (postgres.get("passed") is not True or postgres.get("disposable_cluster_only") is not True
            or postgres.get("cleanup_exit_code") != 0 or len(postgres.get("checks", [])) < 5):
        raise ValueError("Disposable PostgreSQL diagnostic verification is incomplete")
    if not LINUX_REPORT.is_file():
        raise ValueError("Pinned offline Linux diagnostic test report is missing")
    linux = json.loads(LINUX_REPORT.read_bytes())
    if (linux.get("passed") is not True
            or linux.get("image_id") != "sha256:f6906c3114e504fd1a218fcf028d7a0e46851118403a438b63956de6ea7c4331"
            or linux.get("tests") != 12 or linux.get("skipped") != 0
            or linux.get("network_disabled") is not True
            or linux.get("source_bind_mount_read_only") is not True
            or linux.get("docker_socket_mounted") is not False):
        raise ValueError("Pinned offline Linux diagnostic verification is incomplete")

    verification = {
        "passed": True,
        "scope": "diagnostic-only; no publication or live diagnostic execution",
        "unit_tests": {"passed": True, "count": unit_count},
        "postgres_tests": {
            "passed": True,
            "disposable_cluster_only": True,
            "checks": postgres["checks"],
            "report_sha256": sha(POSTGRES_REPORT.read_bytes()),
        },
        "linux_container_tests": {
            "passed": True,
            "tests": linux["tests"],
            "skipped": linux["skipped"],
            "image_id": linux["image_id"],
            "network_disabled": True,
            "source_bind_mount_read_only": True,
            "docker_socket_mounted": False,
            "tested_source_sha256": linux["tested_source_sha256"],
            "report_sha256": sha(LINUX_REPORT.read_bytes()),
        },
        "temporary_postgres_cluster_cleanup_exit_code": postgres["cleanup_exit_code"],
    }
    readme = """# KhanehYar r2 diagnostic-only bundle

This private bundle is intended only to investigate the failed 0.21.0-r2 migration rehearsal.
It verifies the installed r2 bundle and the retained failed-before-activation journal, reads the
live API/schema baseline, restores only the retained pre-install dump into a uniquely named
temporary database, runs the exact guarded migration against that copy, and writes a scrubbed
report under the protected backup directory. It never migrates the live database, stops or
restarts services, changes the API image, changes PWA/management files, edits release journals,
or deletes the retained backup. The temporary database is dropped even after restore or migration
failure; if cleanup fails, its exact generated name is reported for operator cleanup.

Run only after explicit owner authorization. The script requires root, Docker Compose, the
installed r2 bundle, the retained failed-before-activation state and enough disk space. It uses
read-only live checks under the existing release locks. It is not a recovery installer and does
not authorize repeating production installation. No public upload is included in this bundle.

See `validation.json` for package hashes and test evidence. The diagnostic unit suite ran in the
pinned Linux test image with network disabled, source mounted read-only and no Docker socket.
"""
    files = {
        name: path.read_bytes().replace(b"\r\n", b"\n")
        for name, path in SOURCES.items()
    }
    files["README.md"] = readme.encode("utf-8")
    files["verification.json"] = (json.dumps(verification, indent=2, sort_keys=True) + "\n").encode()
    for name, data in files.items():
        if name.endswith(".py"):
            compile(data, name, "exec")
        if re.search(rb"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{40,}", data):
            raise ValueError("Unexpected private key/token material in diagnostic bundle")

    manifest = {
        "tag": "kh-ky032-r2-diagnostic-only-v1",
        "scope": "diagnostic-only",
        "installed_r2_revision": r2.REVISION,
        "application_or_api_changes": False,
        "live_database_migration": False,
        "live_service_mutation": False,
        "publicly_published": False,
        "contains_credentials": False,
        "contains_real_data": False,
        "files_sha256": {name: sha(data) for name, data in sorted(files.items())},
        "verification": verification,
    }
    metadata = (json.dumps(manifest, indent=2, sort_keys=True) + "\n").encode("utf-8")
    files["validation.json"] = metadata
    package = archive_bytes(files)

    OUTPUT.mkdir(parents=True, exist_ok=True)
    archive_path = OUTPUT / ARCHIVE
    archive_path.write_bytes(package)
    (OUTPUT / "validation.json").write_bytes(metadata)
    sums = (
        sha(package) + "  " + ARCHIVE + "\n"
        + sha(metadata) + "  validation.json\n"
    ).encode()
    (OUTPUT / "SHA256SUMS").write_bytes(sums)

    archive_sha = sha(package)
    remote_dir = "/var/tmp/ky032-r2diag-" + archive_sha[:10]
    commands = [
        "sha256sum /root/ky032r2diag.tgz",
        "echo '" + archive_sha + "  /root/ky032r2diag.tgz' | sha256sum -c - && test ! -e " + remote_dir
        + " && install -d -m 700 " + remote_dir
        + " && tar -xzf /root/ky032r2diag.tgz -C " + remote_dir
        + " && python3 " + remote_dir + "/diagnose-design-installer-r2.py",
    ]
    if any(len(command) > 400 for command in commands):
        raise ValueError("Prepared VNC command exceeds the owner limit")
    (OUTPUT / "run-commands.txt").write_text("\n\n".join(commands) + "\n", encoding="utf-8")

    # Re-open and verify the exact local archive before reporting it ready.
    with tarfile.open(archive_path, "r:gz") as archive:
        members = archive.getmembers()
        expected = files | {"validation.json": metadata}
        if len(members) != len(expected) or {item.name for item in members} != set(expected):
            raise ValueError("Diagnostic archive inventory differs")
        for item in members:
            content = archive.extractfile(item).read()
            if content != expected[item.name]:
                raise ValueError("Diagnostic archive file differs: " + item.name)

    with tempfile.TemporaryDirectory(prefix="r2-diagnostic-package-check-") as temporary:
        extracted = Path(temporary)
        with tarfile.open(archive_path, "r:gz") as archive:
            archive.extractall(extracted, filter="data")
        r2_copy = load("diagnostic_package_extract_check", extracted / "resume-design-0.21.0-r2.py")
        if r2_copy.REVISION != r2.REVISION:
            raise ValueError("Extracted verifier identity differs")

    print(json.dumps({
        "package": str(archive_path),
        "archive_bytes": len(package),
        "archive_sha256": archive_sha,
        "files": len(files),
        "unit_test_count": unit_count,
        "postgres_checks": len(postgres["checks"]),
        "linux_container_tests": "passed",
        "vnc_command_lengths": [len(command) for command in commands],
        "publication": "not authorized and not performed",
        "live_diagnostic": "not run",
    }, indent=2))


if __name__ == "__main__":
    main()
