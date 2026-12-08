"""Install KY-037 from exact 0.25.1 without running a database migration."""
from __future__ import annotations

import importlib.util
import json
import os
from pathlib import Path
import shutil
import sys
import tarfile
import tempfile

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("instant_savings_lifecycle", HERE / "upgrade-family-savings.py")
previous = importlib.util.module_from_spec(spec)
spec.loader.exec_module(previous)
base, common = previous.base, previous.common
base.VERSION, base.API_CONTRACT, base.MANAGEMENT_VERSION = "0.26.0", "0.18.0", "0.4.4"
base.BASELINE_VERSION = "0.25.1"
base.BASELINE_COMMIT = "d49ef0bf6452f238dab25b4c8cdad1692bf37d8b"
base.BASELINE_MANIFEST_SHA256 = "d198a0d73d48788c43a6c071d3670985cce5c66cd62d0ad89200169922f8e70e"
base.BASELINE_REVISION = base.REVISION = "0045_family_savings"
base.IMAGE = common.IMAGE = "khaneyar-api:v0.26.0"
base.PREVIOUS_STATE = Path("/var/lib/khaneyar/releases/savings-0.25.1")
common.STATE = Path("/var/lib/khaneyar/releases/instant-0.26.0")
common.BACKUPS = Path("/var/backups/khaneyar/instant-0.26.0")
base.home.REVISION = base.REVISION
NGINX = Path("/etc/nginx/sites-available/khaneyar.conf")


