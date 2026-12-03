"""Publish the explicitly authorized, immutable diagnostic bundle without installing it."""
from __future__ import annotations

import hashlib
import importlib.util
import json
import re
import subprocess
import sys
import tarfile
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import quote

ROOT = Path(__file__).resolve().parents[1]
DIRECTORY = ROOT / ".local-test/design-installer-r2-diagnostic"
TAG = "kh-ky032-r2-diagnostic-only-v1"
ARCHIVE = "khaneyar-r2-diagnostic-0.21.0.tgz"
ARCHIVE_SHA = "9396c229c55af6cb4479228e7762ad89838e18eecf5d51edf30cf5a810dd9360"
OFFICIAL_SOURCE = "0698756a46eeb8714c972f2b824ef2988f8aa6ca"
ASSETS = (ARCHIVE, "validation.json", "SHA256SUMS")
SOURCE_MAP = {
    "diagnose-design-installer-r2.py": "backend/deploy/diagnose-design-installer-r2.py",
    "resume-design-0.21.0-r1.py": "backend/deploy/resume-design-0.21.0-r1.py",
    "resume-design-0.21.0-r2.py": "backend/deploy/resume-design-0.21.0-r2.py",
}


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def git(*args: str) -> bytes:
    return subprocess.check_output(["git", *args], cwd=ROOT, stderr=subprocess.PIPE)


def verify() -> dict:
    if git("status", "--porcelain").strip():
        raise ValueError("Publish only from the clean committed diagnostic source")
    commit = git("rev-parse", "HEAD").decode().strip()
    git("merge-base", "--is-ancestor", OFFICIAL_SOURCE, commit)
    metadata = (DIRECTORY / "validation.json").read_bytes()
    manifest = json.loads(metadata)
    archive = DIRECTORY / ARCHIVE
    if sha(archive.read_bytes()) != ARCHIVE_SHA or archive.stat().st_size != 15256:
        raise ValueError("The approved diagnostic archive changed; preserve it and stop")
    if (manifest.get("tag"), manifest.get("scope"), manifest.get("installed_r2_revision")) != (
            TAG, "diagnostic-only", "design-installer-v0.21.0-r2"):
        raise ValueError("Diagnostic bundle identity differs")
    for name in ("application_or_api_changes", "live_database_migration", "live_service_mutation",
                 "contains_credentials", "contains_real_data", "publicly_published"):
        if manifest.get(name) is not False:
            raise ValueError("Diagnostic preparation contract differs")
    expected = manifest["files_sha256"] | {"validation.json": sha(metadata)}
    allowed = set(SOURCE_MAP) | {"README.md", "verification.json", "validation.json"}
    if set(expected) != allowed:
        raise ValueError("Diagnostic inventory differs")
    with tarfile.open(archive, "r:gz") as package:
        members = package.getmembers()
        if len(members) != len(expected) or {item.name for item in members} != allowed:
            raise ValueError("Diagnostic archive inventory differs")
        contents = {}
        for item in members:
            if not item.isfile() or item.name not in allowed:
                raise ValueError("Non-regular or unexpected diagnostic archive member")
            content = package.extractfile(item).read()
            if sha(content) != expected[item.name]:
                raise ValueError("Diagnostic archive member checksum differs")
            if re.search(rb"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{40,}", content):
                raise ValueError("Unexpected credential material in diagnostic archive")
            contents[item.name] = content
    source_hashes = {}
    for name, relative in SOURCE_MAP.items():
        committed = git("show", commit + ":" + relative).replace(b"\r\n", b"\n")
        if committed != contents[name]:
            raise ValueError("Diagnostic archive does not match committed source")
        compile(committed, relative, "exec")
        source_hashes[relative] = sha(committed)
    linux = manifest["verification"]["linux_container_tests"]
    if (linux.get("passed") is not True or linux.get("tests") != 12 or linux.get("skipped") != 0
            or linux.get("network_disabled") is not True
            or linux.get("source_bind_mount_read_only") is not True
            or linux.get("docker_socket_mounted") is not False
            or linux.get("image_id") != "sha256:f6906c3114e504fd1a218fcf028d7a0e46851118403a438b63956de6ea7c4331"):
        raise ValueError("Pinned diagnostic Linux verification differs")
    for relative, checksum in linux["tested_source_sha256"].items():
        if sha((ROOT / relative).read_bytes()) != checksum:
            raise ValueError("Diagnostic tested source changed")
    postgres = manifest["verification"]["postgres_tests"]
    if (postgres.get("passed") is not True or postgres.get("disposable_cluster_only") is not True
            or len(postgres.get("checks", [])) != 5
            or manifest["verification"].get("temporary_postgres_cluster_cleanup_exit_code") != 0):
        raise ValueError("Disposable diagnostic PostgreSQL verification differs")
    sums = dict(line.split("  ", 1)[::-1]
                for line in (DIRECTORY / "SHA256SUMS").read_text().splitlines())
    if set(sums) != {ARCHIVE, "validation.json"} or any(
            sha((DIRECTORY / name).read_bytes()) != checksum for name, checksum in sums.items()):
        raise ValueError("Diagnostic checksum file differs")
    return {"source_commit": commit, "official_r2_source_commit": OFFICIAL_SOURCE,
            "archive_sha256": ARCHIVE_SHA, "normalized_source_sha256": source_hashes}


