"""Publish verified immutable palette assets through the existing publisher."""
import importlib.util
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("palette_publisher", ROOT / "scripts/publish-wallet-compact-release.py")
release = importlib.util.module_from_spec(spec)
spec.loader.exec_module(release)
release.common.DIRECTORY = ROOT / ".local-test/palette-release"
release.common.TAG = "v0.21.1"
release.common.ASSETS = ("palette-0.21.1.tgz", "validation.json", "install.sh", "khaneyar-0.21.1-test.html", "test-build.json", "verification.json", "SHA256SUMS")
release.NOTES = ROOT / "docs/deployment-palette-0.21.1.md"
release.TITLE = "KhanehYar 0.21.1 — Balanced emerald and teal palette"
if __name__ == "__main__":
    release.main()
