"""Read-only verification of the exact installed wallet baseline for quick add."""
import hashlib
import io
import json
import subprocess
import tarfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / ".local-test/quick-add-release"
COMMIT = "2279fa14420d60fbc2a025da79d79a39383190a4"
MANIFEST_SHA256 = "2c8001fc9773c8efc717e76fd6acd332081c36f1173472112edeb13a3cbb2de8"
ARCHIVE_SHA256 = "1571260a2139cd92f013ff1f8f00deb72ddc33c981e5e2f35458f924b707110b"
RELEASE = "https://github.com/mojtabaaomidvar/FinanicalManagement/releases/download/"


def get(url):
    result = subprocess.run(["curl.exe", "-4fsSL", "--proto", "=https", "--proto-redir", "=https",
        "--retry", "2", "--connect-timeout", "15", "--max-time", "180",
        "--header", "Cache-Control: no-cache", url], capture_output=True, timeout=550, check=False)
    if result.returncode:
        raise ValueError("Public verification download failed: " + url)
    return result.stdout


def main():
    folder = OUTPUT / "baseline"
    folder.mkdir(parents=True, exist_ok=True)
    metadata = get(RELEASE + "v0.16.1/validation.json")
    if hashlib.sha256(metadata).hexdigest() != MANIFEST_SHA256:
        raise ValueError("Published PWA 0.16.1 baseline manifest differs")
    baseline = json.loads(metadata)
    if (baseline["source_commit"], baseline["software_version"], baseline["management_version"]) != (COMMIT, "0.16.1", "0.4.2"):
        raise ValueError("Unexpected published baseline")
    archive = get(RELEASE + "v0.16.1/history-0.16.1.tgz")
    if hashlib.sha256(archive).hexdigest() != ARCHIVE_SHA256:
        raise ValueError("Published PWA 0.16.1 baseline archive differs")
    with tarfile.open(fileobj=io.BytesIO(archive), mode="r:gz") as source:
        if source.extractfile("validation.json").read() != metadata:
            raise ValueError("Baseline archive metadata differs")
    (folder / "history-0.16.1.tgz").write_bytes(archive)
    (folder / "validation.json").write_bytes(metadata)
    tasks = [("https://pwa.khaanehyar.ir/" + name, digest) for name, digest in baseline["pwa_sha256"].items()
             if not name.startswith("meal-library/")]
    tasks += [("https://supp.khaanehyar.ir/management/" + ("" if name == "management.html" else name), digest)
              for name, digest in baseline["web_sha256"].items()]

    def check(item):
        url, expected = item
        if hashlib.sha256(get(url)).hexdigest() != expected:
            raise ValueError("Installed public baseline differs: " + url)
        return url

    with ThreadPoolExecutor(max_workers=6) as pool:
        checked = list(pool.map(check, tasks))
    health = json.loads(get("https://api.khaanehyar.ir/api/v1/healthz"))
    if health.get("status") != "ok":
        raise ValueError("Installed API health differs")
    report = {"passed": True, "source_commit": COMMIT, "manifest_sha256": hashlib.sha256(metadata).hexdigest(),
        "archive_sha256": hashlib.sha256(archive).hexdigest(), "public_files_checked": len(checked), "api_health": health["status"],
        "pwa_version": "0.16.1", "management_version": "0.4.2",
        "api_source_schema_and_full_recipe_inventory_require_server_preflight": True}
    (OUTPUT / "baseline-check.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report))


if __name__ == "__main__":
    main()
