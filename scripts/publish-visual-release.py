"""Publish the immutable KY-002/KY-025 PWA release and owner test artifact."""
import importlib.util
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("visual_publish", ROOT / "scripts/publish-wallet-compact-release.py")
release = importlib.util.module_from_spec(spec)
spec.loader.exec_module(release)
release.common.DIRECTORY = ROOT / ".local-test/visual-release"
release.common.TAG = "v0.19.0"
release.common.ASSETS = ("visual-0.19.0.tgz", "validation.json", "install.sh", "khaneyar-0.19.0-test.html", "test-build.json", "SHA256SUMS")
release.NOTES = ROOT / "docs/deployment-visual-0.19.0.md"
release.TITLE = "KhanehYar 0.19.0 — Compact forms, neutral glass navigation and expense search"

if __name__ == "__main__":
    release.main()
