"""Publish an immutable installer revision without changing the latest application release."""
import importlib.util
import json
import subprocess
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from pathlib import Path
from urllib.parse import quote

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("repair_publication_common", ROOT / "scripts/publish-management-analytics.py")
common = importlib.util.module_from_spec(spec)
spec.loader.exec_module(common)
common.DIRECTORY = ROOT / ".local-test/design-installer-r1"
common.TAG = "design-installer-v0.21.0-r1"
common.ASSETS = ("design-installer-0.21.0-r1.tgz", "validation.json", "install.sh", "khaneyar-0.21.0-test.html",
                 "khaneyar-management-0.4.4-test.html", "test-build.json", "verification.json", "SHA256SUMS")


def main():
    _manifest, commit = common.verify()
    if subprocess.check_output(["git", "status", "--porcelain"], cwd=ROOT).strip():
        raise ValueError("Use clean committed repair source")
    github = common.GitHub()
    api = "https://api.github.com/repos/" + common.REPOSITORY
    code, release = github.request("GET", api + "/releases/tags/" + common.TAG)
    if code == 404:
        code, release = github.request("POST", api + "/releases", payload={
            "tag_name": common.TAG, "target_commitish": commit, "name": "KhanehYar 0.21.0 installer r1 — canonical Linux release locks",
            "draft": True, "prerelease": False, "make_latest": "false",
            "body": (ROOT / "docs/deployment-design-installer-0.21.0-r1.md").read_text(encoding="utf-8")})
        if code != 201:
            raise RuntimeError("Revision creation failed: HTTP " + str(code))
    elif code != 200:
        raise RuntimeError("Revision lookup failed: HTTP " + str(code))
    if release.get("target_commitish") != commit:
        raise ValueError("An existing revision has another source; preserved")
    for name in common.ASSETS:
        expected = common.sha((common.DIRECTORY / name).read_bytes())
        existing = next((asset for asset in release.get("assets", []) if asset["name"] == name), None)
        if existing:
            if existing.get("digest") != "sha256:" + expected:
                raise ValueError("Existing asset differs; preserved")
            continue
        if not release.get("draft"):
            raise ValueError("Published revision assets are immutable")
        code, asset = github.request("POST", release["upload_url"].split("{")[0] + "?name=" + quote(name), file=common.DIRECTORY / name)
        if code != 201 or asset.get("digest") != "sha256:" + expected:
            raise RuntimeError("Revision asset upload failed: " + name)
        print("UPLOADED " + name, flush=True)
    if release.get("draft"):
        code, release = github.request("PATCH", api + "/releases/" + str(release["id"]),
                                       payload={"draft": False, "prerelease": False, "make_latest": "false"})
        if code != 200:
            raise RuntimeError("Revision publication failed")
    if release.get("draft") or release.get("prerelease"):
        raise ValueError("Revision is not official and public")
    print("PUBLISHED " + common.TAG, flush=True)
    base = "https://github.com/" + common.REPOSITORY + "/releases/download/" + common.TAG + "/"
    def verify(name):
        code, content = github.request("GET", base + quote(name), public=True, binary=True)
        expected = common.sha((common.DIRECTORY / name).read_bytes())
        if code != 200 or common.sha(content) != expected:
            raise RuntimeError("Public revision verification incomplete: " + name)
        print("VERIFIED " + name, flush=True)
        return {"name": name, "bytes": len(content), "sha256": expected}
    with ThreadPoolExecutor(max_workers=4) as executor:
        assets = list(executor.map(verify, common.ASSETS))
    report = {"tag": common.TAG, "source_commit": commit, "official_application_source_commit": _manifest["official_source_commit"],
        "published_at": release["published_at"], "verified_at": datetime.now(UTC).isoformat(), "url": release["html_url"],
        "installer_sha256": common.sha((common.DIRECTORY / "install.sh").read_bytes()),
        "archive_sha256": common.sha((common.DIRECTORY / common.ASSETS[0]).read_bytes()), "assets": assets,
        "release_role": "installer-only-revision", "latest_application_release_unchanged": True,
        "public_download_verified": True, "installed_on_server": False}
    (common.DIRECTORY / "published.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, indent=2), flush=True)


if __name__ == "__main__":
    main()
