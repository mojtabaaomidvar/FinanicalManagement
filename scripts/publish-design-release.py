"""Use the existing immutable official publisher; production remains an owner VNC action."""
import importlib.util
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("design_release_publisher", ROOT / "scripts/publish-wallet-compact-release.py")
release = importlib.util.module_from_spec(spec)
spec.loader.exec_module(release)
release.common.DIRECTORY = ROOT / ".local-test/design-release"
release.common.TAG = "v0.21.0"
release.common.ASSETS = ("design-0.21.0.tgz", "validation.json", "install.sh", "khaneyar-0.21.0-test.html",
                         "khaneyar-management-0.4.4-test.html", "test-build.json", "verification.json", "SHA256SUMS")
release.NOTES = ROOT / "docs/deployment-design-0.21.0.md"
release.TITLE = "KhanehYar 0.21.0 — Design system 2 and management web 0.4.4"

if __name__ == "__main__":
    release.main()
