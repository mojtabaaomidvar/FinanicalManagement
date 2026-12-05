"""Publish exact checked glass/navigation assets through the immutable publisher."""
import importlib.util
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("glass_publisher", ROOT / "scripts/publish-wallet-compact-release.py")
release = importlib.util.module_from_spec(spec); spec.loader.exec_module(release)
release.common.DIRECTORY = ROOT / ".local-test/glass-release"
release.common.TAG = "v0.22.2"
release.common.ASSETS = ("glass-0.22.2.tgz", "validation.json", "install.sh", "khaneyar-0.22.2-test.html", "test-build.json", "verification.json", "SHA256SUMS")
release.NOTES = ROOT / "docs/deployment-glass-0.22.2.md"
release.TITLE = "KhanehYar 0.22.2 — Clear glass navigation and independent assistant"

if __name__ == "__main__": release.main()
