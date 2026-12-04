"""Resume the bounded PWA patch from either exact approved 0.21.x inventory."""
from __future__ import annotations

import json
import os
import shutil
import sys
from pathlib import Path

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
import importlib.util
spec = importlib.util.spec_from_file_location("postinstall_palette_lifecycle", HERE / "upgrade-palette.py")
palette = importlib.util.module_from_spec(spec)
spec.loader.exec_module(palette)
compact, common, locks = palette.compact, palette.common, palette.locks
VERSION = compact.VERSION = "0.21.2"
compact.STAGE_SUFFIX = "postinstall0212"
common.STATE = Path("/var/lib/khaneyar/releases/postinstall-0.21.2")
common.BACKUPS = Path("/var/backups/khaneyar/postinstall-0.21.2")
palette.history.PWA_VERSION = VERSION
DESIGN_STATE = Path("/var/lib/khaneyar/releases/design-0.21.0")
PALETTE_STATE = Path("/var/lib/khaneyar/releases/palette-0.21.1")
BASE_COMMITS = {"0.21.0": "4e2e4a2d84d27740268d88472633cfc7d87e826d",
                "0.21.1": "a26e484f013f257a52e62f8385536589409bb4b1"}
BASELINE_MANIFEST = palette.BASELINE_MANIFEST
PALETTE_MANIFEST = "2d4c73c08d8428a1fe5157c628633cd7ff9654f381ecdb078056ca7b548ceed2"


class Installer(palette.Installer):
    def preflight(self):
        self.check = "exact design receipt and allowed PWA baseline"
        m = self.manifest
        if m.get("baseline_manifest_sha256") != palette.BASELINE_MANIFEST:
            raise ValueError("Unexpected pinned design manifest")
        if m.get("palette_manifest_sha256") != PALETTE_MANIFEST:
            raise ValueError("Unexpected pinned published palette manifest")
        if (m.get("baseline_tag"), m.get("baseline_commit")) not in {("v" + v, c) for v, c in BASE_COMMITS.items()}:
            raise ValueError("Unexpected baseline contract")
        previous = DESIGN_STATE / "journal.json"
        locks.no_links(previous)
        design = json.loads(previous.read_bytes())
        if (design.get("phase"), design.get("manifest_sha256")) != ("completed", palette.BASELINE_MANIFEST):
            raise ValueError("Completed pinned design receipt is required")
        if common.tree(common.BASE / "web") != design.get("new_web"):
            raise ValueError("Management inventory differs from completed design receipt")
        allowed = m.get("allowed_baselines", {})
        if set(allowed) != set(BASE_COMMITS) or any(allowed[v].get("commit") != c for v, c in BASE_COMMITS.items()):
            raise ValueError("Unexpected approved baseline lineage")
        if allowed["0.21.0"].get("pwa_sha256") != design.get("new_pwa"):
            raise ValueError("Design receipt inventory differs")
        journal_path = common.STATE / "journal.json"
        locks.no_links(journal_path)
        retained = json.loads(journal_path.read_bytes()) if journal_path.exists() else None
        actual = retained.get("old_pwa") if retained else common.tree(common.PWA)
        matches = [v for v, row in allowed.items() if row.get("pwa_sha256") == actual]
        if len(matches) != 1:
            raise ValueError("Installed PWA is not an exact approved baseline; no activation")
        version = matches[0]
        palette_path = PALETTE_STATE / "journal.json"
        locks.no_links(palette_path)
        receipt = json.loads(palette_path.read_bytes()) if palette_path.exists() else None
        if receipt and receipt.get("phase") != "completed":
            raise ValueError("Palette installation is incomplete; resume it first")
        if version == "0.21.1" and (not receipt or receipt.get("manifest_sha256") != PALETTE_MANIFEST
                or receipt.get("new_pwa") != actual
                or receipt.get("old_pwa") != design["new_pwa"] or receipt.get("protected", {}).get("management_web") != design["new_web"]):
            raise ValueError("Exact completed palette receipt is required")
        compact.BASELINE_VERSION, compact.BASELINE_COMMIT = version, BASE_COMMITS[version]
        compact.PREVIOUS_STATE = DESIGN_STATE if version == "0.21.0" else PALETTE_STATE
        # The trusted, checksum-pinned manifest stays immutable on disk. Project
        # only the chosen approved baseline into the existing lifecycle checks.
        self.manifest = m | {"baseline_tag": "v" + version, "baseline_commit": BASE_COMMITS[version],
                             "baseline_pwa_sha256": actual}
        compact.Installer.preflight(self)
        self.check = "durable postinstall inventory contract"
        if self.journal.get("old_pwa") != actual or self.journal.get("new_pwa") != m["pwa_sha256"]:
            raise ValueError("Retained postinstall inventory differs")
        self.protected_before = self.journal["protected"]

    def apply(self):
        compact.Installer.apply(self)
        print("POSTINSTALL UPGRADE COMPLETE: KhanehYar PWA 0.21.2; Spotlight/categories; API 0.15.0 / 0043; management 0.4.4 preserved.", flush=True)
        print("Protected backup/log: " + str(self.backup), flush=True)


def main():
    if os.geteuid() != 0 or len(sys.argv) != 2:
        raise SystemExit("Run the verified postinstall installer as root in VNC")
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
        print("Postinstall upgrade stopped: " + type(error).__name__ + "; preserve backups/logs; no migration or service restart.", file=sys.stderr)
        raise SystemExit(1) from None
