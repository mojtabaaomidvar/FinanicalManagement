"""Publish the checked 0.18.0 assets; installation belongs to the VNC owner."""
import importlib.util
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("layout_publish_common", ROOT / "scripts/publish-wallet-compact-release.py")
release = importlib.util.module_from_spec(spec)
spec.loader.exec_module(release)
release.common.DIRECTORY = ROOT / ".local-test/wallet-layout-release"
release.common.TAG = "v0.18.0"
release.common.ASSETS = ("wallet-0.18.0.tgz", "validation.json", "install.sh", "SHA256SUMS")
release.NOTES = ROOT / "docs/deployment-wallet-0.18.0.md"
release.TITLE = "KhanehYar 0.18.0 — Quick add, wallet improvements and update notes"

if __name__ == "__main__":
    release.main()
