"""Package a source-bound installer revision using unchanged official release bytes."""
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
MAIN = ROOT.parents[2]
OUTPUT = ROOT / ".local-test/design-installer-r3"
PRIOR = MAIN / ".local-test/ky-032-installer-r2/source/.local-test/design-installer-r2"
PINS_DIR = MAIN / ".local-test/ky-032-installer-r1/source/.local-test/design-installer-r1/pinned"
TAG = "design-installer-v0.21.0-r3"
ARCHIVE = "design-installer-0.21.0-r3.tgz"
BASE = "0f52fe9b8812d8fcee28af0cce52c9b8a4715ab0"
SCOPE = (
    "backend/deploy/resume-design-0.21.0-r3.py", "scripts/test-design-installer-r3.py",
    "scripts/test-design-installer-r3-postgres.py", "scripts/test-design-installer-r3-linux.py",
    "scripts/package-design-installer-r3.py", "scripts/publish-design-installer-r3.py",
    "scripts/finalize-design-installer-r3-evidence.py", "docs/deployment-design-installer-0.21.0-r3.md",
)
EVIDENCE = "docs/design-installer-r3-validation.json"


def sha(data):
    return hashlib.sha256(data).hexdigest()


def module(name, relative):
    spec = importlib.util.spec_from_file_location(name, ROOT / relative)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


def source_hashes():
    return {name: sha((ROOT / name).read_bytes().replace(b"\r\n", b"\n")) for name in SCOPE}


def bootstrap(checksum):
    helper = module("r3_bootstrap_common", "scripts/package-history-compact-release.py")
    helper.TAG, helper.ARCHIVE = TAG, ARCHIVE
    return helper.bootstrap(checksum).decode().replace("history-0.16.1", "design-installer-0.21.0-r3").replace(
        "upgrade-history-compact.py", "resume-design-0.21.0-r3.py").encode()


