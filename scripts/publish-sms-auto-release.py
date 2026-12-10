"""Publish the exact checked 0.28.0 assets; installation remains a separate owner handoff."""
import importlib.util
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("sms_auto_publisher", ROOT / "scripts/publish-wallet-compact-release.py")
publisher = importlib.util.module_from_spec(spec); spec.loader.exec_module(publisher)
publisher.common.DIRECTORY = ROOT / ".local-test/sms-release"
publisher.common.TAG = "v0.28.0"
publisher.common.ASSETS = ("sms-0.28.0.tgz", "validation.json", "install.sh", "khaneyar-0.28.0-test.html",
                           "test-build.json", "verification.json", "SHA256SUMS")
publisher.NOTES = ROOT / "docs/deployment-sms-0.28.0.md"
publisher.TITLE = "KhanehYar 0.28.0 — SMS amount detection and automatic preparation"

if __name__ == "__main__": publisher.main()
