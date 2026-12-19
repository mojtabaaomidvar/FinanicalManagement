"""Publish the checked PWA-only 0.38.0 refinement release; installation is reported separately."""
from __future__ import annotations

import importlib.util
import json
import subprocess
import sys
from pathlib import Path
from urllib.parse import quote

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("refinement_package", ROOT / "scripts/package-refinement-release.py")
package = importlib.util.module_from_spec(spec)
spec.loader.exec_module(package)
publisher = package.web.module("refinement_publish", "scripts/publish-management-analytics.py")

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
    if sys.argv[1:]:
        raise ValueError("Unsupported publication arguments")
    github = publisher.GitHub()
    api = "https://api.github.com/repos/" + REPOSITORY
    code, release = github.request("GET", api + "/releases/tags/" + TAG)
    if code == 404:
        verification = load(DIRECTORY / "verification.json")
        summary = (
            str(verification["frontend_passed"]) + " frontend tests, "
            + str(verification["copy_tests"]) + " copy-workbench tests, "
            + str(verification["copy_coverage"]) + " editable UI texts, "
            + str(verification["bottom_navigation"]["checks"]) + " bottom-navigation browser checks, "
            + str(verification["design_system_home"]["checks"]) + " Home design-system checks, "
            + str(verification["design_system_navigation"]["checks"]) + " navigation design-system checks, "
            + str(verification["update_dialog"]["checks"]) + " update-dialog checks, "
            + "6 layout-stability sections with zero shifts, "
            + str(verification["preview"]["checks"]) + " offline preview checks."
        )
        body = (
            "PWA-only KhanehYar 0.38.0 refinement release on the verified 0.37.1 baseline: KY-133 smaller bottom "
            "navigation, more top spacing for section content and stronger section-themed page backgrounds; KY-134 "
            "update-available dialog shown on every app open with update or later choice; and layout-stability fixes "
            "across dashboard, reports, accounts, calendar, tasks and sections. API source contract 0.20.0, "
            "management web 0.4.5, management source, accounts, TOTP, settings and database schema 0047_meal_images "
            "are unchanged; no database migration is executed.\n\n"
            "The installer verifies the completed 0.37.1 journal, protected state, baseline PWA/API/schema and "
            "management web, saves protected backups and verifies the database restore in a temporary database, "
            "stages and atomically swaps only the PWA, supports resume, and checks local/public PWA/API/management "
            "versions, hashes, health and public config. Publication is not installation.\n\n"
            "Desktop and real-phone test preview (disposable in-memory fixtures): " + preview["webPreviewUrl"] + "\n"
            "Build: " + preview["buildId"] + " | source commit: " + commit + "\n\n"
            "Verify install.sh against SHA256SUMS before running it. Automated checks: " + summary
        )
        code, release = github.request("POST", api + "/releases", payload={
            "tag_name": TAG, "target_commitish": commit,
            "name": "KhanehYar 0.38.0 | Navigation, update dialog and stability",
            "draft": True, "prerelease": False, "make_latest": "true", "body": body,
        })
        if code != 201:
            raise RuntimeError("Release creation failed with HTTP " + str(code))
    elif code != 200:
        raise RuntimeError("Release lookup failed with HTTP " + str(code))
    release_id = release["id"]
    for name in ASSETS:
        existing = next((asset for asset in release.get("assets", []) if asset["name"] == name), None)
        expected = sha((DIRECTORY / name).read_bytes())
        if existing:
            if existing.get("digest") != "sha256:" + expected:
                raise ValueError("An existing release asset differs; it was not overwritten")
            continue
        if not release.get("draft"):
            raise ValueError("Refusing to modify an already published release")
        code, asset = github.request("POST", release["upload_url"].split("{")[0] + "?name=" + quote(name), file=DIRECTORY / name)
        if code != 201 or asset.get("digest") != "sha256:" + expected:
            raise RuntimeError("Asset upload checksum verification failed: " + name)
    if release.get("draft"):
        code, release = github.request("PATCH", api + "/releases/" + str(release_id),
                                       payload={"draft": False, "prerelease": False, "make_latest": "true"})
        if code != 200:
            raise RuntimeError("Release publication failed")
    if release.get("draft") or release.get("prerelease"):
        raise RuntimeError("Published release must be final, not draft/prerelease")
    base = "https://github.com/" + REPOSITORY + "/releases/download/" + TAG + "/"
    for name in ASSETS:
        code, content = github.request("GET", base + quote(name), public=True, binary=True)
        if code != 200 or sha(content) != sha((DIRECTORY / name).read_bytes()):
            raise RuntimeError("Public asset verification failed: " + name)
    result = {
        "tag": TAG, "source_commit": commit, "url": release["html_url"],
        "installer_url": base + "install.sh",
        "installer_sha256": sha((DIRECTORY / "install.sh").read_bytes()),
        "archive_sha256": sha((DIRECTORY / package.ARCHIVE).read_bytes()),
        "preview_url": preview["webPreviewUrl"], "public_download_verified": True,
    }
    (DIRECTORY / "published.json").write_text(json.dumps(result, indent=2), encoding="utf-8")
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as error:
        print("Publication stopped: " + str(error), file=sys.stderr)
        raise SystemExit(1) from None
