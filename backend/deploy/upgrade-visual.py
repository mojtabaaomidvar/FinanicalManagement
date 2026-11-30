"""PWA-only KY-002/KY-025 upgrade over the verified 0.18.1 installation."""
from __future__ import annotations

import importlib.util
import json
import sys
from pathlib import Path

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("visual_pwa_lifecycle", HERE / "upgrade-wallet-compact.py")
compact = importlib.util.module_from_spec(spec)
spec.loader.exec_module(compact)
VERSION = compact.VERSION = "0.19.0"
BASELINE_VERSION = compact.BASELINE_VERSION = "0.18.1"
BASELINE_COMMIT = compact.BASELINE_COMMIT = "2272538dcd296f74a089aa7193b8e966596924cb"
BASELINE_MANIFEST_SHA256 = "bf18218a8a07759ae5cc037991ab4ad603b323063fb414fadf6d92c73882ee5f"
MANAGEMENT_VERSION = compact.MANAGEMENT_VERSION = "0.4.3"
compact.STAGE_SUFFIX = "visual019"
compact.PREVIOUS_STATE = Path("/var/lib/khaneyar/releases/history-dates-0.18.1")
common, history = compact.common, compact.history
common.STATE = Path("/var/lib/khaneyar/releases/visual-0.19.0")
common.BACKUPS = Path("/var/backups/khaneyar/visual-0.19.0")
history.PWA_VERSION = VERSION
history.MANAGEMENT_VERSION = MANAGEMENT_VERSION


class Installer(compact.Installer):
    def preflight(self):
        self.check = "pinned completed 0.18.1 installation journal"
        m = self.manifest
        if m.get("baseline_manifest_sha256") != BASELINE_MANIFEST_SHA256:
            raise ValueError("Published baseline manifest differs")
        previous = compact.PREVIOUS_STATE / "journal.json"
        if any(path.is_symlink() for path in [previous, *previous.parents]) or not previous.is_file():
            raise ValueError("Completed PWA 0.18.1 installation journal is required")
        receipt = json.loads(previous.read_text())
        if (receipt.get("phase"), receipt.get("manifest_sha256"), receipt.get("new_pwa")) != (
                "completed", BASELINE_MANIFEST_SHA256, m["baseline_pwa_sha256"]):
            raise ValueError("Previous history installation journal or inventory differs")
        if common.tree(common.BASE / "web") != receipt.get("new_web"):
            raise ValueError("Management web differs from the completed 0.18.1 journal")
        super().preflight()

    def apply(self):
        super().apply()
        print("UPGRADE COMPLETE: KhanehYar PWA 0.19.0; KY-002/KY-025; API/schema and management preserved.", flush=True)


compact.Installer = Installer


if __name__ == "__main__":
    try:
        compact.main()
    except Exception as error:
        print("Visual upgrade stopped: " + type(error).__name__
              + "; backups retained; no database migration or service restart.", file=sys.stderr)
        raise SystemExit(1) from None
