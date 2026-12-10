"""PWA-only SMS correction; require the exact completed and installed 0.27.0 release."""
from __future__ import annotations

import importlib.util
import json
import os
from pathlib import Path
import shutil
import sys
import tarfile

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("sms_auto_lifecycle", HERE / "upgrade-palette.py")
palette = importlib.util.module_from_spec(spec)
spec.loader.exec_module(palette)
compact, common, locks = palette.compact, palette.common, palette.locks
VERSION = compact.VERSION = "0.28.0"
compact.BASELINE_VERSION, compact.BASELINE_COMMIT = "0.27.0", "3c8c9e75d481ccf926e87a1c60b12ef53b94c357"
compact.STAGE_SUFFIX = "sms0280"
compact.PREVIOUS_STATE = Path("/var/lib/khaneyar/releases/sms-0.27.0")
common.STATE, common.BACKUPS = Path("/var/lib/khaneyar/releases/sms-0.28.0"), Path("/var/backups/khaneyar/sms-0.28.0")
compact.history.PWA_VERSION = VERSION
compact.history.home2.REVISION = "0045_family_savings"
BASELINE_MANIFEST = "4bb66eb1357072c9adb3e80ae84dd87b3f67920c5598b01a114cac1a68337572"
NGINX = Path("/etc/nginx/sites-available/khaneyar.conf")
GATEWAY_ENV = Path("/opt/khaneyar-ai-gateway/backend/ai_gateway/.env")


class Installer(compact.Installer):
    def preflight(self):
        self.check = "completed exact 0.27.0 receipt"
        m = self.manifest
        if m.get("baseline_manifest_sha256") != BASELINE_MANIFEST or m.get("api_source_contract") != "0.18.0":
            raise ValueError("Unexpected SMS baseline/API contract")
        previous = compact.PREVIOUS_STATE / "journal.json"
        locks.no_links(previous)
        receipt = json.loads(previous.read_bytes())
        if (receipt.get("phase"), receipt.get("manifest_sha256"), receipt.get("pwa_sha256")) != (
                "completed", BASELINE_MANIFEST, m["baseline_pwa_sha256"]):
            raise ValueError("Completed exact 0.27.0 inventory required")
        if common.tree(common.BASE / "web") != receipt.get("management_web_sha256"):
            raise ValueError("Management inventory differs from completed receipt")
        super().preflight()
        if (self.journal.get("old_pwa"), self.journal.get("new_pwa")) != (m["baseline_pwa_sha256"], m["pwa_sha256"]):
            raise ValueError("Retained SMS inventory differs")

    def protected(self):
        for path in (NGINX, GATEWAY_ENV):
            locks.no_links(path)
        return super().protected() | {"nginx": common.digest(NGINX), "gateway_environment": common.digest(GATEWAY_ENV)}

    def verify_runtime(self):
        self.check = "read-only installed API 0.18.0 and unchanged schema 0045"
        helper = (self.bundle / "notification-container.py").read_text(encoding="utf-8").split('\nif __name__ == "__main__":', 1)[0]
        savings = (self.bundle / "savings-release-container.py").read_text(encoding="utf-8").replace("from __future__ import annotations\n", "")
        for mode, expected in (("source", "NEW"), ("database", compact.history.home2.REVISION)):
            code = helper + "\n" + savings + "\ntry:\n main(" + repr(mode) + ",json.loads(" + repr(json.dumps(self.manifest["container"])) + "),None)\n"
            code += "except Exception:\n raise SystemExit('SMS read-only runtime check failed; private diagnostics withheld.') from None\n"
            actual = self.compose("exec", "-T", "api", "python", "-", data=code.encode(), timeout=120).decode().strip()
            if actual != expected:
                raise ValueError("Installed API or schema differs; no migration is permitted")

    def stage(self):
        # Consistent database dump and protected local state precede PWA activation.
        dump = self.backup / "database-before.dump"
        if not self.journal.get("private_backup_verified"):
            if dump.exists():
                dump.rename(dump.with_name(dump.name + ".retained-" + os.urandom(4).hex()))
            with dump.open("xb") as stream:
                self.compose("exec", "-T", "db", "sh", "-c", 'exec pg_dump -Fc -U "$POSTGRES_USER" -d "$POSTGRES_DB"', output=stream, timeout=1800)
                stream.flush(); os.fsync(stream.fileno())
            if dump.stat().st_size < 64:
                raise ValueError("Incomplete protected database backup")
            self.compose("exec", "-T", "db", "pg_restore", "--list", data=dump.read_bytes(), output=self.log, timeout=1800)
            for name, path in {"management-state": self.state_dir, "uploads": common.DEPLOY / "uploads"}.items():
                archive_path = self.backup / (name + "-before.tgz")
                if path.exists() and not archive_path.exists():
                    if path.is_symlink() or any(item.is_symlink() for item in path.rglob("*")):
                        raise ValueError("Linked private backup source")
                    with tarfile.open(archive_path, "x:gz") as archive:
                        archive.add(path, arcname=name)
            for name, path in {"environment": common.DEPLOY / ".env", "compose": common.DEPLOY / "docker-compose.release.json",
                               "management-config": common.CONFIG, "runtime": common.DEPLOY / "management/runtime.json",
                               "nginx": NGINX, "gateway-environment": GATEWAY_ENV}.items():
                target = self.backup / (name + "-before")
                if not target.exists():
                    shutil.copyfile(path, target)
            self.save(private_backup_verified=True, database_migration_executed=False)
        super().stage()

    def apply(self):
        super().apply()
        print("SMS UPGRADE COMPLETE: KhanehYar PWA 0.28.0; API source 0.18.0 / schema 0045 unchanged; management 0.4.4 preserved.", flush=True)
        print("Protected backup/log: " + str(self.backup), flush=True)


def main():
    if os.geteuid() != 0 or len(sys.argv) != 2:
        raise SystemExit("Run the verified SMS installer as root")
    os.umask(0o077)
    for name in ("docker", "systemctl"):
        if not shutil.which(name):
            raise ValueError("Required tool missing: " + name)
    bundle = Path(sys.argv[1]).resolve(strict=True)
    locks.no_links(bundle)
    with locks.acquire_locks():
        Installer(bundle).apply()


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print("SMS upgrade stopped: " + type(error).__name__ + "; preserve protected backups/logs.", file=sys.stderr)
        raise SystemExit(1) from None
