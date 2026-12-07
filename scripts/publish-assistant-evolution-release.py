"""Publish immutable assistant release assets after source-bound verification."""
import importlib.util
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("assistant_release_publisher", ROOT / "scripts/publish-wallet-compact-release.py")
release = importlib.util.module_from_spec(spec)
spec.loader.exec_module(release)
release.common.DIRECTORY = ROOT / ".local-test/assistant-release"
release.common.TAG = "v0.24.0"
release.common.ASSETS = ("assistant-0.24.0.tgz", "validation.json", "install.sh", "verification.json", "SHA256SUMS")
release.NOTES = ROOT / "docs/deployment-assistant-0.24.0.md"
release.TITLE = "KhanehYar 0.24.0 — Grounded household assistant and private preferences"

if __name__ == "__main__":
    release.main()
