"""Publish the checked history patch; VPS execution belongs to the VNC owner."""
import importlib.util
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("history_dates_publish", ROOT / "scripts/publish-wallet-compact-release.py")
release = importlib.util.module_from_spec(spec)
spec.loader.exec_module(release)
release.common.DIRECTORY = ROOT / ".local-test/history-dates-release"
release.common.TAG = "v0.18.1"
release.common.ASSETS = ("history-dates-0.18.1.tgz", "validation.json", "install.sh", "SHA256SUMS")
release.NOTES = ROOT / "docs/deployment-history-dates-0.18.1.md"
release.TITLE = "KhanehYar 0.18.1 — Publication dates and complete management release history"

if __name__ == "__main__":
    release.main()
