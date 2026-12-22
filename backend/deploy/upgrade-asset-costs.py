"""Install PWA 0.39.0 / API 0.21.0 / management web 0.4.5 from installed 0.38.1."""
from __future__ import annotations

import contextlib
import hashlib
import importlib.util
import json
import os
import shutil
import stat
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from urllib.parse import quote
from urllib.request import Request, urlopen

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("sections_home2_base", HERE / "upgrade-home2.py")
home = importlib.util.module_from_spec(spec)
spec.loader.exec_module(home)
common = home.common

VERSION = "0.39.0"
API_CONTRACT = "0.21.0"
MANAGEMENT_VERSION = "0.4.5"
BASELINE_VERSION = "0.38.1"
BASELINE_COMMIT = "2df8fd9aa17b8a85ce13d12c8e0331e638b50854"
BASELINE_MANIFEST_SHA256 = "1fd4615c8f78ec39b3f0204088a954ad0f7119eef2d3277815f315193e7956a0"
BASELINE_REVISION = "0047_meal_images"
REVISION = "0048_transaction_allocations"
IMAGE = "khaneyar-api:v" + VERSION
IDENTITY_STATE = Path("/var/lib/khaneyar-management")
PREVIOUS_STATE = Path("/var/lib/khaneyar/releases/refinement-0.38.1")
NGINX = Path("/etc/nginx/sites-available/khaneyar.conf")

common.STATE = Path("/var/lib/khaneyar/releases/asset-costs-" + VERSION)
common.BACKUPS = Path("/var/backups/khaneyar/asset-costs-" + VERSION)
common.IMAGE = IMAGE
home.REVISION = REVISION


