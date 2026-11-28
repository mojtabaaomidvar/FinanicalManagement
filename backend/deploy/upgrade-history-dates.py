"""Pinned history metadata patch using the reviewed two-web-tree lifecycle."""
from __future__ import annotations

import importlib.util
import sys
from pathlib import Path

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("history_dates_lifecycle", HERE / "upgrade-history-compact.py")
history = importlib.util.module_from_spec(spec)
spec.loader.exec_module(history)
history.PWA_VERSION = "0.18.1"
history.MANAGEMENT_VERSION = "0.4.3"
history.BASELINE_VERSION = "0.18.0"
history.BASELINE_MANAGEMENT_VERSION = "0.4.2"
history.BASELINE_COMMIT = "dfa2aed398d53a8664703699aaf19879081fce7d"
history.BASELINE_MANIFEST_SHA256 = "35ba14e1c42df0986acd72fa438d96eb132618a0c4d1233ec0dafed00b18181a"
history.PREVIOUS_STATE = Path("/var/lib/khaneyar/releases/wallet-0.18.0")
history.STAGE_SUFFIX = "history-dates-0.18.1"
common = history.common
common.STATE = Path("/var/lib/khaneyar/releases/history-dates-0.18.1")
common.BACKUPS = Path("/var/backups/khaneyar/history-dates-0.18.1")
Installer = history.Installer

if __name__ == "__main__":
    try:
        history.main()
    except Exception as error:
        print("History dates upgrade stopped: " + type(error).__name__
              + "; no database migration or service restart.", file=sys.stderr)
        raise SystemExit(1) from None
