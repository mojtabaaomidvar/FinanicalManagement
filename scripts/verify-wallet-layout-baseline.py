"""Read-only public inventory verification of the pinned installed 0.16.0 build."""
import importlib.util
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("layout_verify_common", ROOT / "scripts/verify-wallet-compact-baseline.py")
common = importlib.util.module_from_spec(spec)
spec.loader.exec_module(common)
common.OUTPUT = ROOT / ".local-test/wallet-layout-release"
common.BASELINE_VERSION = "0.16.0"
common.BASELINE_COMMIT = "b794b15ed29dd86a2d5d77830bf1917016508127"
common.BASELINE_MANIFEST_SHA = "72743fa711ffe8c104285e44ca84c3d7e70c9b9f402830cd54e501c82a846190"
common.URL = "https://github.com/mojtabaaomidvar/FinanicalManagement/releases/download/v0.16.0/validation.json"

if __name__ == "__main__":
    common.main()
