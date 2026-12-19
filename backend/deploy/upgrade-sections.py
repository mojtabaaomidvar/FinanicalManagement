"""Install PWA 0.37.0 / API 0.20.0 / management web 0.4.5 from installed 0.36.1."""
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

VERSION = "0.37.0"
API_CONTRACT = "0.20.0"
MANAGEMENT_VERSION = "0.4.5"
BASELINE_VERSION = "0.36.1"
BASELINE_COMMIT = "4b809e81140b415478f2cd6bce2128c3041ac79f"
BASELINE_MANIFEST_SHA256 = "97e9230cf176b11fe227625431bade84e2db5d262aa5a6a38e9d816f7e0fddfb"
BASELINE_REVISION = "0047_meal_images"
REVISION = "0047_meal_images"
IMAGE = "khaneyar-api:v" + VERSION
IDENTITY_STATE = Path("/var/lib/khaneyar-management")
PREVIOUS_STATE = Path("/var/lib/khaneyar/releases/login-update-0.36.1")
NGINX = Path("/etc/nginx/sites-available/khaneyar.conf")
MANAGEMENT_WEB_STAGE = common.BASE / ".sections-0.4.5-web-next"
MANAGEMENT_WEB_BEFORE = common.BASE / ".sections-0.4.5-web-before"

common.STATE = Path("/var/lib/khaneyar/releases/sections-" + VERSION)
common.BACKUPS = Path("/var/backups/khaneyar/sections-" + VERSION)
common.IMAGE = IMAGE
home.REVISION = REVISION


