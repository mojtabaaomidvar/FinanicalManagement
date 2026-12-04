"""Publish the exact checked postinstall assets through the existing publisher."""
import importlib.util
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("postinstall_publisher", ROOT / "scripts/publish-wallet-compact-release.py")
release = importlib.util.module_from_spec(spec); spec.loader.exec_module(release)
release.common.DIRECTORY = ROOT / ".local-test/postinstall-release"
release.common.TAG = "v0.21.2"
release.common.ASSETS = ("postinstall-0.21.2.tgz", "validation.json", "install.sh", "khaneyar-0.21.2-test.html", "test-build.json", "verification.json", "SHA256SUMS")
release.NOTES = ROOT / "docs/deployment-postinstall-0.21.2.md"
release.TITLE = "KhanehYar 0.21.2 — Spotlight, categories and truthful load states"
if __name__ == "__main__": release.main()
