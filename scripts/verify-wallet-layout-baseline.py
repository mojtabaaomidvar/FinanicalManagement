"""Read-only public inventory verification of the pinned installed 0.16.1 build."""
import importlib.util
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("layout_verify_common", ROOT / "scripts/verify-wallet-compact-baseline.py")
common = importlib.util.module_from_spec(spec)
spec.loader.exec_module(common)
common.OUTPUT = ROOT / ".local-test/wallet-layout-release"
common.BASELINE_VERSION = "0.16.1"
common.MANAGEMENT_VERSION = "0.4.2"
common.BASELINE_COMMIT = "2279fa14420d60fbc2a025da79d79a39383190a4"
common.BASELINE_MANIFEST_SHA = "2c8001fc9773c8efc717e76fd6acd332081c36f1173472112edeb13a3cbb2de8"
common.URL = "https://github.com/mojtabaaomidvar/FinanicalManagement/releases/download/v0.16.1/validation.json"

if __name__ == "__main__":
    common.main()
