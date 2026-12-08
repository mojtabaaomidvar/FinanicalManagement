"""Publish only an immutable, network-disabled fictional preview through Pages."""
from __future__ import annotations

from datetime import datetime, timezone
import hashlib
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / ".local-test/instant-release"
BRANCH = "ky037-preview-site"
REPOSITORY = "mojtabaaomidvar/FinanicalManagement"


def main():
    build = json.loads((OUT / "portable-preview/build.json").read_bytes())
    checks = json.loads((OUT / "portable-preview-browser.json").read_bytes())
    if not checks["passed"] or checks["buildId"] != build["buildId"] or checks["errors"] or checks["externalRequests"]:
        raise ValueError("Tested isolated preview required")
    commit = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip()
    app_files = sorted([path for path in (ROOT / "src").rglob("*") if path.is_file()] +
                       [ROOT / name for name in ("index.html", "package.json", "release-history.json", "scripts/build-design-preview.mjs", "tools/copy-workbench/viewport-report.js")], key=str)
    source = hashlib.sha256()
    for path in app_files:
        source.update(path.relative_to(ROOT).as_posix().encode())
        source.update(path.read_bytes())
    if source.hexdigest() != build["sourceHash"] or build["baseline"] != commit:
        raise ValueError("Portable preview differs from the exact current tested release source")
    html = Path(build["path"]).read_bytes()
    if hashlib.sha256(html).hexdigest() != build["sha256"] or b"connect-src 'none'" not in html:
        raise ValueError("Isolated preview bytes differ")
    # A new public branch contains exactly three files; no application sources or private state.
    site = OUT / "preview-site"
    url = "https://raw.githack.com/mojtabaaomidvar/FinanicalManagement/" + BRANCH + "/index.html"
    metadata = {key: build[key] for key in ("buildId", "sourceHash", "createdAt", "bytes", "sha256", "fixture", "network")}
    metadata.update(version="0.26.0", source_commit=commit, data="disposable_in_memory_fixtures",
                    productionInstallation=False, physical_phone_tested=False)
    if sys.argv[1:] == ["--verify"]:
        with urlopen(Request(url, headers={"User-Agent": "KhanehYarPreviewVerifier/1.0"}), timeout=45) as response:
            public_bytes = response.read()
        actual = hashlib.sha256(public_bytes).hexdigest()
        if public_bytes.replace(b"\r\n", b"\n") != html.replace(b"\r\n", b"\n"):
            raise ValueError("Public preview bytes differ or Pages build pending")
        if not public_bytes.startswith(b"<!doctype html>") or b'"buildId":"' + build["buildId"].encode() + b'"' not in public_bytes:
            raise ValueError("Public preview identity differs")
        report_path = OUT / "preview-publication.json"
        report = json.loads(report_path.read_bytes())
        report.update(public_bytes_verified=True, public_sha256=actual,
                      line_ending_normalization="CRLF to LF by git core.autocrlf",
                      verified_at=datetime.now(timezone.utc).isoformat())
        report_path.write_text(json.dumps(report, indent=2), encoding="utf-8")
        print(json.dumps(report))
        return
    if sys.argv[1:] not in ([], ["--resume"]):
        site.mkdir(exist_ok=True)
        for name, value in {"index.html": html, "test-build.json": (json.dumps(metadata, indent=2) + "\n").encode(), ".nojekyll": b""}.items():
            path = site / name
            if path.exists() and path.read_bytes() != value:
                raise ValueError("Existing preview bytes differ; preserved")
            path.write_bytes(value)
    if not (site / ".git").exists():
        subprocess.run(["git", "init", "-b", BRANCH], cwd=site, check=True, stdout=subprocess.DEVNULL)
        subprocess.run(["git", "remote", "add", "origin", "https://github.com/" + REPOSITORY + ".git"], cwd=site, check=True)
        subprocess.run(["git", "add", "index.html", "test-build.json", ".nojekyll"], cwd=site, check=True)
        subprocess.run(["git", "commit", "-m", "test(KY-037): publish isolated 0.26.0 owner preview"], cwd=site, check=True, stdout=subprocess.DEVNULL)
    subprocess.run(["git", "push", "origin", BRANCH], cwd=site, check=True)
    if sys.argv[1:] != ["--resume"]:
        (OUT / "preview-publication.json").write_text(json.dumps({**metadata, "url": url, "branch": BRANCH,
            "published_at": datetime.now(timezone.utc).isoformat(), "production_pwa_changed": False,
            "nginx_changed": False, "public_bytes_verified": False, "physical_phone_tested": False}, indent=2), encoding="utf-8")
    print(json.dumps({"url": url, "buildId": build["buildId"], "status": "source branch published; byte verification pending"}))
if __name__ == "__main__":
    main()
