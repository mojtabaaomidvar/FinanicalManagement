"""Pinned 0.18.0 wallet layout update using the existing PWA-only lifecycle."""
from __future__ import annotations

import importlib.util
import sys
from pathlib import Path

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("wallet_layout_common", HERE / "upgrade-wallet-compact.py")
compact = importlib.util.module_from_spec(spec)
spec.loader.exec_module(compact)

VERSION = compact.VERSION = "0.18.0"
BASELINE_VERSION = compact.BASELINE_VERSION = "0.16.0"
BASELINE_COMMIT = compact.BASELINE_COMMIT = "b794b15ed29dd86a2d5d77830bf1917016508127"
compact.STAGE_SUFFIX = "wallet018"
compact.PREVIOUS_STATE = Path("/var/lib/khaneyar/releases/wallet-0.16.0")
common, history = compact.common, compact.history
common.STATE = Path("/var/lib/khaneyar/releases/wallet-0.18.0")
common.BACKUPS = Path("/var/backups/khaneyar/wallet-0.18.0")
history.PWA_VERSION = VERSION
Installer = compact.Installer


if __name__ == "__main__":
    try:
        compact.main()
    except Exception as error:
        print("Wallet upgrade stopped: " + type(error).__name__
              + "; no database migration or service restart.", file=sys.stderr)
        raise SystemExit(1) from None
