"""Verify the exact public 0.17.0 source package retained by 0.18.0."""
from __future__ import annotations

import hashlib
import json
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / ".local-test/wallet-layout-release/lineage/checks.json"
REPOSITORY = "mojtabaaomidvar/FinanicalManagement"
TAG = "v0.17.0"
SOURCE_COMMIT = "c5d07268e1af6bcc74e6edb18949610b63a99c4a"
BASELINE_COMMIT = "b794b15ed29dd86a2d5d77830bf1917016508127"
REQUIRED_ASSETS = ("quick-add-0.17.0.tgz", "validation.json", "install.sh", "SHA256SUMS")


def fetch(url: str, *, json_response: bool = False) -> bytes:
    command = [
        "curl.exe", "-4fsSL", "--proto", "=https", "--proto-redir", "=https",
        "--retry", "2", "--connect-timeout", "15", "--max-time", "90",
        "--header", "Cache-Control: no-cache",
    ]
    if json_response:
        command += ["--header", "Accept: application/vnd.github+json"]
    command.append(url)
    result = subprocess.run(command, capture_output=True, timeout=200, check=False)
    if result.returncode:
        raise ValueError("Pinned public lineage download failed: " + url)
    return result.stdout


def sha(value: bytes) -> str:
    return hashlib.sha256(value).hexdigest()


def main() -> None:
    api_url = "https://api.github.com/repos/" + REPOSITORY + "/releases/tags/" + TAG
    release = json.loads(fetch(api_url, json_response=True))
    if (release.get("tag_name"), release.get("target_commitish"), release.get("draft"),
            release.get("prerelease")) != (TAG, SOURCE_COMMIT, False, False):
        raise ValueError("Official quick-add release metadata differs from its pinned tag")

    assets = {asset["name"]: asset for asset in release.get("assets", [])}
    if set(REQUIRED_ASSETS) - set(assets):
        raise ValueError("Official quick-add release is missing a required asset")
    contents: dict[str, bytes] = {}
    hashes: dict[str, str] = {}
    for name in REQUIRED_ASSETS:
        asset = assets[name]
        expected_url = f"https://github.com/{REPOSITORY}/releases/download/{TAG}/{name}"
        if asset.get("browser_download_url") != expected_url or asset.get("state") != "uploaded":
            raise ValueError("Unexpected public asset location or state: " + name)
        value = fetch(expected_url)
        digest = sha(value)
        if asset.get("digest") != "sha256:" + digest or asset.get("size") != len(value):
            raise ValueError("Public asset bytes differ from release metadata: " + name)
        contents[name] = value
        hashes[name] = digest

    sums: dict[str, str] = {}
    for raw in contents["SHA256SUMS"].decode("ascii").splitlines():
        match = re.fullmatch(r"([0-9a-f]{64})  ([A-Za-z0-9._-]+)", raw)
        if not match:
            raise ValueError("Malformed public SHA256SUMS")
        sums[match.group(2)] = match.group(1)
    if any(sums.get(name) != hashes[name] for name in REQUIRED_ASSETS if name != "SHA256SUMS"):
        raise ValueError("Official quick-add SHA256SUMS differs from downloaded assets")

    manifest = json.loads(contents["validation.json"])
    expected = ("0.17.0", SOURCE_COMMIT, "v0.16.0", BASELINE_COMMIT)
    actual = (manifest.get("software_version"), manifest.get("source_commit"),
              manifest.get("baseline_tag"), manifest.get("baseline_commit"))
    if actual != expected or manifest.get("tag") != TAG:
        raise ValueError("Official quick-add validation manifest has unexpected lineage")
    if manifest.get("installed_on_server") is not False:
        raise ValueError("Quick-add package metadata must not claim server installation")

    report = {
        "passed": True,
        "tag": TAG,
        "source_commit": SOURCE_COMMIT,
        "baseline_tag": "v0.16.0",
        "baseline_commit": BASELINE_COMMIT,
        "release_url": release["html_url"],
        "archive_manifests_match_pinned_public_metadata": True,
        "sha256sums_verified": True,
        "asset_sha256": hashes,
    }
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
