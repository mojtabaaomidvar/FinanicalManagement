"""Package 0.18.0 from the installed 0.16.1 baseline and official quick add."""
import importlib.util
import json
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("layout_package_common", ROOT / "scripts/package-wallet-compact-release.py")
common = importlib.util.module_from_spec(spec)
spec.loader.exec_module(common)
common.OUTPUT = ROOT / ".local-test/wallet-layout-release"
common.VERSION = "0.18.0"
common.BASELINE_VERSION = "0.16.1"
common.MANAGEMENT_VERSION = "0.4.2"
common.TAG = "v0.18.0"
common.ARCHIVE = "wallet-0.18.0.tgz"
common.INSTALLER = "upgrade-wallet-layout.py"
common.INSTALLER_HELPERS = ("upgrade-wallet-compact.py",)
common.EXTRA_CHECKS = ("quick-add", "quick-add-built", "management-build")
common.VNC_PATH = "/root/wallet018.sh"
common.BASELINE_COMMIT = "2279fa14420d60fbc2a025da79d79a39383190a4"
common.BASELINE_MANIFEST_SHA = "2c8001fc9773c8efc717e76fd6acd332081c36f1173472112edeb13a3cbb2de8"
bootstrap = common.bootstrap

if __name__ == "__main__":
    subprocess.run(["git", "merge-base", "--is-ancestor",
                    "c5d07268e1af6bcc74e6edb18949610b63a99c4a", "HEAD"], cwd=ROOT, check=True)
    subprocess.run(["python", "scripts/verify-wallet-layout-lineage.py"], cwd=ROOT, check=True)
    lineage = json.loads((common.OUTPUT / "lineage/checks.json").read_bytes())
    if not lineage.get("passed") or not lineage.get("archive_manifests_match_pinned_public_metadata"):
        raise ValueError("Official installed and quick-add package lineage is not verified")
    common.main()
