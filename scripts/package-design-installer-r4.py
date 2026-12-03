"""Build only the reviewed selector successor; retain exact public r3 helper bytes."""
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
import sys
import tarfile
import tempfile
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / ".local-test/design-installer-r4"
PRIOR = ROOT.parents[2] / ".local-test/ky-032-installer-r3/source/.local-test/design-installer-r3"
BASE = "763d07942714557ae3629aca9d712176df3e10bf"
PRIOR_ARCHIVE_SHA = "bf021c32977169f4977135bde82b7c8e3501e1e6f0bd21c14a3694580c55c438"
TAG = "design-installer-v0.21.0-r4"
ARCHIVE = "design-installer-0.21.0-r4.tgz"
SCOPE = ("backend/deploy/resume-design-0.21.0-r4.py", "scripts/test-design-installer-r4.py",
         "scripts/test-design-installer-r4-linux.py", "scripts/package-design-installer-r4.py",
         "scripts/publish-design-installer-r4.py", "docs/deployment-design-installer-0.21.0-r4.md")
EVIDENCE = "docs/design-installer-r4-validation.json"


def sha(data):
    return hashlib.sha256(data).hexdigest()


def module(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


def source_hashes():
    return {name: sha((ROOT / name).read_bytes().replace(b"\r\n", b"\n")) for name in SCOPE}


def prior_files():
    published = json.loads((PRIOR / "published.json").read_bytes())
    archive_path = PRIOR / "design-installer-0.21.0-r3.tgz"
    if (published.get("source_commit") != BASE or not published.get("public_download_verified")
            or sha(archive_path.read_bytes()) != PRIOR_ARCHIVE_SHA):
        raise ValueError("Verified immutable r3 baseline is required")
    with tarfile.open(archive_path, "r:gz") as archive:
        files = {item.name: archive.extractfile(item).read() for item in archive.getmembers()}
    manifest = json.loads(files["validation.json"])
    if any(sha(files[name]) != digest for name, digest in manifest["files_sha256"].items()):
        raise ValueError("Pinned r3 archive inventory differs")
    return published, manifest, files


def record_evidence():
    linux_path = OUTPUT / "linux-tests.json"
    linux = json.loads(linux_path.read_bytes())
    if not linux.get("passed") or linux.get("skipped") or linux.get("exit_code") != 0:
        raise ValueError("Required Linux tests have not passed")
    for name, checksum in linux["source_sha256"].items():
        if sha((ROOT / name).read_bytes()) != checksum:
            raise ValueError("Source changed since Linux testing")
    _, _, files = prior_files()
    previous = json.loads(files["verification.json"])
    if not previous.get("postgres_tests", {}).get("passed"):
        raise ValueError("Inherited PostgreSQL verification is missing")
    scratch = Path(os.environ.get("LOCALAPPDATA", tempfile.gettempdir())) / "Temp/opencode"
    with tempfile.TemporaryDirectory(prefix="r4-payload-identity-", dir=scratch) as temporary:
        folder = Path(temporary)
        for name in ("resume-design-0.21.0-r1.py", "resume-design-0.21.0-r2.py", "resume-design-0.21.0-r3.py"):
            (folder / name).write_bytes(files[name])
        old_runtime = module("r4_compare_public_r3", folder / "resume-design-0.21.0-r3.py")
        successor = module("r4_compare_successor", ROOT / "backend/deploy/resume-design-0.21.0-r4.py")
        nb = folder / "notification"
        nb.mkdir()
        with tarfile.open(fileobj=io.BytesIO(files["pinned/notification-0.20.0.tgz"]), mode="r:gz") as archive:
            for name in ("validation.json", "notification-container.py"):
                (nb / name).write_bytes(archive.extractfile(name).read())
        adapter = files["design-schema-compatibility-r2.py"].decode().replace("\r\n", "\n")
        payloads = {}
        for mode, database in (("database", None), ("migrate", None),
                               ("migrate", "khaneyar_notification_restore_" + "a" * 16)):
            before = old_runtime.container_program(nb, adapter, mode, database)
            after = successor.runtime.container_program(nb, adapter, mode, database)
            if before != after:
                raise ValueError("Migration/verification payload changed from the tested public r3")
            payloads[mode + ("_temporary" if database else "_live")] = sha(after)
    evidence = {"tag": TAG, "passed": True, "source_base_commit": BASE, "source_sha256": source_hashes(),
                "recorded_at": datetime.now(timezone.utc).isoformat(),
                "linux_tests": {"passed": True, "tests": linux["tests"], "skipped": 0,
                                "report_sha256": sha(linux_path.read_bytes()), "image_id": linux["image_id"]},
                "postgres_tests": {"passed": True, "mode": "inherited_unchanged_r3_payload_not_rerun",
                                   "source_commit": BASE, "checks": previous["postgres_tests"]["checks"],
                                   "prior_report_sha256": previous["postgres_tests"]["report_sha256"]},
                "unchanged_public_helper_sha256": {name: sha(files[name]) for name in (
                    "resume-design-0.21.0-r1.py", "resume-design-0.21.0-r2.py", "resume-design-0.21.0-r3.py",
                    "design-schema-compatibility-r2.py")},
                "exact_r3_payload_identity_sha256": payloads,
                "limits": ["Docker/systemd transports are test doubles; no production installation ran.",
                           "Application/copy/build/physical-phone acceptance is inherited, not rerun or newly claimed."],
                "installed_on_server": False}
    (ROOT / EVIDENCE).write_text(json.dumps(evidence, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    print(json.dumps({"evidence_written": EVIDENCE, "linux_tests": linux["tests"], "postgres_rerun": False}))


def bootstrap(checksum):
    helper = module("r4_bootstrap_common", ROOT / "scripts/package-history-compact-release.py")
    helper.TAG, helper.ARCHIVE = TAG, ARCHIVE
    return helper.bootstrap(checksum).decode().replace("history-0.16.1", "design-installer-0.21.0-r4").replace(
        "upgrade-history-compact.py", "resume-design-0.21.0-r4.py").encode()


def main():
    if sys.argv[1:] == ["--record-evidence"]:
        return record_evidence()
    if sys.argv[1:]:
        raise ValueError("Unsupported package arguments")
    git = lambda *args: subprocess.check_output(["git", *args], cwd=ROOT)
    if git("status", "--porcelain").strip():
        raise ValueError("Commit the reviewed r4 source before packaging")
    commit = git("rev-parse", "HEAD").decode().strip()
    subprocess.run(["git", "merge-base", "--is-ancestor", BASE, commit], cwd=ROOT, check=True)
    if set(git("diff", "--name-only", BASE, "HEAD").decode().splitlines()) != set(SCOPE) | {EVIDENCE}:
        raise ValueError("R4 changed files exceed the selector/installer allowlist")
    evidence = json.loads((ROOT / EVIDENCE).read_bytes())
    if not evidence.get("passed") or evidence.get("source_sha256") != source_hashes():
        raise ValueError("Source-bound validation differs")
    if sha((OUTPUT / "linux-tests.json").read_bytes()) != evidence["linux_tests"]["report_sha256"]:
        raise ValueError("Linux report differs")
    _, previous, old_files = prior_files()
    files = {name: old_files[name] for name in (
        "resume-design-0.21.0-r1.py", "resume-design-0.21.0-r2.py", "resume-design-0.21.0-r3.py",
        "design-schema-compatibility-r2.py", "pinned/notification-0.20.0.tgz", "pinned/design-0.21.0.tgz")}
    files |= {"resume-design-0.21.0-r4.py": (ROOT / "backend/deploy/resume-design-0.21.0-r4.py").read_bytes(),
              "verification.json": (ROOT / EVIDENCE).read_bytes(),
              "release-notes.md": (ROOT / "docs/deployment-design-installer-0.21.0-r4.md").read_bytes()}
    manifest = {key: previous[key] for key in (
        "software_version", "management_version", "official_source_commit", "api_source_contract", "database_revision",
        "official_archive_sha256", "official_manifest_sha256", "container", "pwa_sha256", "web_sha256",
        "approved_preview_build", "temporary_copy_overlay_sha256")}
    manifest |= {"tag": TAG, "source_commit": commit, "release_role": "installer-only-revision",
                 "prior_installer_archive_sha256": PRIOR_ARCHIVE_SHA, "runtime_bytes_unchanged": True,
                 "report_selection": "protected_full_content_contract_without_fixed_timestamp",
                 "files_sha256": {name: sha(data) for name, data in files.items()},
                 "contains_credentials": False, "contains_real_data": False, "installed_on_server": False}
    metadata = (json.dumps(manifest, indent=2, sort_keys=True) + "\n").encode()
    files["validation.json"] = metadata
    previews = {}
    build_bytes = (PRIOR / "test-build.json").read_bytes()
    build = json.loads(build_bytes)
    if build.get("build_id") != "KY032-v0.21.0-4e2e4a2d84d2":
        raise ValueError("Approved preview build changed")
    for name, expected in build["files"].items():
        data = (PRIOR / name).read_bytes()
        if sha(data) != expected["sha256"] or len(data) != expected["bytes"]:
            raise ValueError("Approved owner preview changed")
        previews[name] = data
    private_values = module("r4_private_scan", ROOT / "scripts/package-management-analytics.py").secret_values()
    for name, data in (files | previews).items():
        if name.endswith(".py"):
            compile(data, name, "exec")
        if any(value in data for value in private_values) or re.search(
                rb"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{40,}", data):
            raise ValueError("Private material in release package")
    buffer = io.BytesIO()
    with gzip.GzipFile(fileobj=buffer, mode="wb", mtime=0) as compressed, tarfile.open(fileobj=compressed, mode="w") as archive:
        for name, data in sorted(files.items()):
            item = tarfile.TarInfo(name)
            item.size, item.mode, item.mtime = len(data), 0o644, 0
            archive.addfile(item, io.BytesIO(data))
    archive_bytes = buffer.getvalue()
    assets = {ARCHIVE: archive_bytes, "validation.json": metadata, "install.sh": bootstrap(sha(archive_bytes)),
              **previews, "test-build.json": build_bytes, "verification.json": files["verification.json"]}
    assets["SHA256SUMS"] = "".join(sha(data) + "  " + name + "\n" for name, data in assets.items()).encode()
    if (OUTPUT / "published.json").exists() and any(
            not (OUTPUT / name).is_file() or (OUTPUT / name).read_bytes() != data for name, data in assets.items()):
        raise ValueError("Published r4 assets are immutable")
    OUTPUT.mkdir(parents=True, exist_ok=True)
    for name, data in assets.items():
        (OUTPUT / name).write_bytes(data)
    repair = module("r4_packaged_verifier", ROOT / "backend/deploy/resume-design-0.21.0-r4.py")
    scratch = Path(os.environ.get("LOCALAPPDATA", tempfile.gettempdir())) / "Temp/opencode"
    with tempfile.TemporaryDirectory(prefix="r4-package-", dir=scratch) as temporary:
        for name, data in files.items():
            path = Path(temporary) / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)
        repair.runtime.verify_bundle(Path(temporary))
    bash = str(Path(shutil.which("git")).resolve().parent.parent / "bin/bash.exe")
    subprocess.run([bash, "-n", str(OUTPUT / "install.sh")], check=True)
    base = "https://github.com/mojtabaaomidvar/FinanicalManagement/releases/download/" + TAG + "/"
    commands = ["curl -4fL --proto '=https' --proto-redir '=https' " + base + "install.sh -o /root/ky021r4.sh",
                "echo '" + sha(assets["install.sh"]) + "  /root/ky021r4.sh' | sha256sum -c - && bash /root/ky021r4.sh"]
    if any(len(command) > 400 for command in commands):
        raise ValueError("VNC command exceeds 400 characters")
    (OUTPUT / "install-commands.txt").write_text("\n\n".join(commands) + "\n", encoding="utf-8")
    print(json.dumps({"tag": TAG, "source_commit": commit, "archive_sha256": sha(archive_bytes),
                      "installer_sha256": sha(assets["install.sh"]), "command_lengths": [len(c) for c in commands],
                      "assets": len(assets)}, indent=2))


if __name__ == "__main__":
    main()
