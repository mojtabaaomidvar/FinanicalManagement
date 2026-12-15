"""Read-only check that the exact published 0.35.0 baseline is still live."""
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
from pathlib import Path
import subprocess
from urllib.parse import quote

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / ".local-test/companion-release"
BASE_COMMIT = "57bf5a3998587eccececcb470519ca4219aeb848"
MANIFEST_SHA = "0e22ad0ebfe97e1f963e608dc695b039c86be313209cb2371ba8c551f01e65d9"
RELEASE = "https://github.com/mojtabaaomidvar/FinanicalManagement/releases/download/v0.35.0/"


def get(url):
    result = subprocess.run(["curl.exe", "-4fsSL", "--proto", "=https", "--proto-redir", "=https", "--retry", "2",
        "--connect-timeout", "15", "--max-time", "120", "--header", "Cache-Control: no-cache", url],
        capture_output=True, timeout=280)
    if result.returncode:
        raise ValueError("Pinned public baseline download failed: " + url)
    return result.stdout


def main(version_name="0.35.0"):
    raw = get(RELEASE + "validation.json")
    if hashlib.sha256(raw).hexdigest() != MANIFEST_SHA:
        raise ValueError(f"Published {version_name} manifest hash differs")
    manifest = json.loads(raw)
    if (manifest.get("tag"), manifest.get("software_version"), manifest.get("source_commit"),
            manifest.get("api_source_contract"), manifest.get("database_revision"),
            manifest.get("database_migration_required")) != ("v" + version_name, version_name, BASE_COMMIT,
            "0.19.0", "0047_meal_images", True):
        raise ValueError(f"Published {version_name} baseline contract differs")
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "baseline-validation.json").write_bytes(raw)
    jobs = [("pwa", name, digest, "https://pwa.khaanehyar.ir/" + quote(name))
            for name, digest in manifest["pwa_sha256"].items()]
    management = manifest.get("web_sha256") or manifest["baseline_web_sha256"]
    jobs += [("management", name, digest, "https://supp.khaanehyar.ir/management/" + ("" if name == "management.html" else quote(name)))
             for name, digest in management.items()]
    def check(job):
        component, name, expected, url = job
        actual = hashlib.sha256(get(url)).hexdigest()
        if actual != expected:
            raise ValueError("Live installed baseline differs: " + component + "/" + name)
        return component, name
    with ThreadPoolExecutor(max_workers=8) as pool:
        verified = list(pool.map(check, jobs))
    version = json.loads(get("https://pwa.khaanehyar.ir/version.json"))
    health = json.loads(get("https://api.khaanehyar.ir/api/v1/healthz"))
    management_version = json.loads(get("https://supp.khaanehyar.ir/management/version.json"))
    if version.get("version") != version_name or health.get("status") != "ok" or health.get("feature_controls") != "v1" or health.get("ai_controls") != "v1":
        raise ValueError("Installed PWA version or API health differs")
    if management_version.get("version") != "0.4.4":
        raise ValueError("Installed management version differs")
    report = {"passed": True, "source_commit": BASE_COMMIT, "manifest_sha256": MANIFEST_SHA,
        "public_files_checked": len(verified), "pwa_files": len(manifest["pwa_sha256"]),
        "management_files": len(management), "pwa": version, "api_health": health.get("status"),
        "management_version": management_version.get("version"),
        "scope": "Read-only public baseline check; installer independently verifies the private completed journal, API source, schema and protected state."}
    (OUT / "baseline-check.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
