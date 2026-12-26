"""Publish the checked PWA 0.43.0 and management web 0.7.0 release."""
from __future__ import annotations

import importlib.util
import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("reports_package", ROOT / "scripts/package-reports-release.py")
package = importlib.util.module_from_spec(spec)
spec.loader.exec_module(package)
publisher = package.web.module("reports_publish", "scripts/publish-management-analytics.py")

DIRECTORY = package.OUT
TAG = package.TAG
ASSETS = package.ASSETS
REPOSITORY = "mojtabaaomidvar/FinanicalManagement"
publisher.DIRECTORY = DIRECTORY
publisher.TAG = TAG
publisher.ASSETS = ASSETS
publisher.REPOSITORY = REPOSITORY
sha = package.sha
load = package.load


def verify():
    manifest = load(DIRECTORY / "validation.json")
    commit = subprocess.run(["git", "rev-parse", "HEAD"], capture_output=True, text=True, cwd=ROOT, check=True).stdout.strip()
    if (manifest.get("tag"), manifest.get("source_commit"), manifest.get("software_version"),
            manifest.get("management_version"), manifest.get("api_source_contract"),
            manifest.get("deployment_scope"), manifest.get("api_source_unchanged")) != (
            TAG, commit, package.VERSION, package.MANAGEMENT_VERSION, package.API_CONTRACT, "pwa-and-management-web", True):
        raise ValueError("Rebuild the package at the reviewed source commit")
    if package.git("status", "--porcelain").strip():
        raise ValueError("Commit the reviewed worktree before publication")
    import tarfile
    with tarfile.open(DIRECTORY / package.ARCHIVE, "r:gz") as archive:
        items = archive.getmembers()
        expected = manifest["files_sha256"] | {"validation.json": sha((DIRECTORY / "validation.json").read_bytes())}
        if len(items) != len(expected) or {m.name for m in items} != set(expected):
            raise ValueError("Archive allowlist differs")
        for item in items:
            if not item.isfile() or sha(archive.extractfile(item).read()) != expected[item.name]:
                raise ValueError("Archive checksum differs")
    for line in (DIRECTORY / "SHA256SUMS").read_text(encoding="utf-8").splitlines():
        expected_hash, name = line.split("  ", 1)
        if name not in ASSETS or sha((DIRECTORY / name).read_bytes()) != expected_hash:
            raise ValueError("Published checksum contract differs")
    if sha((DIRECTORY / package.ARCHIVE).read_bytes()) not in (DIRECTORY / "install.sh").read_text(encoding="utf-8"):
        raise ValueError("Bootstrap is not pinned to this archive")
    preview = load(DIRECTORY / "test-build.json")
    if preview.get("sourceCommit") != commit:
        raise ValueError("Preview does not belong to this source commit")
    return manifest, commit, preview


def main():
    manifest, commit, preview = verify()
    if sys.argv[1:] == ["--verify-only"]:
        print(json.dumps({"verified": True, "source_commit": commit,
                          "installer_sha256": sha((DIRECTORY / "install.sh").read_bytes())}))
        return
    if sys.argv[1:] != ["--draft"]:
        raise ValueError("Unsupported publication arguments")
    raise SystemExit('Use the checked split-asset transport after verification')

if __name__ == '__main__':
    main()