def main() -> None:
    evidence = verify()
    if sys.argv[1:] == ["--verify-only"]:
        print(json.dumps({"verified": True, **evidence}, indent=2))
        return
    if sys.argv[1:] != ["--publish-authorized-diagnostic-only"]:
        raise ValueError("Explicit diagnostic-only publication argument required")
    spec = importlib.util.spec_from_file_location("diagnostic_publication_common", ROOT / "scripts/publish-management-analytics.py")
    common = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(common)
    common.DIRECTORY = DIRECTORY
    github = common.GitHub()
    api = "https://api.github.com/repos/" + common.REPOSITORY
    latest_code, latest_before = github.request("GET", api + "/releases/latest")
    if latest_code != 200:
        raise RuntimeError("Cannot establish the current latest application release")
    code, release = github.request("GET", api + "/releases/tags/" + TAG)
    if code == 404:
        notes = (ROOT / "docs/deployment-design-installer-r2-diagnostic.md").read_text(encoding="utf-8")
        code, release = github.request("POST", api + "/releases", payload={
            "tag_name": TAG, "target_commitish": evidence["source_commit"],
            "name": "KY-032 r2 diagnostic only — temporary backup rehearsal",
            "draft": True, "prerelease": False, "make_latest": "false", "body": notes,
        })
        if code != 201:
            raise RuntimeError("Diagnostic release creation failed: HTTP " + str(code))
    elif code != 200:
        raise RuntimeError("Diagnostic release lookup failed: HTTP " + str(code))
    if release.get("target_commitish") != evidence["source_commit"] or release.get("prerelease"):
        raise ValueError("Existing diagnostic release differs; preserve it unchanged")
    for name in ASSETS:
        expected = sha((DIRECTORY / name).read_bytes())
        existing = next((asset for asset in release.get("assets", []) if asset["name"] == name), None)
        if existing:
            if existing.get("digest") != "sha256:" + expected:
                raise ValueError("Existing diagnostic asset differs; it was not overwritten")
            continue
        if not release.get("draft"):
            raise ValueError("Published diagnostic release is immutable; asset not added")
        code, asset = github.request("POST", release["upload_url"].split("{")[0] + "?name=" + quote(name),
                                     file=DIRECTORY / name)
        if code != 201 or asset.get("digest") != "sha256:" + expected:
            raise RuntimeError("Diagnostic asset upload verification failed: " + name)
        print("UPLOADED " + name, flush=True)
    if release.get("draft"):
        code, release = github.request("PATCH", api + "/releases/" + str(release["id"]),
                                       payload={"draft": False, "prerelease": False, "make_latest": "false"})
        if code != 200:
            raise RuntimeError("Diagnostic publication failed: HTTP " + str(code))
    if release.get("draft") or release.get("prerelease"):
        raise ValueError("Diagnostic release is not official and public")
    base = "https://github.com/" + common.REPOSITORY + "/releases/download/" + TAG + "/"

    def check_asset(name: str) -> dict:
        code, content = github.request("GET", base + quote(name), public=True, binary=True)
        expected = sha((DIRECTORY / name).read_bytes())
        if code != 200 or sha(content) != expected:
            raise RuntimeError("Public diagnostic bytes differ: " + name)
        return {"name": name, "bytes": len(content), "sha256": expected}

    with ThreadPoolExecutor(max_workers=3) as pool:
        assets = list(pool.map(check_asset, ASSETS))
    code, latest_after = github.request("GET", api + "/releases/latest")
    if code != 200 or latest_after.get("id") != latest_before.get("id"):
        raise RuntimeError("Latest application release changed; inspect before reporting completion")
    result = {"tag": TAG, **evidence, "published_at": release["published_at"],
              "verified_at": datetime.now(timezone.utc).isoformat(), "url": release["html_url"],
              "assets": assets, "public_download_verified": True,
              "latest_application_release_unchanged": latest_after["tag_name"],
              "release_role": "diagnostic-only", "live_diagnostic_executed": False,
              "installed_on_server": False}
    (DIRECTORY / "published.json").write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(result, indent=2), flush=True)


if __name__ == "__main__":
    main()
