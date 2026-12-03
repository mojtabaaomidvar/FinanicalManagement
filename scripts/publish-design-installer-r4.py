"""Publish only the immutable r4 installer successor and verify every public byte."""
import importlib.util
import json
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import quote

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("r4_publication_shared", ROOT / "scripts/publish-management-analytics.py")
common = importlib.util.module_from_spec(spec)
spec.loader.exec_module(common)
common.TAG = "design-installer-v0.21.0-r4"
common.DIRECTORY = ROOT / ".local-test/design-installer-r4"
common.ASSETS = ("design-installer-0.21.0-r4.tgz", "validation.json", "install.sh", "khaneyar-0.21.0-test.html",
                 "khaneyar-management-0.4.4-test.html", "test-build.json", "verification.json", "SHA256SUMS")


def main():
    manifest, commit = common.verify()
    if subprocess.check_output(["git", "status", "--porcelain"], cwd=ROOT).strip():
        raise ValueError("Publish only the clean source bound to this package")
    if manifest.get("release_role") != "installer-only-revision":
        raise ValueError("Only an installer revision may be published")
    if sys.argv[1:] == ["--verify-only"]:
        print(json.dumps({"verified": True, "source_commit": commit}))
        return
    if sys.argv[1:]:
        raise ValueError("Unsupported publication arguments")
    github = common.GitHub()
    api = "https://api.github.com/repos/" + common.REPOSITORY
    code, latest = github.request("GET", api + "/releases/latest")
    if code != 200 or latest.get("tag_name") != "v0.21.0":
        raise ValueError("Application release baseline changed")
    code, release = github.request("GET", api + "/releases/tags/" + common.TAG)
    if code == 404:
        code, release = github.request("POST", api + "/releases", payload={
            "tag_name": common.TAG, "target_commitish": commit,
            "name": "KhanehYar 0.21.0 installer r4 — validated rehearsal report selection",
            "draft": True, "prerelease": False, "make_latest": "false",
            "body": (ROOT / "docs/deployment-design-installer-0.21.0-r4.md").read_text(encoding="utf-8")})
        if code != 201:
            raise RuntimeError("Release creation failed: HTTP " + str(code))
    elif code != 200:
        raise RuntimeError("Release lookup failed: HTTP " + str(code))
    if release.get("target_commitish") != commit or release.get("prerelease"):
        raise ValueError("Existing release differs and will not be modified")
    for name in common.ASSETS:
        checksum = common.sha((common.DIRECTORY / name).read_bytes())
        existing = next((a for a in release.get("assets", []) if a["name"] == name), None)
        if existing:
            if existing.get("digest") != "sha256:" + checksum:
                raise ValueError("Existing asset differs and will not be overwritten")
            continue
        if not release.get("draft"):
            raise ValueError("Published releases are immutable")
        code, asset = github.request("POST", release["upload_url"].split("{")[0] + "?name=" + quote(name),
                                     file=common.DIRECTORY / name)
        if code != 201 or asset.get("digest") != "sha256:" + checksum:
            raise RuntimeError("Asset upload failed: " + name)
        print("UPLOADED " + name, flush=True)
    if release.get("draft"):
        code, release = github.request("PATCH", api + "/releases/" + str(release["id"]), payload={
            "draft": False, "prerelease": False, "make_latest": "false"})
        if code != 200:
            raise RuntimeError("Release publication failed")
    if release.get("draft") or release.get("prerelease"):
        raise ValueError("Release is not official and public")
    base = "https://github.com/" + common.REPOSITORY + "/releases/download/" + common.TAG + "/"
    def verify(name):
        code, data = github.request("GET", base + quote(name), public=True, binary=True)
        expected = common.sha((common.DIRECTORY / name).read_bytes())
        if code != 200 or common.sha(data) != expected:
            raise RuntimeError("Public bytes differ: " + name)
        print("VERIFIED " + name, flush=True)
        return {"name": name, "bytes": len(data), "sha256": expected}
    with ThreadPoolExecutor(max_workers=4) as pool:
        assets = list(pool.map(verify, common.ASSETS))
    code, current = github.request("GET", api + "/releases/latest")
    if code != 200 or current.get("id") != latest.get("id"):
        raise ValueError("Latest application release changed during publication")
    result = {"tag": common.TAG, "source_commit": commit, "url": release["html_url"],
              "published_at": release["published_at"], "verified_at": datetime.now(timezone.utc).isoformat(),
              "installer_sha256": common.sha((common.DIRECTORY / "install.sh").read_bytes()),
              "archive_sha256": common.sha((common.DIRECTORY / common.ASSETS[0]).read_bytes()),
              "public_download_verified": True, "assets": assets, "latest_application_release": current["tag_name"],
              "installed_on_server": False}
    (common.DIRECTORY / "published.json").write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(result, indent=2), flush=True)


if __name__ == "__main__":
    main()
