"""Install the checked PWA 0.20.0/API 0.15.0 notification release."""
from __future__ import annotations

import contextlib
import importlib.util
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from urllib.parse import quote
from urllib.request import Request, urlopen

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("notification_home2_base", HERE / "upgrade-home2.py")
home = importlib.util.module_from_spec(spec)
spec.loader.exec_module(home)
common = home.common

VERSION = "0.20.0"
API_CONTRACT = "0.15.0"
MANAGEMENT_VERSION = "0.4.3"
BASELINE_VERSION = "0.19.0"
BASELINE_COMMIT = "bb05add3f01161fec876dd7f35dd0ac6da0bd9cd"
BASELINE_MANIFEST_SHA256 = "25ebb8aa8f75f88a12b784ce0e4769bd355a063d84e15dc73c0f017d215b0e0b"
BASELINE_REVISION = "0042_meal_inventory_links"
REVISION = "0043_notification_openings"
IMAGE = "khaneyar-api:v" + VERSION
IDENTITY_STATE = Path("/var/lib/khaneyar-management")
PREVIOUS_STATE = Path("/var/lib/khaneyar/releases/visual-0.19.0")

common.STATE = Path("/var/lib/khaneyar/releases/notification-" + VERSION)
common.BACKUPS = Path("/var/backups/khaneyar/notification-" + VERSION)
common.IMAGE = IMAGE
home.REVISION = REVISION