class Installer(previous.Installer):
    software_version, baseline_revision, baseline_pwa_version = "0.26.0", base.REVISION, "0.25.1"
    release_label, staging_suffix = "Instant interactions", ".instant0260"

    def container(self, mode, **kwargs):
        if mode not in {"source", "image", "database", "gateway"}:
            raise ValueError("This release only permits read-only container probes")
        return super().container(mode, **kwargs)

    def probe(self):
        base.Installer.probe(self)
        if self.container("gateway", running=True) != "READY":
            raise ValueError("Existing gateway is not ready after activation")
        if common.digest(NGINX) != self.journal["nginx_sha256"]:
            raise ValueError("Nginx configuration changed")

    def preflight(self):
        self.check = "exact release, unchanged schema and incoming file hashes"
        m = self.manifest
        fields = ("tag", "software_version", "api_source_contract", "baseline_manifest_sha256",
                  "baseline_tag", "baseline_commit", "baseline_pwa_version", "database_baseline_revision",
                  "database_revision", "database_migration_required", "management_version", "gateway_catalog_version")
        expected = ("v0.26.0", "0.26.0", "0.18.0", base.BASELINE_MANIFEST_SHA256, "v0.25.1",
                    base.BASELINE_COMMIT, "0.25.1", base.REVISION, base.REVISION, False, "0.4.4", 1)
        if tuple(m.get(key) for key in fields) != expected:
            raise ValueError("Unexpected instant-interactions release contract")
        contract = m["container"]
        if (contract["baseline_schema_sha256"] != contract["target_schema_sha256"]
                or contract["alembic_sha256"] != contract["baseline_alembic_sha256"]):
            raise ValueError("This release must not change or migrate the database schema")
        manifest_hash = common.digest(self.bundle / "validation.json")
        common.verify_tree(self.bundle, m["files_sha256"] | {"validation.json": manifest_hash})
        paths = (common.BASE, common.DEPLOY, common.CONFIG, common.PWA, common.STATE, common.BACKUPS,
                 common.BASE / "source", common.BASE / "web", common.DEPLOY / ".env",
                 common.DEPLOY / "docker-compose.release.json", common.DEPLOY / "management/runtime.json",
                 common.DEPLOY / "uploads", base.PREVIOUS_STATE, NGINX)
        for path in paths:
            if any(part.is_symlink() for part in (path, *path.parents)):
                raise ValueError("Linked installation path")
        self.cfg = json.loads(common.CONFIG.read_text(encoding="utf-8"))
        self.state_dir = Path(self.cfg.get("state_dir", ""))
        if (self.cfg.get("mode"), self.cfg.get("origin"), self.cfg.get("web_root"), self.state_dir) != (
                "production", "https://supp.khaanehyar.ir", str(common.BASE / "web"), base.IDENTITY_STATE):
            raise ValueError("Unexpected management configuration")
        if any(part.is_symlink() for part in (self.state_dir, *self.state_dir.parents)):
            raise ValueError("Linked management identity path")
        if json.loads((common.BASE / "web/version.json").read_text())["version"] != "0.4.4":
            raise ValueError("Installed management version differs")
        runtime = common.DEPLOY / "management/runtime.json"
        if not runtime.is_file() or runtime.stat().st_size > 4096:
            raise ValueError("Existing management runtime settings required")
        common.verify_tree(common.BASE / "source", m["management_source_sha256"], cache=True)
        current_web = common.tree(common.BASE / "web")
        if (any(current_web.get(name) != digest for name, digest in m["baseline_web_sha256"].items())
                or any(not name.startswith("assets/") for name in current_web.keys() - m["baseline_web_sha256"].keys())):
            raise ValueError("Installed management web differs")
        receipt_path = base.PREVIOUS_STATE / "journal.json"
        if receipt_path.is_symlink() or not receipt_path.is_file():
            raise ValueError("Completed 0.25.1 installation receipt required")
        receipt = json.loads(receipt_path.read_text())
        # 0.25.1 stores inventories directly; older web-only receipts used protected/new_pwa.
        # Accept only this exact baseline's complete direct-field receipt.
        if (receipt.get("phase"), receipt.get("manifest_sha256"), receipt.get("pwa_sha256"),
                receipt.get("management_web_sha256")) != (
                "completed", base.BASELINE_MANIFEST_SHA256, m["baseline_pwa_sha256"], current_web):
            raise ValueError("Completed exact 0.25.1 inventory differs")
        journal_path = common.STATE / "journal.json"
        if journal_path.is_symlink():
            raise ValueError("Linked installation journal")
        nginx_hash = common.digest(NGINX)
        if journal_path.exists():
            self.journal = json.loads(journal_path.read_text())
            if self.journal.get("manifest_sha256") != manifest_hash:
                raise ValueError("Another release owns the retained journal")
            self.backup = Path(self.journal["backup"])
            if (self.backup.parent != common.BACKUPS or not self.backup.is_dir() or self.backup.is_symlink()
                    or self.journal.get("phase") not in {"activated", "completed"}
                    or not self.journal.get("activated")):
                raise ValueError("Retained installation requires review")
            if self.journal["nginx_sha256"] != nginx_hash:
                raise ValueError("Nginx changed since activation")
            self.quiesced = True
        else:
            self.check = "installed 0.25.1 API, schema, files and gateway"
            self.system("is-active")
            common.verify_tree(common.PWA, m["baseline_pwa_sha256"])
            if self.container("source", running=True) != "BASELINE":
                raise ValueError("Installed API source differs from exact 0.25.1")
            if self.container("database", running=True) != base.REVISION:
                raise ValueError("Installed database differs from exact 0045")
            if self.container("gateway", running=True) != "READY":
                raise ValueError("Existing compatible gateway required")
            self.snapshot_identity(self.state_dir)
            for suffix in (self.staging_suffix + "-next", self.staging_suffix + "-before"):
                path = common.PWA.with_name(common.PWA.name + suffix)
                if path.exists() or path.is_symlink():
                    raise ValueError("Existing PWA stage or backup preserved")
            common.STATE.mkdir(parents=True, exist_ok=True, mode=0o700)
            common.BACKUPS.mkdir(parents=True, exist_ok=True, mode=0o700)
            self.backup = Path(tempfile.mkdtemp(prefix="before-0.26.0-", dir=common.BACKUPS))
            self.save(manifest_sha256=manifest_hash, backup=str(self.backup),
                      config_sha256=common.digest(common.CONFIG), pwa_sha256=m["pwa_sha256"],
                      management_source_sha256=m["management_source_sha256"], management_web_sha256=current_web,
                      runtime_sha256=common.digest(runtime), nginx_sha256=nginx_hash, phase="preflight")
        self.log = (self.backup / "install.log").open("ab", buffering=0)

    def backup_and_migrate(self):
        """Keep the established lifecycle hook, but never call migrate or Alembic."""
        print("2/5 Pausing services and making protected backups; schema 0045 is unchanged...", flush=True)
        self.system("stop")
        self.quiesced = True
        self.compose("stop", "api")
        self.save(identity_sha256=self.snapshot_identity(self.state_dir),
                  runtime_sha256=common.digest(common.DEPLOY / "management/runtime.json"))
        shutil.copytree(self.state_dir, self.backup / "management-state")
        shutil.copyfile(common.CONFIG, self.backup / "management-config.json")
        shutil.copytree(common.PWA, self.backup / "pwa-before")
        shutil.copyfile(common.DEPLOY / ".env", self.backup / "env-before")
        override = common.DEPLOY / "docker-compose.release.json"
        self.save(had_override=override.exists())
        if override.exists():
            shutil.copyfile(override, self.backup / "compose-before.json")
        uploads = common.DEPLOY / "uploads"
        if uploads.exists():
            if any(path.is_symlink() for path in uploads.rglob("*")):
                raise ValueError("Linked uploads preserved for review")
            with tarfile.open(self.backup / "uploads-before.tgz", "x:gz") as archive:
                archive.add(uploads, arcname="uploads")
        dump = self.backup / "database-before.dump"
        with dump.open("xb") as stream:
            self.compose("exec", "-T", "db", "sh", "-c",
                         'exec pg_dump -Fc -U "$POSTGRES_USER" -d "$POSTGRES_DB"', output=stream, timeout=1800)
            stream.flush()
            os.fsync(stream.fileno())
        if dump.stat().st_size < 64:
            raise ValueError("Protected database backup is incomplete")
        # Validate the archive without restoring or modifying the live database.
        with dump.open("rb") as stream:
            self.compose("exec", "-T", "db", "pg_restore", "--list", data=stream.read(), output=self.log, timeout=1800)
        self.prepare_compose()
        if self.container("source") != "NEW" or self.container("database") != base.REVISION:
            raise ValueError("Staged API or unchanged database schema differs")
        self.save(database_migration_executed=False, phase="prepared")
        print("3/5 Database backup verified; schema 0045 preserved without migrations.", flush=True)


def main():
    if os.geteuid() != 0 or len(sys.argv) != 2:
        raise SystemExit("Run as root with the verified instant-interactions bundle")
    for tool in ("docker", "systemctl"):
        if not shutil.which(tool):
            raise ValueError("Required installation tool missing: " + tool)
    # Reuse the exact existing root-owned alias/same-inode locks.
    previous.Installer = Installer
    previous.main()


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print("Instant-interactions upgrade stopped: " + type(error).__name__ + "; preserve protected backups/logs.", flush=True)
        raise SystemExit(1) from None