def dump_digest(path):
    digest = hashlib.sha256()
    with path.open('rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(block)
    return digest.hexdigest()


class Installer(home.Installer):
    software_version = VERSION
    baseline_revision = BASELINE_REVISION
    baseline_pwa_version = BASELINE_VERSION
    release_label = "Asset costs"
    staging_suffix = ".assetcosts0390"

    def protected(self):
        return {
            "identity": self.snapshot_identity(self.state_dir),
            "config": common.digest(common.CONFIG),
            "environment": common.digest(common.DEPLOY / ".env"),
            "override": common.digest(common.DEPLOY / "docker-compose.release.json"),
            "runtime": common.digest(common.DEPLOY / "management/runtime.json"),
            "nginx": common.digest(NGINX),
            "management_source": common.tree(common.BASE / "source", cache=True),
            "management_web": common.tree(common.BASE / "web"),
        }

    def container(self, mode, *, running=False, database=None, image=False):
        if running and mode not in {"source", "database"}:
            raise ValueError("Running API supports read-only verification only")
        code = (self.bundle / "notification-container.py").read_text(encoding="utf-8")
        code = code.split('\nif __name__ == "__main__":', 1)[0]
        helper = (self.bundle / "photos-container.py").read_text(encoding="utf-8")
        helper = helper.replace("from __future__ import annotations\n", "")
        code += "\n" + helper
        extra = (self.bundle / "asset-costs-container.py").read_text(encoding="utf-8")
        extra = extra.replace("from __future__ import annotations\n", "")
        code += "\n" + extra
        code += "\ntry:\n allocation_main(" + repr(mode) + ",json.loads(" + repr(json.dumps(self.manifest["container"])) + ")," + repr(database) + ")\n"
        code += "except Exception:\n raise SystemExit('Asset costs release " + mode + " failed; private diagnostics withheld.') from None\n"
        if image:
            return self.run(["docker", "run", "--rm", "--network", "none", "-i", "--entrypoint", "python", IMAGE, "-"],
                            data=code.encode(), timeout=600).decode().strip()
        arguments = ("exec", "-T", "api", "python", "-") if running else (
            "run", "--rm", "--no-deps", "-T", "--entrypoint", "python", "api", "-")
        return self.compose(*arguments, data=code.encode(), timeout=600).decode().strip()

    def preflight(self):
        self.check = "release contract and complete incoming file hashes"
        m = self.manifest
        if (m.get("tag"), m.get("software_version"), m.get("api_source_contract"),
                m.get("management_version"), m.get("baseline_manifest_sha256"),
                m.get("baseline_tag"), m.get("baseline_commit"), m.get("baseline_pwa_version"),
                m.get("database_baseline_revision"), m.get("database_revision"),
                m.get("database_migration_required"), m.get("deployment_scope"),
                m.get("api_source_unchanged")) != (
                "v" + VERSION, VERSION, API_CONTRACT, MANAGEMENT_VERSION,
                BASELINE_MANIFEST_SHA256, "v" + BASELINE_VERSION, BASELINE_COMMIT,
                BASELINE_VERSION, BASELINE_REVISION, REVISION, True, "pwa-api", False):
            raise ValueError("Unexpected asset allocation release contract")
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
        runtime = common.DEPLOY / "management/runtime.json"
        if runtime.is_symlink() or not runtime.is_file() or runtime.stat().st_size > 4096:
            raise ValueError("Existing management runtime settings are missing or linked")

        self.check = "installed management source and completed 0.38.1 baseline"
        common.verify_tree(common.BASE / "source", m["management_source_sha256"], cache=True)
        current_web = common.tree(common.BASE / "web")
        previous_path = PREVIOUS_STATE / "journal.json"
        if previous_path.is_symlink() or not previous_path.is_file():
            raise ValueError("Completed 0.38.1 installation journal is required")
        previous = json.loads(previous_path.read_text(encoding="utf-8"))
        if ((previous.get("phase"), previous.get("manifest_sha256"), previous.get("new_pwa"),
             previous.get("private_backup_verified"), previous.get("database_migration_executed"),
             previous.get("activated")) != (
                "completed", BASELINE_MANIFEST_SHA256, m["baseline_pwa_sha256"], True, False, True)):
            raise ValueError("Completed 0.38.1 installation journal differs")
        previous_protected = previous.get("protected")
        if (not isinstance(previous_protected, dict)
                or not isinstance(previous_protected.get("identity"), str)
                or not previous_protected.get("identity")
                or not isinstance(previous_protected.get("runtime"), str)
                or not previous_protected.get("runtime")):
            raise ValueError("Completed 0.38.1 journal is missing protected state")
        current_protected = self.protected()
        if any(previous_protected.get(key) != current_protected.get(key)
               for key in ("config", "environment", "nginx", "management_source", "management_web")):
            raise ValueError("Installed protected state differs from completed 0.38.1 journal")

        common.STATE.mkdir(parents=True, exist_ok=True, mode=0o700)
        journal_path = common.STATE / "journal.json"
        if journal_path.is_symlink():
            raise ValueError("Linked allocation installation journal")
        if journal_path.exists():
            self.journal = json.loads(journal_path.read_text(encoding="utf-8"))
            if self.journal.get("manifest_sha256") != manifest_hash:
                raise ValueError("Another release owns the retained journal")
            self.backup = Path(self.journal["backup"])
            if self.backup.parent != common.BACKUPS or not self.backup.is_dir() or self.backup.is_symlink():
                raise ValueError("Invalid retained backup path")
            if self.journal.get("phase") not in {"migrating", "activated", "completed"}:
                raise ValueError("Retained installation phase requires review")
            if not self.journal.get("activated"):
                raise ValueError("Incomplete pre-activation attempt requires review")
            if not self.journal.get('private_backup_verified'):
                raise ValueError('Missing verified backup')
        else:
            if previous_protected.get('override') != current_protected['override']:
                raise ValueError('Installed Compose settings differ from baseline')
            self.system("is-active")
            if json.loads((common.BASE / "web/version.json").read_text(encoding="utf-8")).get("version") != MANAGEMENT_VERSION:
                raise ValueError("Installed management version differs from 0.4.5")
            if (any(current_web.get(name) != digest for name, digest in m["baseline_web_sha256"].items())
                    or any(not name.startswith("assets/") for name in current_web.keys() - m["baseline_web_sha256"].keys())):
                raise ValueError("Installed management web differs from the 0.4.5 baseline")
            self.check = "installed PWA 0.38.1, API source 0.20.0 and database revision 0047"
            common.verify_tree(common.PWA, m["baseline_pwa_sha256"])
            if json.loads((common.PWA / "version.json").read_text(encoding="utf-8")).get("version") != BASELINE_VERSION:
                raise ValueError("Installed PWA version differs from 0.38.1")
            if self.container("source", running=True) != "BASELINE":
                raise ValueError("Installed API source differs from the exact 0.20.0 baseline")
            if self.container("database", running=True) != BASELINE_REVISION:
                raise ValueError("Installed database differs from revision 0047")
            self.snapshot_identity(self.state_dir)
            for path in (common.PWA.with_name(common.PWA.name + self.staging_suffix + "-next"),
                         common.PWA.with_name(common.PWA.name + self.staging_suffix + "-before")):
                if path.exists() or path.is_symlink():
                    raise ValueError("Existing stage or backup was preserved")
            common.BACKUPS.mkdir(parents=True, exist_ok=True, mode=0o700)
            self.backup = Path(tempfile.mkdtemp(prefix="before-" + VERSION + "-", dir=common.BACKUPS))
            self.save(manifest_sha256=manifest_hash, backup=str(self.backup),
                      config_sha256=common.digest(common.CONFIG), pwa_sha256=m["pwa_sha256"],
                      management_source_sha256=m["management_source_sha256"],
                      management_web_sha256=current_web,
                      old_pwa=m["baseline_pwa_sha256"], new_pwa=m["pwa_sha256"],
                      runtime_sha256=common.digest(runtime),
                      nginx_sha256=common.digest(NGINX), phase="preflight",
                      private_backup_verified=False, database_migration_executed=False)
        self.log = (self.backup / "install.log").open("ab", buffering=0)

    def stage(self):
        stage = common.PWA.with_name(common.PWA.name + self.staging_suffix + "-next")
        if stage.exists() or stage.is_symlink():
            raise ValueError("Existing PWA staging directory preserved")
        shutil.copytree(self.bundle / "pwa", stage)
        for path in [stage, *stage.rglob("*")]:
            path.chmod(0o755 if path.is_dir() else 0o644)
        common.verify_tree(stage, self.manifest["pwa_sha256"])

    def prepare_compose(self):
        before = self.config()
        path = common.DEPLOY / "docker-compose.release.json"
        value = json.loads(path.read_bytes())
        api = value["services"]["api"]
        api["image"] = IMAGE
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
        print("2/5 Pausing management/API and saving protected backups...", flush=True)
        self.system("stop")
        self.quiesced = True
        self.compose("stop", "api")
        self.save(identity_sha256=self.snapshot_identity(self.state_dir),
                  runtime_sha256=common.digest(common.DEPLOY / "management/runtime.json"))
        shutil.copytree(self.state_dir, self.backup / "management-state")
        shutil.copyfile(common.CONFIG, self.backup / "management-config.json")
        shutil.copytree(common.PWA, self.backup / "pwa-before")
        shutil.copytree(common.BASE / "web", self.backup / "management-web-before")
        shutil.copyfile(common.DEPLOY / "management/runtime.json", self.backup / "runtime-before.json")
        shutil.copyfile(common.DEPLOY / ".env", self.backup / "env-before")
        override = common.DEPLOY / "docker-compose.release.json"
        saved = self.backup / 'compose-before.json'
        shutil.copyfile(override, saved)
        if common.digest(saved) != common.digest(override):
            raise ValueError('Compose backup differs')
        self.save(compose_backup_sha256=common.digest(saved))
        uploads = common.DEPLOY / "uploads"
        if uploads.exists():
            import tarfile
            if uploads.is_symlink() or any(p.is_symlink() for p in uploads.rglob("*")):
                raise ValueError("Linked uploads preserved for review")
            with tarfile.open(self.backup / "uploads-before.tgz", "x:gz") as archive:
                archive.add(uploads, arcname="uploads")
        with (self.backup / "database-before.dump").open("xb") as stream:
            self.compose("exec", "-T", "db", "sh", "-c",
                         'exec pg_dump -Fc -U "$POSTGRES_USER" -d "$POSTGRES_DB"',
                         output=stream, timeout=1800)
            stream.flush()
            os.fsync(stream.fileno())
        self.prepare_compose()
        restore = "khaneyar_notification_restore_assets_" + os.urandom(8).hex()
        self.compose("exec", "-T", "db", "sh", "-c",
                     'exec createdb -U "$POSTGRES_USER" -T template0 "$1"', "_", restore)
        self.created_restore = restore
        with (self.backup / "database-before.dump").open("rb") as stream:
            result = subprocess.run(["docker", "compose", "exec", "-T", "db", "sh", "-c",
                                     'exec pg_restore --exit-on-error --single-transaction -U "$POSTGRES_USER" -d "$1"',
                                     "_", restore], stdin=stream, stdout=self.log, stderr=subprocess.DEVNULL,
                                    cwd=common.DEPLOY, timeout=1800)
        if result.returncode or self.container('database', database=restore) != BASELINE_REVISION:
            raise ValueError('Protected backup restore verification failed')
        self.check = '0048 rehearsal and application privileges'
        if (self.container('migrate', database=restore) != 'MIGRATED' or
                self.container('database', database=restore) != REVISION):
            raise ValueError('Rehearsal failed')
        self.drop_restore()
        if self.container('database') != BASELINE_REVISION:
            raise ValueError('Unexpected live database revision')
        self.unchanged_management()
        print('3/5 Backup restored; 0047 -> 0048 rehearsal and grants verified.', flush=True)
        checksum = dump_digest(self.backup / 'database-before.dump')
        self.save(activated=True, phase='migrating', private_backup_verified=True,
                  protected=self.protected(), backup_sha256=checksum)

    def activate(self):
        if self.journal['phase'] == 'migrating':
            self.check = 'verified live migration and PWA swap'
            if dump_digest(self.backup / 'database-before.dump') != self.journal['backup_sha256']:
                raise ValueError('Backup changed')
            self.quiesced = True
            self.system('stop')
            self.compose('stop','api')
            self.unchanged_management()
            if self.container('migrate') not in ('MIGRATED','ALREADY') or self.container('database') != REVISION:
                raise ValueError('Allocation upgrade failed')
            self.save(database_migration_executed=True)
            previous = common.PWA.with_name(common.PWA.name + self.staging_suffix + '-before')
            stage = common.PWA.with_name(common.PWA.name + self.staging_suffix + '-next')
            if previous.is_symlink() or stage.is_symlink():
                raise ValueError('Linked PWA staging path')
            if not previous.exists():
                common.verify_tree(common.PWA, self.manifest['baseline_pwa_sha256'])
                common.verify_tree(stage, self.manifest['pwa_sha256'])
                common.PWA.rename(previous)
            common.verify_tree(previous, self.manifest['baseline_pwa_sha256'])
            if not common.PWA.exists():
                common.verify_tree(stage, self.manifest['pwa_sha256'])
                stage.rename(common.PWA)
            common.verify_tree(common.PWA, self.manifest['pwa_sha256'])
            self.save(phase='activated')

    def unchanged_management(self):
        if self.journal.get("protected") is not None:
            if self.protected() != self.journal["protected"]:
                raise ValueError("Protected management or configuration state changed")
            return
        common.verify_tree(common.BASE / "source", self.journal["management_source_sha256"], cache=True)
        common.verify_tree(common.BASE / "web", self.journal["management_web_sha256"])
        if common.digest(common.DEPLOY / "management/runtime.json") != self.journal["runtime_sha256"]:
            raise ValueError("Management runtime settings changed")
        if common.digest(common.CONFIG) != self.journal["config_sha256"]:
            raise ValueError("Management configuration changed")
        if self.snapshot_identity(self.state_dir) != self.journal["identity_sha256"]:
            raise ValueError("Management accounts or TOTP identity changed")
        if common.digest(NGINX) != self.journal["nginx_sha256"]:
            raise ValueError("Unrelated nginx settings changed")

    def probe(self):
        self.unchanged_management()
        common.verify_tree(common.PWA, self.manifest["pwa_sha256"])
        self.check = "activated API source, schema and health"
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
        spec = importlib.util.spec_from_file_location("refinement_management_probe", helper)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        module.probe(self.cfg["origin"], MANAGEMENT_VERSION)

        def public_json(url):
            request = Request(url, headers={"Cache-Control": "no-cache"})
            with urlopen(request, timeout=20) as response:
                return json.load(response)

        if public_json("https://pwa.khaanehyar.ir/version.json").get("version") != VERSION:
            raise ValueError("Public PWA version differs")
        for name, expected in self.manifest["pwa_sha256"].items():
            if name != "index.html" and not name.endswith((".js", ".css")):
                continue
            request = Request("https://pwa.khaanehyar.ir/" + quote(name) + "?verify=" + VERSION,
                              headers={"Cache-Control": "no-cache"})
            with urlopen(request, timeout=30) as response:
                if hashlib.sha256(response.read()).hexdigest() != expected:
                    raise ValueError("Public PWA file differs: " + name)
        if public_json("https://supp.khaanehyar.ir/management/version.json").get("version") != MANAGEMENT_VERSION:
            raise ValueError("Public management version differs")
        health = public_json("https://api.khaanehyar.ir/api/v1/healthz")
        if (health.get("status"), health.get("feature_controls"), health.get("ai_controls")) != ("ok", "v1", "v1"):
            raise ValueError("Public API health differs")
        config = public_json("https://api.khaanehyar.ir/api/v1/auth/config")
        if (type(config.get("maintenance")) is not bool or type(config.get("assistant_enabled")) is not bool
                or "otp_enabled" not in config or "password_reset_enabled" not in config):
            raise ValueError("Public runtime configuration differs")

    def restore_before_activation(self):
        previous = common.PWA.with_name(common.PWA.name + self.staging_suffix + "-before")
        if previous.exists():
            common.verify_tree(previous, self.manifest["baseline_pwa_sha256"])
            if common.PWA.exists():
                common.PWA.rename(common.PWA.with_name(common.PWA.name + self.staging_suffix + "-failed-" + os.urandom(4).hex()))
            previous.rename(common.PWA)
        if self.journal.get('compose_backup_sha256'):
            saved = self.backup / 'compose-before.json'
            if common.digest(saved) != self.journal['compose_backup_sha256']:
                raise ValueError('Compose backup differs')
            common.atomic(common.DEPLOY / 'docker-compose.release.json', saved.read_bytes())
        self.compose("up", "-d", "--no-deps", "--no-build", "--pull", "never", "api")
        self.system("start")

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
                self.check = "protected database backup and restore verification"
                self.backup_and_migrate()
            else:
                self.unchanged_management()
                if self.container('source') != 'NEW':
                    raise ValueError('Unexpected API on resume')
            self.activate()
            common.verify_tree(common.PWA, self.manifest['pwa_sha256'])
            if self.container('database') != REVISION or not self.journal.get('database_migration_executed'):
                raise ValueError('Migration verification incomplete')
            print("4/5 Starting the checked API and existing management service...", flush=True)
            self.compose("up", "-d", "--no-deps", "--no-build", "--pull", "never", "api")
            self.system("start")
            self.check = "API, management identity and public PWA/management verification"
            self.probe()
            self.save(phase="completed")
            self.quiesced = False
            print("5/5 UPGRADE COMPLETE: KhanehYar PWA " + VERSION + "; API source contract " + API_CONTRACT
                  + "; database " + REVISION + "; management " + MANAGEMENT_VERSION + ".", flush=True)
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
                        print("Previous PWA/API/management web and services restored; schema retained; inspect the protected log.",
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


def _checked_directory(path, *, sticky_lock=False):
    if any(item.is_symlink() for item in (path, *path.parents)):
        raise ValueError("Linked lock parent")
    info = path.stat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != 0:
        raise ValueError("Lock parent must be a root-owned directory")
    if info.st_mode & 0o022 and not (sticky_lock and info.st_mode & stat.S_ISVTX):
        raise ValueError("Lock parent is writable without sticky protection")


def _release_lock_path(root=Path("/")):
    alias, canonical = root / "var/lock", root / "run/lock"
    if alias.is_symlink():
        if alias.readlink() != canonical:
            raise ValueError("Only the exact standard /var/lock -> /run/lock alias is supported")
        _checked_directory(canonical, sticky_lock=True)
        for parent in (alias.parent, canonical.parent):
            _checked_directory(parent)
        directory = canonical
    else:
        _checked_directory(alias, sticky_lock=True)
        directory = alias
    return directory / "khaneyar-release.lock"


@contextlib.contextmanager
def acquire_locks(root=Path("/")):
    import fcntl

    paths = (_release_lock_path(root), root / "opt/khaneyar-management/.web-upgrade.lock",
             root / "var/backups/khaneyar/management/.operation.lock")
    with contextlib.ExitStack() as stack:
        for path in paths:
            if any(item.is_symlink() for item in (path, *path.parents)):
                raise ValueError("Linked installation lock path")
            for parent in path.parents:
                _checked_directory(parent, sticky_lock=parent in (root / "run/lock", root / "var/lock"))
                if parent == root:
                    break
            descriptor = os.open(path, os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW | os.O_CLOEXEC, 0o600)
            stream = stack.enter_context(os.fdopen(descriptor, "r+b"))
            info = os.fstat(stream.fileno())
            if (not stat.S_ISREG(info.st_mode) or info.st_uid != 0 or info.st_nlink != 1
                    or info.st_mode & 0o022):
                raise ValueError("Unexpected lock file type, ownership, permissions or hard link")
            fcntl.flock(stream.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
            current = path.stat(follow_symlinks=False)
            if (info.st_dev, info.st_ino) != (current.st_dev, current.st_ino):
                raise ValueError("Lock identity changed while acquiring")
        yield


def main():
    if os.geteuid() != 0 or len(sys.argv) != 2:
        raise SystemExit("Run as root: python3 upgrade-asset-costs.py EXTRACTED_BUNDLE")
    os.umask(0o077)
    for tool in ("docker", "systemctl"):
        if not shutil.which(tool):
            raise ValueError("Required installation tool missing: " + tool)
    with acquire_locks():
        Installer(Path(sys.argv[1]).resolve(strict=True)).apply()


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print("Asset costs upgrade stopped: " + type(error).__name__ + "; inspect the protected log.", flush=True)
        raise SystemExit(1) from None
