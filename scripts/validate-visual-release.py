"""Run release checks and retain each result without touching manual services."""
from __future__ import annotations

import concurrent.futures
import datetime
import hashlib
import json
import subprocess
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / ".local-test/visual-release"
BASELINE = "2272538dcd296f74a089aa7193b8e966596924cb"


def download(address):
    request = urllib.request.Request(address, headers={"User-Agent": "KhanehYar-release", "Cache-Control": "no-cache"})
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            return response.read()
    except OSError:
        result = subprocess.run(["curl.exe", "-4fL", "--silent", "--show-error", "--connect-timeout", "15", "--max-time", "45",
                                 "--retry", "2", address], capture_output=True, check=True, timeout=150)
        return result.stdout


def baseline():
    raw = download("https://github.com/mojtabaaomidvar/FinanicalManagement/releases/download/v0.18.1/validation.json")
    (OUTPUT / "baseline-validation.json").write_bytes(raw)
    manifest = json.loads(raw)
    if manifest["source_commit"] != BASELINE:
        raise ValueError("Published baseline source differs")
    origins = (("https://pwa.khaanehyar.ir/", manifest["pwa_sha256"]),
               ("https://supp.khaanehyar.ir/management/", manifest["web_sha256"]))
    def check(item):
        origin, name, digest = item
        address = "" if name == "management.html" else name
        if hashlib.sha256(download(origin + address)).hexdigest() != digest:
            raise ValueError("Installed public hash differs: " + name)
        return name
    checks = [(origin, name, digest) for origin, inventory in origins for name, digest in inventory.items()]
    with concurrent.futures.ThreadPoolExecutor(max_workers=12) as pool:
        verified = list(pool.map(check, checks))
    health = json.loads(download("https://api.khaanehyar.ir/api/v1/healthz"))
    if health.get("status") != "ok":
        raise ValueError("Installed API health is not ok")
    report = {"passed": True, "source_commit": BASELINE, "manifest_sha256": hashlib.sha256(raw).hexdigest(),
              "public_hashes_verified": len(verified), "api_health": health,
              "verified_at": datetime.datetime.now(datetime.timezone.utc).isoformat()}
    (OUTPUT / "baseline-check.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report), flush=True)


def check(name, command):
    started = datetime.datetime.now(datetime.timezone.utc).isoformat()
    with (OUTPUT / (name + ".log")).open("wb") as log:
        result = subprocess.run(command, cwd=ROOT, stdout=log, stderr=subprocess.STDOUT)
    report = {"command": command, "exit_code": result.returncode, "started_at": started,
              "finished_at": datetime.datetime.now(datetime.timezone.utc).isoformat()}
    (OUTPUT / (name + "-result.json")).write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(name + ": " + str(result.returncode), flush=True)
    if result.returncode:
        raise RuntimeError("Release validation failed: " + name)


def main():
    OUTPUT.mkdir(parents=True, exist_ok=True)
    if "--applications" not in sys.argv[1:]:
        baseline()
    if "--baseline-only" in sys.argv[1:]:
        return
    check("frontend", ["node", "node_modules/vitest/vitest.mjs", "run", "--config", "scripts/vitest-release.config.ts",
                       "--reporter=json", "--outputFile=" + str(OUTPUT / "frontend-tests.json")])
    check("copy", ["cmd", "/c", "npm run copy:studio:test"])
    check("build", ["cmd", "/c", "npm run build"])
    check("management-build", ["cmd", "/c", "npm run management:build"])
    for name, script in (("visual", "check-visual-experience.mjs"), ("quick", "check-quick-add.mjs"),
                         ("navigation", "check-navigation-shell.mjs"), ("finance", "check-finance-integrity.mjs"),
                          ("wallet", "check-wallet-integrity.mjs"), ("wallet-access", "check-wallet-access.mjs"), ("history", "check-release-history.mjs"),
                         ("built", "check-quick-add-built.mjs")):
        check(name, ["node", "scripts/" + script])


if __name__ == "__main__":
    main()
