"""Publish immutable KY-037 API/PWA assets; installation remains owner-operated."""
import importlib.util
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("instant_publisher", ROOT / "scripts/publish-wallet-compact-release.py")
release = importlib.util.module_from_spec(spec)
spec.loader.exec_module(release)
release.common.DIRECTORY = ROOT / ".local-test/instant-release"
release.common.TAG = "v0.26.0"
release.common.ASSETS = ("instant-0.26.0.tgz", "validation.json", "install.sh", "verification.json", "SHA256SUMS")
release.NOTES = ROOT / "docs/deployment-instant-0.26.0.md"
release.TITLE = "KhanehYar 0.26.0 — Unified entry and durable instant interactions"

if __name__ == "__main__":
    release.main()
