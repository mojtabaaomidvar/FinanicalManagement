"""PWA-only docked-navigation patch from the exact completed 0.21.2 release."""
from __future__ import annotations

import importlib.util
import json
import os
import shutil
import sys
from pathlib import Path

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("docked_nav_lifecycle", HERE / "upgrade-palette.py")
palette = importlib.util.module_from_spec(spec)
spec.loader.exec_module(palette)
compact, common, locks = palette.compact, palette.common, palette.locks
VERSION = compact.VERSION = "0.21.3"
compact.BASELINE_VERSION = "0.21.2"
compact.BASELINE_COMMIT = "b619f45646b0223faff058141f3680d297c17db5"
compact.STAGE_SUFFIX = "docked0213"
compact.PREVIOUS_STATE = Path("/var/lib/khaneyar/releases/postinstall-0.21.2")
common.STATE = Path("/var/lib/khaneyar/releases/docked-nav-0.21.3")
common.BACKUPS = Path("/var/backups/khaneyar/docked-nav-0.21.3")
palette.history.PWA_VERSION = VERSION
BASELINE_MANIFEST = "93958d84aba85c214fd5720e4762a5f98a2c49e2ae6753b088b30c8f0c9962ae"


class Installer(palette.Installer):
    def preflight(self):
        self.check = "exact completed 0.21.2 receipt and management inventory"
        m = self.manifest
        if m.get("baseline_manifest_sha256") != BASELINE_MANIFEST:
            raise ValueError("Unexpected published 0.21.2 manifest")
        previous = compact.PREVIOUS_STATE / "journal.json"
        locks.no_links(previous)
        receipt = json.loads(previous.read_bytes())
        if (receipt.get("phase"), receipt.get("manifest_sha256"), receipt.get("new_pwa")) != (
                "completed", BASELINE_MANIFEST, m["baseline_pwa_sha256"]):
            raise ValueError("Completed exact postinstall 0.21.2 receipt is required")
        if common.tree(common.BASE / "web") != receipt.get("protected", {}).get("management_web"):
            raise ValueError("Management inventory differs from completed 0.21.2 receipt")
        compact.Installer.preflight(self)
        self.check = "durable docked-navigation inventory contract"
        if self.journal.get("old_pwa") != m["baseline_pwa_sha256"] or self.journal.get("new_pwa") != m["pwa_sha256"]:
            raise ValueError("Retained docked-navigation inventory differs")
        self.protected_before = self.journal["protected"]

    def apply(self):
        compact.Installer.apply(self)
        print("DOCKED NAV UPGRADE COMPLETE: KhanehYar PWA 0.21.3; API 0.15.0 / 0043; management 0.4.4 preserved.", flush=True)
        print("Protected backup/log: " + str(self.backup), flush=True)


def main():
    if os.geteuid() != 0 or len(sys.argv) != 2:
        raise SystemExit("Run the verified docked-navigation installer as root")
    os.umask(0o077)
    for name in ("docker", "systemctl"):
        if not shutil.which(name):
            raise ValueError("Required tool unavailable: " + name)
    bundle = Path(sys.argv[1]).resolve(strict=True)
    locks.no_links(bundle)
    with locks.acquire_locks():
        Installer(bundle).apply()


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print("Docked-navigation upgrade stopped: " + type(error).__name__ + "; preserve backups/logs; no migration or service restart.", file=sys.stderr)
        raise SystemExit(1) from None
