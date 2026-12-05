"""Publish the checked UI candidate with the existing immutable-asset publisher."""
import importlib.util
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("ui_publish", ROOT / "scripts/publish-wallet-compact-release.py")
publisher = importlib.util.module_from_spec(spec)
spec.loader.exec_module(publisher)
publisher.common.DIRECTORY = ROOT / ".local-test/ui-0.22.0"
publisher.common.TAG = "v0.22.0"
publisher.common.ASSETS = ("ui-0.22.0.tgz", "validation.json", "install.sh", "khaneyar-0.22.0-test.html", "test-build.json", "verification.json", "SHA256SUMS")
publisher.NOTES = ROOT / "docs/deployment-ui-0.22.0.md"
publisher.TITLE = "KhanehYar 0.22.0 — Module actions, settings and pull refresh"

if __name__ == "__main__":
    publisher.main()
