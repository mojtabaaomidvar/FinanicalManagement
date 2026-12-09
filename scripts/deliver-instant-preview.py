"""Add an immutable tested release preview to the existing isolated Pages branch."""
from __future__ import annotations

from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / os.environ.get("KHANEHYAR_PREVIEW_RELEASE_OUTPUT", ".local-test/instant-release")
PREVIEW = ROOT / os.environ.get("KHANEHYAR_PREVIEW_BUILD_OUTPUT", ".local-test/instant-release/portable-preview")
VERSION = os.environ.get("KHANEHYAR_PREVIEW_VERSION", "0.26.0")
BRANCH = "ky037-preview-site"


def git(*args, cwd=ROOT):
    return subprocess.check_output(["git", *args], cwd=cwd)


def main():
    if sys.argv[1:] not in ([], ["--verify"]):
        raise ValueError("Use no argument to publish, or --verify to check exact public bytes")
    if git("status", "--porcelain").strip():
        raise ValueError("Clean committed release source required")
    commit = git("rev-parse", "HEAD").decode().strip()
    build = json.loads((PREVIEW / "build.json").read_bytes())
    checks = json.loads((OUT / "portable-preview-browser.json").read_bytes())
    if not checks["passed"] or checks["buildId"] != build["buildId"] or checks["errors"] or checks["externalRequests"]:
        raise ValueError("Tested isolated preview required")
    files = sorted([path for path in (ROOT / "src").rglob("*") if path.is_file()] +
                   [ROOT / name for name in ("index.html", "package.json", "release-history.json", "scripts/build-design-preview.mjs", "tools/copy-workbench/viewport-report.js")], key=str)
    source = hashlib.sha256()
    for path in files:
        source.update(path.relative_to(ROOT).as_posix().encode())
        source.update(path.read_bytes())
    if source.hexdigest() != build["sourceHash"]:
        raise ValueError("Committed application differs from the tested preview source")
    original = Path(build["path"]).read_bytes()
    if hashlib.sha256(original).hexdigest() != build["sha256"] or b"connect-src 'none'" not in original:
        raise ValueError("Isolated preview bytes differ")
    html = original.replace(b"\r\n", b"\n")
    slug = "instant-" + VERSION + "-" + commit[:12]
    url = "https://mojtabaaomidvar.github.io/FinanicalManagement/" + slug + "/"
    metadata = {key: build[key] for key in ("buildId", "sourceHash", "createdAt", "fixture", "network")}
    metadata.update(version=VERSION, source_commit=commit, recorded_build_baseline=build["baseline"],
                    bytes=len(html), sha256=hashlib.sha256(html).hexdigest(),
                    local_original_sha256=build["sha256"], data="disposable_in_memory_fixtures",
                    productionInstallation=False, physical_phone_tested=False)
    report_path = OUT / "preview-publication-final.json"
    if sys.argv[1:] == ["--verify"]:
        with urlopen(Request(url, headers={"User-Agent": "KhanehYarPreviewVerifier/1.0"}), timeout=45) as response:
            public = response.read()
        if public != html:
            raise ValueError("Public preview differs or Pages build is pending")
        with urlopen(url + "test-build.json", timeout=30) as response:
            if json.load(response) != metadata:
                raise ValueError("Public release source metadata differs")
        report = json.loads(report_path.read_bytes())
        report.update(public_bytes_verified=True, verified_at=datetime.now(timezone.utc).isoformat())
    else:
        site = Path(os.environ.get("KHANEHYAR_PREVIEW_SITE", str(OUT / "preview-site")))
        if git("branch", "--show-current", cwd=site).decode().strip() != BRANCH:
            raise ValueError("Expected existing isolated preview branch")
        if git("status", "--porcelain", cwd=site).strip():
            raise ValueError("Preview checkout has unfinished changes; inspect before retrying")
        target = site / slug
        target.mkdir(exist_ok=True)
        for name, value in {"index.html": html, "test-build.json": (json.dumps(metadata, indent=2) + "\n").encode()}.items():
            path = target / name
            if path.exists():
                if path.read_bytes() != value:
                    raise ValueError("Existing immutable preview differs; preserved")
            else:
                path.write_bytes(value)
        subprocess.run(["git", "-c", "core.autocrlf=false", "add", "--", slug], cwd=site, check=True)
        if git("diff", "--cached", "--name-only", cwd=site).strip():
            subprocess.run(["git", "commit", "-m", "test(KY-037): deliver exact release " + commit[:12]], cwd=site, check=True)
        subprocess.run(["git", "push", "origin", BRANCH], cwd=site, check=True)
        report = {**metadata, "url": url, "branch": BRANCH, "public_bytes_verified": False,
                  "published_at": datetime.now(timezone.utc).isoformat(), "production_pwa_changed": False,
                  "nginx_changed": False}
    report_path.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report))


if __name__ == "__main__":
    main()
