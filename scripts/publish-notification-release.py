"""Publish the checked API/PWA notification release; the owner executes VNC."""
import importlib.util
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("notification_release_publisher", ROOT / "scripts/publish-wallet-compact-release.py")
release = importlib.util.module_from_spec(spec)
spec.loader.exec_module(release)
release.common.DIRECTORY = ROOT / ".local-test/notification-release"
release.common.TAG = "v0.20.0"
release.common.ASSETS = ("notification-0.20.0.tgz", "validation.json", "install.sh",
                         "khaneyar-0.20.0-test.html", "test-build.json", "verification.json", "SHA256SUMS")
release.NOTES = ROOT / "docs/deployment-notification-2026-11-30.md"
release.TITLE = "KhanehYar 0.20.0 — Compact notifications and private member opening state"

if __name__ == "__main__":
    release.main()
