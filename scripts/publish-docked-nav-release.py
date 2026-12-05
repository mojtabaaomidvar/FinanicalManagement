"""Publish exact checked docked-navigation assets through the existing publisher."""
import importlib.util
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("docked_nav_publisher", ROOT / "scripts/publish-wallet-compact-release.py")
release = importlib.util.module_from_spec(spec); spec.loader.exec_module(release)
release.common.DIRECTORY = ROOT / ".local-test/docked-nav-release"
release.common.TAG = "v0.21.3"
release.common.ASSETS = ("docked-nav-0.21.3.tgz", "validation.json", "install.sh", "khaneyar-0.21.3-test.html", "test-build.json", "verification.json", "SHA256SUMS")
release.NOTES = ROOT / "docs/deployment-docked-nav-0.21.3.md"
release.TITLE = "KhanehYar 0.21.3 — Docked navigation and independent feature reads"

if __name__ == "__main__": release.main()
