"""PWA-only palette patch using the existing web lifecycle and exact 0.21.0 journal."""
from __future__ import annotations

import importlib.util
import json
import os
import shutil
import sys
from pathlib import Path

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent


def module(name, filename):
    spec = importlib.util.spec_from_file_location(name, HERE / filename)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


compact = module("palette_web_lifecycle", "upgrade-wallet-compact.py")
locks = module("palette_canonical_locks", "resume-design-0.21.0-r1.py")
VERSION = compact.VERSION = "0.21.1"
compact.BASELINE_VERSION = "0.21.0"
compact.BASELINE_COMMIT = "4e2e4a2d84d27740268d88472633cfc7d87e826d"
compact.MANAGEMENT_VERSION = "0.4.4"
compact.STAGE_SUFFIX = "palette0211"
compact.PREVIOUS_STATE = Path("/var/lib/khaneyar/releases/design-0.21.0")
BASELINE_MANIFEST = "1f52a4dc33af290fd94854f804d06028972acd9090798410b666d751932538c4"
common, history = compact.common, compact.history
common.STATE = Path("/var/lib/khaneyar/releases/palette-0.21.1")
common.BACKUPS = Path("/var/backups/khaneyar/palette-0.21.1")
history.PWA_VERSION, history.MANAGEMENT_VERSION = VERSION, compact.MANAGEMENT_VERSION
history.home2.REVISION = "0043_notification_openings"


class Installer(compact.Installer):
    def preflight(self):
        self.check = "exact completed 0.21.0 journal and management inventory"
        m = self.manifest
        if m.get("baseline_manifest_sha256") != BASELINE_MANIFEST:
            raise ValueError("Unexpected published baseline manifest")
        previous = compact.PREVIOUS_STATE / "journal.json"
        locks.no_links(previous)
        receipt = json.loads(previous.read_bytes())
        if (receipt.get("phase"), receipt.get("manifest_sha256"), receipt.get("new_pwa")) != (
                "completed", BASELINE_MANIFEST, m["baseline_pwa_sha256"]):
            raise ValueError("Completed exact design 0.21.0 journal is required")
        if common.tree(common.BASE / "web") != receipt.get("new_web"):
            raise ValueError("Management inventory differs from the completed design journal")
        super().preflight()
        self.check = "durable palette journal contract"
        if self.journal.get("old_pwa") != m["baseline_pwa_sha256"] or self.journal.get("new_pwa") != m["pwa_sha256"]:
            raise ValueError("Retained palette inventory differs")
        self.protected_before = self.journal["protected"]

    def protected(self):
        result = super().protected()
        nginx = Path("/etc/nginx")
        if nginx.is_dir():
            # The lifecycle does not write nginx; retain only hashes of regular files.
            result["nginx"] = {str(path): common.digest(path) for path in nginx.rglob("*") if path.is_file() and not path.is_symlink()}
        return result

    def verify_runtime(self):
        self.check = "read-only API 0.15.0 source and exact compatible schema 0043"
        helper = (self.bundle / "notification-container.py").read_text(encoding="utf-8").split('\nif __name__ == "__main__":', 1)[0]
        adapter = (self.bundle / "design-schema-compatibility-r2.py").read_text(encoding="utf-8")
        for mode, expected in (("source", "NEW"), ("database", history.home2.REVISION)):
            code = helper + "\n" + adapter + "\ntry:\n contract=json.loads(" + repr(json.dumps(self.manifest["container"])) + ")\n"
            code += " install_schema_guard(globals(),contract)\n main(" + repr(mode) + ",contract,None)\n"
            code += "except Exception:\n raise SystemExit('Palette runtime check failed; private diagnostics withheld.') from None\n"
            actual = self.compose("exec", "-T", "api", "python", "-", data=code.encode(), timeout=120).decode().strip()
            if actual != expected:
                raise ValueError("API source or database schema differs; no migration is permitted")

    def apply(self):
        super().apply()
        print("PALETTE UPGRADE COMPLETE: KhanehYar PWA 0.21.1; API source 0.15.0 / 0043; management 0.4.4 preserved.", flush=True)
        print("Protected backup/log: " + str(self.backup), flush=True)


def main():
    if os.geteuid() != 0 or len(sys.argv) != 2:
        raise SystemExit("Run the verified palette installer as root in VNC")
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
        print("Palette upgrade stopped: " + type(error).__name__ + "; preserve backups/logs; no migration or service restart.", file=sys.stderr)
        raise SystemExit(1) from None
