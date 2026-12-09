"""Publish the exact official SMS assets through the existing verified publisher."""
import importlib.util
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("sms_publisher", ROOT / "scripts/publish-wallet-compact-release.py")
publisher = importlib.util.module_from_spec(spec); spec.loader.exec_module(publisher)
publisher.common.DIRECTORY = ROOT / ".local-test/sms-release"
publisher.common.TAG = "v0.27.0"
publisher.common.ASSETS = ("sms-0.27.0.tgz", "validation.json", "install.sh", "khaneyar-0.27.0-test.html", "test-build.json", "verification.json", "SHA256SUMS")
publisher.NOTES = ROOT / "docs/deployment-sms-0.27.0.md"
publisher.TITLE = "KhanehYar 0.27.0 — Separate bank SMS review and entry"

if __name__ == "__main__": publisher.main()
