"""Verify the pinned installed 0.18.0 / management 0.4.2 public baseline."""
import importlib.util
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("history_dates_baseline", ROOT / "scripts/verify-wallet-compact-baseline.py")
common = importlib.util.module_from_spec(spec)
spec.loader.exec_module(common)
common.OUTPUT = ROOT / ".local-test/history-dates-release"
common.BASELINE_VERSION = "0.18.0"
common.MANAGEMENT_VERSION = "0.4.2"
common.BASELINE_COMMIT = "dfa2aed398d53a8664703699aaf19879081fce7d"
common.BASELINE_MANIFEST_SHA = "35ba14e1c42df0986acd72fa438d96eb132618a0c4d1233ec0dafed00b18181a"
common.URL = "https://github.com/mojtabaaomidvar/FinanicalManagement/releases/download/v0.18.0/validation.json"

if __name__ == "__main__":
    common.main()
