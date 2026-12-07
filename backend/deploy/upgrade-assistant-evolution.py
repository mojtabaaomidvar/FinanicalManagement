"""Coordinate PWA/API 0.24.0 using the existing verified backup/rehearsal lifecycle."""
from __future__ import annotations

import importlib.util
import json
import os
from pathlib import Path

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("assistant_notification_lifecycle", HERE / "upgrade-notification.py")
base = importlib.util.module_from_spec(spec)
spec.loader.exec_module(base)
common = base.common
base.VERSION = "0.24.0"
base.API_CONTRACT = "0.16.0"
base.MANAGEMENT_VERSION = "0.4.4"
base.BASELINE_VERSION = "0.23.0"
base.BASELINE_COMMIT = "bd584d1b58190c87f4e0bf942dac6441b0bd2b62"
base.BASELINE_MANIFEST_SHA256 = "6044fc6ecb91c25a3ae406ee75c6f55ed95914bf63953cfee3085194bab2e9d9"
base.BASELINE_REVISION = "0043_notification_openings"
base.REVISION = "0044_assistant_preferences"
base.IMAGE = "khaneyar-api:v0.24.0"
base.PREVIOUS_STATE = Path("/var/lib/khaneyar/releases/robot-0.23.0")
common.STATE = Path("/var/lib/khaneyar/releases/assistant-0.24.0")
common.BACKUPS = Path("/var/backups/khaneyar/assistant-0.24.0")
common.IMAGE = base.IMAGE
base.home.REVISION = base.REVISION


class Installer(base.Installer):
    software_version = base.VERSION
    baseline_revision = base.BASELINE_REVISION
    baseline_pwa_version = base.BASELINE_VERSION
    release_label = "Assistant evolution"
    staging_suffix = ".assistant0240"

    def container(self, mode, *, running=False, database=None, image=False):
        if running and mode not in {"source", "database", "gateway"}:
            raise ValueError("Running API probes must be read-only")
        code = (self.bundle / "notification-container.py").read_text(encoding="utf-8")
        code = code.split('\nif __name__ == "__main__":', 1)[0]
        helper = (self.bundle / "assistant-release-container.py").read_text(encoding="utf-8")
        helper = helper.replace("from __future__ import annotations\n", "")
        code += "\n" + helper
        code += "\ntry:\n main(" + repr(mode) + ",json.loads(" + repr(json.dumps(self.manifest["container"])) + ")," + repr(database) + ")\n"
        code += "except Exception:\n raise SystemExit('Assistant release " + mode + " failed; private diagnostics withheld.') from None\n"
        if image:
            args = ["docker", "run", "--rm", "--network", "none", "-i", "--entrypoint", "python", base.IMAGE, "-"]
            return self.run(args, data=code.encode(), timeout=600).decode().strip()
        args = ("exec", "-T", "api", "python", "-") if running else (
            "run", "--rm", "--no-deps", "-T", "--entrypoint", "python", "api", "-")
        return self.compose(*args, data=code.encode(), timeout=600).decode().strip()

    def preflight(self):
        if self.manifest.get("gateway_catalog_version") != 1:
            raise ValueError("Gateway catalog contract missing")
        # Refuse an incompatible live gateway before creating a durable journal.
        if not (common.STATE / "journal.json").exists():
            if self.container("gateway", running=True) != "READY":
                raise ValueError("Compatible gateway required before API activation")
        super().preflight()
        # No production API stop or migration until the separately checked gateway is ready.
        if self.container("gateway", running=not self.journal.get("activated")) != "READY":
            raise ValueError("Compatible gateway required before API activation")
        nginx = Path("/etc/nginx/sites-available/khaneyar.conf")
        value = common.digest(nginx)
        if self.journal.get("nginx_sha256", value) != value:
            raise ValueError("Nginx changed during installation")
        self.save(nginx_sha256=value)

    def prepare_compose(self):
        # The current release already has the runtime mount. Preserve .env bytes exactly.
        before = self.config()
        path = common.DEPLOY / "docker-compose.release.json"
        value = json.loads(path.read_bytes())
        api = value["services"]["api"]
        api["image"] = base.IMAGE
        api["build"] = {"context": str(self.bundle / "api")}
        env_hash = common.digest(common.DEPLOY / ".env")
        common.atomic(path, json.dumps(value).encode())
        after = self.config()
        if common.compose_invariant(before) != common.compose_invariant(after):
            raise ValueError("Unrelated Compose settings changed")
        if common.digest(common.DEPLOY / ".env") != env_hash:
            raise ValueError("Private environment changed")
        self.save(env_after_sha256=env_hash, compose_after_sha256=common.digest(path))

    def backup_and_migrate(self):
        # Uploads are never modified; keep a protected archive in addition to the DB dump.
        import tarfile
        uploads = common.DEPLOY / "uploads"
        if uploads.exists():
            if uploads.is_symlink() or any(p.is_symlink() for p in uploads.rglob("*")):
                raise ValueError("Linked uploads preserved for review")
            with tarfile.open(self.backup / "uploads-before.tgz", "x:gz") as archive:
                archive.add(uploads, arcname="uploads")
        super().backup_and_migrate()

    def probe(self):
        super().probe()
        if self.container("gateway", running=True) != "READY":
            raise ValueError("Activated assistant gateway is not ready")
        if common.digest(Path("/etc/nginx/sites-available/khaneyar.conf")) != self.journal["nginx_sha256"]:
            raise ValueError("Unrelated nginx settings changed")


def main():
    # Reuse all three existing deployment/management locks and the durable journal.
    for path in (Path("/var/lock/khaneyar-release.lock"), common.BASE / ".web-upgrade.lock",
                 Path("/var/backups/khaneyar/management/.operation.lock")):
        if any(item.is_symlink() for item in (path, *path.parents)):
            raise ValueError("Linked installation lock path")
    base.home.main(Installer)


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print("Assistant upgrade stopped: " + type(error).__name__ + "; inspect protected log.", flush=True)
        raise SystemExit(1) from None