class Installer(home.Installer):
    software_version = VERSION
    baseline_revision = BASELINE_REVISION
    baseline_pwa_version = BASELINE_VERSION
    release_label = "Notifications"
    staging_suffix = ".notify020"

    def container(self, mode, *, running=False, database=None, image=False):
        if running and mode not in {"source", "database"}:
            raise ValueError("Running API supports read-only verification only")
        helper = (self.bundle / "notification-container.py").read_text(encoding="utf-8")
        helper = helper.split('\nif __name__ == "__main__":', 1)[0]
        code = helper + "\ntry:\n main(" + repr(mode) + ",json.loads(" + repr(
            json.dumps(self.manifest["container"])) + ")," + repr(database) + ")\n"
        code += "except Exception:\n raise SystemExit('Notification release " + mode + " failed; private diagnostics withheld.') from None\n"
        if image:
            return self.run(["docker", "run", "--rm", "--network", "none", "-i", "--entrypoint", "python",
                             IMAGE, "-"], data=code.encode(), timeout=600).decode().strip()
        arguments = ("exec", "-T", "api", "python", "-") if running else (
            "run", "--rm", "--no-deps", "-T", "--entrypoint", "python", "api", "-")
        return self.compose(*arguments, data=code.encode(), timeout=600).decode().strip()

    def preflight(self):
        self.check = "release contract and complete incoming file hashes"
        m = self.manifest
        if (m.get("tag"), m.get("software_version"), m.get("api_source_contract"),
                m.get("baseline_manifest_sha256"),
                m.get("baseline_tag"), m.get("baseline_commit"), m.get("baseline_pwa_version"),
                m.get("database_baseline_revision"), m.get("database_revision"),
                m.get("database_migration_required"), m.get("management_version")) != (
                "v" + VERSION, VERSION, API_CONTRACT, BASELINE_MANIFEST_SHA256,
                "v" + BASELINE_VERSION, BASELINE_COMMIT,
                BASELINE_VERSION, BASELINE_REVISION, REVISION, True, MANAGEMENT_VERSION):
            raise ValueError("Unexpected notification release contract")
        manifest_hash = common.digest(self.bundle / "validation.json")
        common.verify_tree(self.bundle, m["files_sha256"] | {"validation.json": manifest_hash})
        for path in (common.BASE, common.DEPLOY, common.CONFIG, common.PWA, common.STATE, common.BACKUPS,
                     common.BASE / "source", common.BASE / "web", common.DEPLOY / ".env",
                     common.DEPLOY / "docker-compose.release.json", common.DEPLOY / "management/runtime.json",
                     PREVIOUS_STATE):
            if any(item.is_symlink() for item in (path, *path.parents)):
                raise ValueError("Linked installation path")
        self.cfg = json.loads(common.CONFIG.read_text(encoding="utf-8"))
        self.state_dir = Path(self.cfg.get("state_dir", ""))
        if (self.cfg.get("mode"), self.cfg.get("origin"), self.cfg.get("web_root"), self.state_dir) != (
                "production", "https://supp.khaanehyar.ir", str(common.BASE / "web"),
                IDENTITY_STATE):
            raise ValueError("Unexpected management configuration")
        if any(item.is_symlink() for item in (self.state_dir, *self.state_dir.parents)):
            raise ValueError("Linked management identity path")
        if json.loads((common.BASE / "web/version.json").read_text()).get("version") != MANAGEMENT_VERSION:
            raise ValueError("Installed management version differs")
        runtime = common.DEPLOY / "management/runtime.json"
        if runtime.is_symlink() or not runtime.is_file() or runtime.stat().st_size > 4096:
            raise ValueError("Existing management runtime settings are missing or linked")
        self.check = "installed management 0.4.3 baseline and active service"
        common.verify_tree(common.BASE / "source", m["management_source_sha256"], cache=True)
        current_web = common.tree(common.BASE / "web")
        if (any(current_web.get(name) != digest for name, digest in m["baseline_web_sha256"].items())
                or any(not name.startswith("assets/") for name in current_web.keys() - m["baseline_web_sha256"].keys())):
            raise ValueError("Installed management web differs from 0.4.3 baseline")
        previous_path = PREVIOUS_STATE / "journal.json"
        if previous_path.is_symlink() or not previous_path.is_file():
            raise ValueError("Completed 0.19.0 installation journal is required")
        previous = json.loads(previous_path.read_text())
        if ((previous.get("phase"), previous.get("manifest_sha256"), previous.get("new_pwa")) != (
                "completed", BASELINE_MANIFEST_SHA256, m["baseline_pwa_sha256"])
                or previous.get("protected", {}).get("management_web") != current_web):
            raise ValueError("Completed 0.19.0 installation inventory differs")

        common.STATE.mkdir(parents=True, exist_ok=True, mode=0o700)
        journal_path = common.STATE / "journal.json"
        if journal_path.is_symlink():
            raise ValueError("Linked notification installation journal")
        if journal_path.exists():
            self.journal = json.loads(journal_path.read_text(encoding="utf-8"))
            if self.journal.get("manifest_sha256") != manifest_hash:
                raise ValueError("Another release owns the retained journal")
            self.backup = Path(self.journal["backup"])
            if self.backup.parent != common.BACKUPS or not self.backup.is_dir() or self.backup.is_symlink():
                raise ValueError("Invalid retained backup path")
            if self.journal.get("phase") not in {"activated", "completed"}:
                raise ValueError("Retained installation phase requires review")
            if not self.journal.get("activated"):
                raise ValueError("Incomplete pre-activation attempt requires review")
            self.quiesced = True
        else:
            self.system("is-active")
            self.check = "installed PWA 0.19.0, API source 0.14.0, and database revision 0042"
            common.verify_tree(common.PWA, m["baseline_pwa_sha256"])
            if self.container("source", running=True) != "BASELINE":
                raise ValueError("Installed API source differs from the exact 0.14.0 baseline")
            if self.container("database", running=True) != BASELINE_REVISION:
                raise ValueError("Installed database differs from revision 0042")
            self.snapshot_identity(self.state_dir)
            for suffix in (self.staging_suffix + "-next", self.staging_suffix + "-before"):
                path = common.PWA.with_name(common.PWA.name + suffix)
                if path.exists() or path.is_symlink():
                    raise ValueError("Existing PWA stage or backup was preserved")
            common.BACKUPS.mkdir(parents=True, exist_ok=True, mode=0o700)
            self.backup = Path(tempfile.mkdtemp(prefix="before-" + VERSION + "-", dir=common.BACKUPS))
            self.save(manifest_sha256=manifest_hash, backup=str(self.backup),
                      config_sha256=common.digest(common.CONFIG), pwa_sha256=m["pwa_sha256"],
                      management_source_sha256=m["management_source_sha256"],
                      management_web_sha256=current_web,
                      runtime_sha256=common.digest(runtime), phase="preflight")
        self.log = (self.backup / "install.log").open("ab", buffering=0)

    def backup_and_migrate(self):
        print("2/5 Pausing services and creating protected backups...", flush=True)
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
        with (self.backup / "database-before.dump").open("xb") as stream:
            self.compose("exec", "-T", "db", "sh", "-c",
                         'exec pg_dump -Fc -U "$POSTGRES_USER" -d "$POSTGRES_DB"',
                         output=stream, timeout=1800)
            stream.flush()
            os.fsync(stream.fileno())
        self.prepare_compose()
        restore = "khaneyar_notification_restore_" + os.urandom(8).hex()
        self.compose("exec", "-T", "db", "sh", "-c",
                     'exec createdb -U "$POSTGRES_USER" -T template0 "$1"', "_", restore)
        self.created_restore = restore
        with (self.backup / "database-before.dump").open("rb") as stream:
            result = subprocess.run(["docker", "compose", "exec", "-T", "db", "sh", "-c",
                                     'exec pg_restore --exit-on-error --single-transaction -U "$POSTGRES_USER" -d "$1"',
                                     "_", restore], stdin=stream, stdout=self.log, stderr=self.log,
                                    cwd=common.DEPLOY, timeout=1800)
        if result.returncode or self.container("database", database=restore) != BASELINE_REVISION:
            raise ValueError("Protected backup restore verification failed")
        if self.container("migrate", database=restore) != "MIGRATED":
            raise ValueError("Migration rehearsal on the restored temporary database failed")
        self.drop_restore()
        if self.container("database") != BASELINE_REVISION:
            raise ValueError("Live schema changed during migration rehearsal")
        print(f"3/5 Database backup restored and migration {REVISION} rehearsed; applying the checked additive migration...",
              flush=True)
        if self.container("migrate") != "MIGRATED":
            raise ValueError("Migration 0043 did not complete")
        self.save(phase="migrated")

    def unchanged_management(self):
        common.verify_tree(common.BASE / "source", self.journal["management_source_sha256"], cache=True)
        common.verify_tree(common.BASE / "web", self.journal["management_web_sha256"])
        if common.digest(common.DEPLOY / "management/runtime.json") != self.journal["runtime_sha256"]:
            raise ValueError("Management runtime settings changed")
        if common.digest(common.CONFIG) != self.journal["config_sha256"]:
            raise ValueError("Management configuration changed")
        if self.snapshot_identity(self.state_dir) != self.journal["identity_sha256"]:
            raise ValueError("Management accounts or TOTP identity changed")

    def probe(self):
        self.unchanged_management()
        common.verify_tree(common.PWA, self.manifest["pwa_sha256"])
        self.check = "activated API source, migration and health"
        if self.container("source", running=True) != "NEW" or self.container("database", running=True) != REVISION:
            raise ValueError("Activated API source or database revision differs")
        for attempt in range(30):
            try:
                with urlopen("http://127.0.0.1:8000/api/v1/healthz", timeout=3) as response:
                    health = json.load(response)
                if health.get("status") != "ok" or health.get("feature_controls") != "v1" or health.get("ai_controls") != "v1":
                    raise ValueError("API health/control contract differs")
                break
            except (OSError, ValueError):
                if attempt == 29:
                    raise ValueError("Activated API did not become healthy") from None
                time.sleep(1)
        helper = self.bundle / "management/upgrade-management-web.py"
        spec = importlib.util.spec_from_file_location("notification_management_probe", helper)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        module.probe(self.cfg["origin"], MANAGEMENT_VERSION)

        version_url = "https://pwa.khaanehyar.ir/version.json"
        request = Request(version_url, headers={"Cache-Control": "no-cache"})
        with urlopen(request, timeout=20) as response:
            if json.load(response).get("version") != VERSION:
                raise ValueError("Public PWA version differs")
        for name, expected in self.manifest["pwa_sha256"].items():
            if name != "index.html" and not name.endswith((".js", ".css")):
                continue
            request = Request("https://pwa.khaanehyar.ir/" + quote(name) + "?verify=" + VERSION,
                              headers={"Cache-Control": "no-cache"})
            with urlopen(request, timeout=30) as response:
                if __import__("hashlib").sha256(response.read()).hexdigest() != expected:
                    raise ValueError("Public PWA file differs: " + name)

    def apply(self):
        try:
            self.preflight()
            self.check = "offline API image build and exact source verification"
            if not self.journal.get("activated"):
                print("1/5 Building from the exact installed API image without dependency downloads...", flush=True)
                container_id = self.compose("ps", "-q", "api").decode().strip()
                image_id = self.run(["docker", "inspect", "--format", "{{.Image}}", container_id]).decode().strip()
                self.save(previous_image=image_id)
                baseline_tag = "khaneyar-api:" + VERSION + "-baseline"
                self.run(["docker", "image", "tag", image_id, baseline_tag])
                self.run(["docker", "build", "--pull=false", "--network=none", "--build-arg",
                          "KHANEYAR_BASE=" + baseline_tag, "-t", IMAGE, str(self.bundle / "api")],
                         output=self.log, timeout=600)
                if self.container("image", image=True) != "VERIFIED":
                    raise ValueError("API image verification failed")
                self.stage()
                self.check = "protected database backup and migration rehearsal"
                self.backup_and_migrate()
                self.check = "PWA staging and activation"
                self.swap()
                self.save(activated=True, phase="activated")
            else:
                if (common.digest(common.DEPLOY / ".env") != self.journal["env_after_sha256"] or
                        common.digest(common.DEPLOY / "docker-compose.release.json") != self.journal["compose_after_sha256"]):
                    raise ValueError("Activated Compose settings changed")
                self.unchanged_management()
                common.verify_tree(common.PWA, self.manifest["pwa_sha256"])
                if self.container("source") != "NEW" or self.container("database") != REVISION:
                    raise ValueError("Activated API source or schema differs")
            print("4/5 Starting the checked API and existing management service...", flush=True)
            self.compose("up", "-d", "--no-deps", "--no-build", "--pull", "never", "api")
            self.system("start")
            self.check = "API, management identity and public PWA verification"
            self.probe()
            self.save(phase="completed")
            print("5/5 UPGRADE COMPLETE: KhanehYar PWA " + VERSION + "; API source contract " + API_CONTRACT
                  + "; database " + REVISION + "; management " + MANAGEMENT_VERSION + " preserved.", flush=True)
            print("Protected backup/log: " + str(self.backup), flush=True)
        except BaseException:
            if self.created_restore:
                with contextlib.suppress(Exception):
                    self.drop_restore()
            if getattr(self, "quiesced", False):
                if getattr(self, "journal", {}).get("activated"):
                    with contextlib.suppress(Exception):
                        self.compose("stop", "api")
                    with contextlib.suppress(Exception):
                        self.system("stop")
                    print("MAINTENANCE: activation began; services remain OFF. Rerun this same verified installer. "
                          "No database restore or downgrade was attempted.", flush=True)
                else:
                    try:
                        self.restore_before_activation()
                        self.save(phase="failed-before-activation")
                        print("Previous PWA/API and services restored; additive schema retained; inspect the protected log.",
                              flush=True)
                    except Exception:
                        with contextlib.suppress(Exception):
                            self.compose("stop", "api")
                        with contextlib.suppress(Exception):
                            self.system("stop")
            if getattr(self, "backup", None):
                print("Protected backup/log: " + str(self.backup), flush=True)
            print("Stopped during: " + getattr(self, "check", "preflight"), flush=True)
            raise
        finally:
            if getattr(self, "log", None):
                self.log.close()


def main():
    import fcntl

    if os.geteuid() != 0 or len(sys.argv) != 2:
        raise SystemExit("Run as root in VNC: python3 upgrade-notification.py EXTRACTED_BUNDLE")
    os.umask(0o077)
    for tool in ("docker", "systemctl"):
        if not shutil.which(tool):
            raise ValueError("Required installation tool missing: " + tool)
    with contextlib.ExitStack() as stack:
        for path in (Path("/var/lock/khaneyar-release.lock"), common.BASE / ".web-upgrade.lock",
                     Path("/var/backups/khaneyar/management/.operation.lock")):
            if any(item.is_symlink() for item in (path, *path.parents)):
                raise ValueError("Linked installation lock path")
            stream = stack.enter_context(path.open("a"))
            fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
        Installer(Path(sys.argv[1]).resolve(strict=True)).apply()


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print("Notification upgrade stopped: " + type(error).__name__ + "; inspect the protected log.",
              file=sys.stderr)
        raise SystemExit(1) from None
