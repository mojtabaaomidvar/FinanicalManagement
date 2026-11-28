"""Package 0.18.0 from its committed source and exact published 0.16.0 baseline."""
import importlib.util
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("layout_package_common", ROOT / "scripts/package-wallet-compact-release.py")
common = importlib.util.module_from_spec(spec)
spec.loader.exec_module(common)
common.OUTPUT = ROOT / ".local-test/wallet-layout-release"
common.VERSION = "0.18.0"
common.BASELINE_VERSION = "0.16.0"
common.TAG = "v0.18.0"
common.ARCHIVE = "wallet-0.18.0.tgz"
common.INSTALLER = "upgrade-wallet-layout.py"
common.INSTALLER_HELPERS = ("upgrade-wallet-compact.py",)
common.VNC_PATH = "/root/wallet018.sh"
common.BASELINE_COMMIT = "b794b15ed29dd86a2d5d77830bf1917016508127"
common.BASELINE_MANIFEST_SHA = "72743fa711ffe8c104285e44ca84c3d7e70c9b9f402830cd54e501c82a846190"
bootstrap = common.bootstrap

if __name__ == "__main__":
    common.main()