class Installer(home.Installer):
    software_version = VERSION
    baseline_revision = BASELINE_REVISION
    baseline_pwa_version = BASELINE_VERSION
    release_label = "Sections, navigation and maintenance"
    staging_suffix = ".sections0370"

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
        extra = (self.bundle / "sections-container.py").read_text(encoding="utf-8")
        extra = extra.replace("from __future__ import annotations\n", "")
        code += "\n" + extra
        code += "\ntry:\n sections_main(" + repr(mode) + ",json.loads(" + repr(json.dumps(self.manifest["container"])) + ")," + repr(database) + ")\n"
        code += "except Exception:\n raise SystemExit('Sections release " + mode + " failed; private diagnostics withheld.') from None\n"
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
                m.get("baseline_manifest_sha256"),
                m.get("baseline_tag"), m.get("baseline_commit"), m.get("baseline_pwa_version"),
                m.get("database_baseline_revision"), m.get("database_revision"),
                m.get("database_migration_required"), m.get("management_version")) != (
                "v" + VERSION, VERSION, API_CONTRACT, BASELINE_MANIFEST_SHA256,
                "v" + BASELINE_VERSION, BASELINE_COMMIT,
                BASELINE_VERSION, BASELINE_REVISION, REVISION, False, MANAGEMENT_VERSION):
            raise ValueError("Unexpected sections release contract")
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
        self.check = "installed management source and completed 0.36.1 baseline"
        common.verify_tree(common.BASE / "source", m["management_source_sha256"], cache=True)
        current_web = common.tree(common.BASE / "web")
        previous_path = PREVIOUS_STATE / "journal.json"
        if previous_path.is_symlink() or not previous_path.is_file():
            raise ValueError("Completed 0.36.1 installation journal is required")
        previous = json.loads(previous_path.read_text(encoding="utf-8"))
        if ((previous.get("phase"), previous.get("manifest_sha256"), previous.get("new_pwa"),
             previous.get("private_backup_verified"), previous.get("database_migration_executed")) != (
                "completed", BASELINE_MANIFEST_SHA256, m["baseline_pwa_sha256"], True, False)):
            raise ValueError("Completed 0.36.1 installation journal differs")
        previous_protected = previous.get("protected")
        if (not isinstance(previous_protected, dict)
                or previous_protected.get("config") != common.digest(common.CONFIG)
                or previous_protected.get("environment") != common.digest(common.DEPLOY / ".env")
                or previous_protected.get("override") != common.digest(common.DEPLOY / "docker-compose.release.json")
                or previous_protected.get("runtime") != common.digest(runtime)
                or previous_protected.get("nginx") != common.digest(NGINX)
                or previous_protected.get("identity") != self.snapshot_identity(self.state_dir)
                or previous_protected.get("management_source") != common.tree(common.BASE / "source", cache=True)
                or previous_protected.get("management_web") != current_web):
            raise ValueError("Installed protected state differs from completed 0.36.1 journal")

        common.STATE.mkdir(parents=True, exist_ok=True, mode=0o700)
        journal_path = common.STATE / "journal.json"
        if journal_path.is_symlink():
            raise ValueError("Linked sections installation journal")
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
            if previous.get("protected", {}).get("management_web") != current_web:
                raise ValueError("Installed management web differs from the completed 0.36.1 inventory")
            if json.loads((common.BASE / "web/version.json").read_text(encoding="utf-8")).get("version") != "0.4.4":
                raise ValueError("Installed management version differs from 0.4.4")
            if (any(current_web.get(name) != digest for name, digest in m["baseline_web_sha256"].items())
                    or any(not name.startswith("assets/") for name in current_web.keys() - m["baseline_web_sha256"].keys())):
                raise ValueError("Installed management web differs from 0.4.4 baseline")
            self.check = "installed PWA 0.36.1, API source 0.19.0, and database revision 0047"
            common.verify_tree(common.PWA, m["baseline_pwa_sha256"])
            if self.container("source", running=True) != "BASELINE":
                raise ValueError("Installed API source differs from the exact 0.19.0 baseline")
            if self.container("database", running=True) != REVISION:
                raise ValueError("Installed database differs from revision 0047")
            self.snapshot_identity(self.state_dir)
            for path in (common.PWA.with_name(common.PWA.name + self.staging_suffix + "-next"),
                         common.PWA.with_name(common.PWA.name + self.staging_suffix + "-before"),
                         MANAGEMENT_WEB_STAGE, MANAGEMENT_WEB_BEFORE):
                if path.exists() or path.is_symlink():
                    raise ValueError("Existing stage or backup was preserved")
            common.BACKUPS.mkdir(parents=True, exist_ok=True, mode=0o700)
            self.backup = Path(tempfile.mkdtemp(prefix="before-" + VERSION + "-", dir=common.BACKUPS))
            self.save(manifest_sha256=manifest_hash, backup=str(self.backup),
                      config_sha256=common.digest(common.CONFIG), pwa_sha256=m["pwa_sha256"],
                      management_source_sha256=m["management_source_sha256"],
                      management_web_sha256=current_web,
                      old_pwa=m["baseline_pwa_sha256"], new_pwa=m["pwa_sha256"],
                      old_web=current_web, new_web=m["web_sha256"],
                      runtime_sha256=common.digest(runtime),
                      nginx_sha256=common.digest(NGINX), phase="preflight",
                      private_backup_verified=False, database_migration_executed=False)
        self.log = (self.backup / "install.log").open("ab", buffering=0)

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

    def stage(self):
        stage = common.PWA.with_name(common.PWA.name + self.staging_suffix + "-next")
        if stage.exists() or stage.is_symlink():
            raise ValueError("Existing PWA staging directory preserved")
        shutil.copytree(self.bundle / "pwa", stage)
        for path in [stage, *stage.rglob("*")]:
            path.chmod(0o755 if path.is_dir() else 0o644)
        common.verify_tree(stage, self.manifest["pwa_sha256"])

        if MANAGEMENT_WEB_STAGE.exists() or MANAGEMENT_WEB_STAGE.is_symlink():
            raise ValueError("Existing management web staging directory preserved")
        shutil.copytree(self.bundle / "web", MANAGEMENT_WEB_STAGE)
        expected = dict(self.manifest["web_sha256"])
        live_assets = common.BASE / "web/assets"
        if live_assets.is_dir():
            for path in live_assets.rglob("*"):
                if path.is_symlink():
                    raise ValueError("Linked management asset")
                if path.is_file():
                    name = path.relative_to(common.BASE / "web").as_posix()
                    digest = common.digest(path)
                    if name in expected:
                        if expected[name] != digest:
                            raise ValueError("Conflicting static asset")
                        continue
                    target = MANAGEMENT_WEB_STAGE / name
                    target.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copyfile(path, target)
                    expected[name] = digest
        for path in [MANAGEMENT_WEB_STAGE, *MANAGEMENT_WEB_STAGE.rglob("*")]:
            path.chmod(0o755 if path.is_dir() else 0o644)
        common.verify_tree(MANAGEMENT_WEB_STAGE, expected)
        self.save(web_with_retained_sha256=expected)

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
        self.save(had_override=override.exists())
        if override.exists():
            shutil.copyfile(override, self.backup / "compose-before.json")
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
        restore = "khaneyar_notification_restore_sections_" + os.urandom(8).hex()
        self.compose("exec", "-T", "db", "sh", "-c",
                     'exec createdb -U "$POSTGRES_USER" -T template0 "$1"', "_", restore)
        self.created_restore = restore
        with (self.backup / "database-before.dump").open("rb") as stream:
            result = subprocess.run(["docker", "compose", "exec", "-T", "db", "sh", "-c",
                                     'exec pg_restore --exit-on-error --single-transaction -U "$POSTGRES_USER" -d "$1"',
                                     "_", restore], stdin=stream, stdout=self.log, stderr=self.log,
                                    cwd=common.DEPLOY, timeout=1800)
        if result.returncode or self.container("database", database=restore) != REVISION:
            raise ValueError("Protected backup restore verification failed")
        self.drop_restore()
        if self.container("database") != REVISION:
            raise ValueError("Live schema changed during backup verification")
        print("3/5 Backup restored and verified; schema 0047 unchanged, no migration executed.", flush=True)
        self.save(private_backup_verified=True, database_migration_executed=False, phase="backed-up")

    def swap(self):
        common.verify_tree(common.PWA, self.manifest["baseline_pwa_sha256"])
        previous = common.PWA.with_name(common.PWA.name + self.staging_suffix + "-before")
        if previous.exists() or previous.is_symlink():
            raise ValueError("Existing PWA backup preserved")
        common.PWA.rename(previous)
        common.PWA.with_name(common.PWA.name + self.staging_suffix + "-next").rename(common.PWA)
        common.verify_tree(common.PWA, self.manifest["pwa_sha256"])

        common.verify_tree(common.BASE / "web", self.journal["management_web_sha256"])
        if MANAGEMENT_WEB_BEFORE.exists() or MANAGEMENT_WEB_BEFORE.is_symlink():
            raise ValueError("Existing management web backup preserved")
        (common.BASE / "web").rename(MANAGEMENT_WEB_BEFORE)
        MANAGEMENT_WEB_STAGE.rename(common.BASE / "web")
        common.verify_tree(common.BASE / "web", self.journal["web_with_retained_sha256"])

    def unchanged_management(self):
        if self.journal.get("protected") is not None:
            if self.protected() != self.journal["protected"]:
                raise ValueError("Protected management or configuration state changed")
            return
        common.verify_tree(common.BASE / "source", self.journal["management_source_sha256"], cache=True)
        common.verify_tree(common.BASE / "web", self.journal["web_with_retained_sha256"])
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
        spec = importlib.util.spec_from_file_location("sections_management_probe", helper)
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
        config = public_json("https://api.khaanehyar.ir/api/v1/auth/config")
        if (config.get("maintenance") is not False or config.get("assistant_enabled") is not True
                or "otp_enabled" not in config or "password_reset_enabled" not in config):
            raise ValueError("Public runtime configuration differs")

    def restore_before_activation(self):
        previous = common.PWA.with_name(common.PWA.name + self.staging_suffix + "-before")
        if previous.exists():
            common.verify_tree(previous, self.manifest["baseline_pwa_sha256"])
            if common.PWA.exists():
                common.PWA.rename(common.PWA.with_name(common.PWA.name + self.staging_suffix + "-failed-" + os.urandom(4).hex()))
            previous.rename(common.PWA)
        if MANAGEMENT_WEB_BEFORE.exists():
            if (common.BASE / "web").exists():
                (common.BASE / "web").rename(common.BASE / (".sections-0.4.5-web-failed-" + os.urandom(4).hex()))
            MANAGEMENT_WEB_BEFORE.rename(common.BASE / "web")
        if (self.backup / "env-before").exists():
            common.atomic(common.DEPLOY / ".env", (self.backup / "env-before").read_bytes())
            override = common.DEPLOY / "docker-compose.release.json"
            if self.journal.get("had_override"):
                common.atomic(override, (self.backup / "compose-before.json").read_bytes())
            elif override.exists():
                override.unlink()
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
                self.check = "PWA and management web staging and activation"
                self.swap()
                self.save(activated=True, phase="activated", protected=self.protected())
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
            self.check = "API, management identity and public PWA/management verification"
            self.probe()
            self.save(phase="completed")
            print("5/5 UPGRADE COMPLETE: KhanehYar PWA " + VERSION + "; API source contract " + API_CONTRACT
                  + "; database " + REVISION + " unchanged; management " + MANAGEMENT_VERSION + ".", flush=True)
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
        raise SystemExit("Run as root: python3 upgrade-sections.py EXTRACTED_BUNDLE")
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
        print("Sections upgrade stopped: " + type(error).__name__ + "; inspect the protected log.", flush=True)
        raise SystemExit(1) from None
