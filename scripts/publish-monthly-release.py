"""Publish the checked PWA-only 0.40.0 release; installation is reported separately."""
from __future__ import annotations

import importlib.util
import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("monthly_package", ROOT / "scripts/package-monthly-release.py")
package = importlib.util.module_from_spec(spec)
spec.loader.exec_module(package)
publisher = package.web.module("monthly_publish", "scripts/publish-management-analytics.py")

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
            TAG, commit, package.VERSION, package.MANAGEMENT_VERSION, package.API_CONTRACT, "pwa-only", True):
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
    github = publisher.GitHub()
    api = "https://api.github.com/repos/" + REPOSITORY
    code, release = github.request("GET", api + "/releases/tags/" + TAG)
    if code == 404:
        verification = load(DIRECTORY / "verification.json")
        body = (
            "KY-008: monthly Jalali transactions, family member filter, compact cards and a sticky filtered summary. "
            "PWA-only update from completed 0.39.0. API 0.21.0, database 0048_transaction_allocations and "
            "management 0.4.5 are unchanged. No database migration.\n\n"
            f"{verification['frontend_passed']} web tests, {verification['copy_tests']} copy tests, "
            f"{verification['copy_coverage']} editable texts. Monthly and asset report browser checks passed.\n\n"
            "Preview (in-memory data): " + preview["webPreviewUrl"] + "\nBuild: " + preview["buildId"] +
            " | source: " + commit + "\nVerify the installer checksum before running as root."
        )
        code, release = github.request("POST", api + "/releases", payload={
            "tag_name": TAG, "target_commitish": commit,
            "name": "KhanehYar 0.40.0 | Monthly transactions",
            "draft": True, "prerelease": False, "make_latest": "true", "body": body,
        })
        if code != 201:
            raise RuntimeError("Release creation failed with HTTP " + str(code))
    elif code != 200:
        raise RuntimeError("Release lookup failed with HTTP " + str(code))
    if (release["tag_name"], release["target_commitish"], release["prerelease"]) != (TAG, commit, False):
        raise ValueError('Release target differs')
    return release['id']


if __name__ == "__main__":
    try:
        result = main()
        if result is not None:
            print(result)
    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as error:
        print("Publication stopped: " + str(error), file=sys.stderr)
        raise SystemExit(1) from None