def main():
    git = lambda *args: subprocess.check_output(["git", *args], cwd=ROOT)
    if git("status", "--porcelain").strip():
        raise ValueError("Commit the reviewed source before packaging")
    commit = git("rev-parse", "HEAD").decode().strip()
    subprocess.run(["git", "merge-base", "--is-ancestor", BASE, commit], cwd=ROOT, check=True)
    if set(git("diff", "--name-only", BASE, "HEAD").decode().splitlines()) != set(SCOPE) | {EVIDENCE}:
        raise ValueError("R3 changes exceed the reviewed installer-only scope")
    evidence = json.loads((ROOT / EVIDENCE).read_bytes())
    if (not evidence.get("passed") or evidence.get("source_base_commit") != BASE
            or evidence.get("source_sha256") != source_hashes()):
        raise ValueError("R3 validation source binding differs")
    linux_path = OUTPUT / "linux-tests.json"
    postgres_path = Path(os.environ.get("LOCALAPPDATA", tempfile.gettempdir())) / "Temp/opencode/design-r3-postgres-report.json"
    for name, path in (("linux_tests", linux_path), ("postgres_tests", postgres_path)):
        if not evidence[name].get("passed") or sha(path.read_bytes()) != evidence[name]["report_sha256"]:
            raise ValueError("R3 test evidence differs")
    repair = module("r3_package_repair", "backend/deploy/resume-design-0.21.0-r3.py")
    prior = json.loads((PRIOR / "published.json").read_bytes())
    if not prior.get("public_download_verified") or sha((PRIOR / "validation.json").read_bytes()) != repair.R2_MANIFEST:
        raise ValueError("Verified prior release evidence is required")
    previous_manifest = json.loads((PRIOR / "validation.json").read_bytes())
    files = {name: (ROOT / "backend/deploy" / name).read_bytes() for name in (
        "resume-design-0.21.0-r1.py", "resume-design-0.21.0-r2.py", "resume-design-0.21.0-r3.py",
        "design-schema-compatibility-r2.py")}
    files |= {"verification.json": (ROOT / EVIDENCE).read_bytes(),
              "release-notes.md": (ROOT / "docs/deployment-design-installer-0.21.0-r3.md").read_bytes()}
    for name, pin in repair.PINS.items():
        data = (PINS_DIR / name).read_bytes()
        if sha(data) != pin:
            raise ValueError("Official archive changed")
        files["pinned/" + name] = data
    build = json.loads((PRIOR / "test-build.json").read_bytes())
    if (build["source_commit"], build["build_id"]) != (
            "4e2e4a2d84d27740268d88472633cfc7d87e826d", "KY032-v0.21.0-4e2e4a2d84d2"):
        raise ValueError("Approved application candidate identity changed")
    previews = {}
    for name, expected in build["files"].items():
        data = (PRIOR / name).read_bytes()
        if sha(data) != expected["sha256"] or len(data) != expected["bytes"]:
            raise ValueError("Approved owner preview changed")
        previews[name] = data
    manifest = {key: previous_manifest[key] for key in (
        "software_version", "management_version", "official_source_commit", "api_source_contract",
        "database_revision", "container", "pwa_sha256", "web_sha256", "approved_preview_build")}
    manifest |= {"tag": TAG, "source_commit": commit, "release_role": "installer-only-revision",
                 "official_archive_sha256": repair.PINS, "official_manifest_sha256": repair.MANIFESTS,
                 "previous_recovery_manifest_sha256": repair.R2_MANIFEST,
                 "temporary_copy_overlay_sha256": repair.OVERLAY_SHA,
                 "files_sha256": {name: sha(data) for name, data in files.items()},
                 "runtime_bytes_unchanged": True, "contains_credentials": False,
                 "contains_real_data": False, "installed_on_server": False}
    metadata = (json.dumps(manifest, indent=2, sort_keys=True) + "\n").encode()
    files["validation.json"] = metadata
    private_values = module("r3_private_scan", "scripts/package-management-analytics.py").secret_values()
    for name, data in (files | previews).items():
        if name.endswith(".py"):
            compile(data, name, "exec")
        if any(value in data for value in private_values) or re.search(
                rb"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{40,}", data):
            raise ValueError("Private runtime material in release package")
    output = io.BytesIO()
    with gzip.GzipFile(fileobj=output, mode="wb", mtime=0) as compressed, tarfile.open(fileobj=compressed, mode="w") as archive:
        for name, data in sorted(files.items()):
            item = tarfile.TarInfo(name)
            item.size, item.mode, item.mtime = len(data), 0o644, 0
            archive.addfile(item, io.BytesIO(data))
    archive_bytes = output.getvalue()
    assets = {ARCHIVE: archive_bytes, "validation.json": metadata, "install.sh": bootstrap(sha(archive_bytes)),
              **previews, "test-build.json": (PRIOR / "test-build.json").read_bytes(),
              "verification.json": files["verification.json"]}
    assets["SHA256SUMS"] = "".join(sha(data) + "  " + name + "\n" for name, data in assets.items()).encode()
    if (OUTPUT / "published.json").exists() and any(
            not (OUTPUT / name).is_file() or (OUTPUT / name).read_bytes() != data for name, data in assets.items()):
        raise ValueError("Published r3 assets are immutable")
    OUTPUT.mkdir(parents=True, exist_ok=True)
    for name, data in assets.items():
        (OUTPUT / name).write_bytes(data)
    temp_root = Path(os.environ.get("LOCALAPPDATA", tempfile.gettempdir())) / "Temp/opencode"
    with tempfile.TemporaryDirectory(prefix="r3-package-check-", dir=temp_root) as temporary:
        with tarfile.open(OUTPUT / ARCHIVE, "r:gz") as archive:
            for item in archive.getmembers():
                path = Path(temporary) / item.name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(archive.extractfile(item).read())
        repair.verify_bundle(Path(temporary))
    bash = str(Path(shutil.which("git")).resolve().parent.parent / "bin/bash.exe")
    subprocess.run([bash, "-n", str(OUTPUT / "install.sh")], check=True)
    base = "https://github.com/mojtabaaomidvar/FinanicalManagement/releases/download/" + TAG + "/"
    commands = ["curl -4fL --proto '=https' --proto-redir '=https' " + base + "install.sh -o /root/ky021r3.sh",
                "echo '" + sha(assets["install.sh"]) + "  /root/ky021r3.sh' | sha256sum -c - && bash /root/ky021r3.sh"]
    if any(len(command) > 400 for command in commands):
        raise ValueError("VNC command exceeds 400 characters")
    (OUTPUT / "install-commands.txt").write_text("\n\n".join(commands) + "\n", encoding="utf-8")
    print(json.dumps({"tag": TAG, "source_commit": commit, "archive_sha256": sha(archive_bytes),
                      "installer_sha256": sha(assets["install.sh"]), "command_lengths": [len(c) for c in commands],
                      "assets": {name: {"bytes": len(data), "sha256": sha(data)} for name, data in assets.items()}}, indent=2))


if __name__ == "__main__":
    main()
