"""Publish immutable0.25.0 assets with public download verification."""
import importlib.util
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("savings_publisher", ROOT / "scripts/publish-wallet-compact-release.py")
release = importlib.util.module_from_spec(spec); spec.loader.exec_module(release)
release.common.DIRECTORY = ROOT / ".local-test/savings-release"
release.common.TAG = "v0.25.0"
release.common.ASSETS = ("savings-0.25.0.tgz", "validation.json", "install.sh", "verification.json", "SHA256SUMS")
release.NOTES = ROOT / "docs/deployment-savings-0.25.0.md"
release.TITLE = "KhanehYar0.25.0 — Family savings and shared wallets"
if __name__ == "__main__": release.main()
