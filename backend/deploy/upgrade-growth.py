"""Install 0.44.0 (API 0.23.0, management 0.8.0) from verified 0.43.0."""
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
spec = importlib.util.spec_from_file_location("domains_install_common", HERE / "management/upgrade-analytics.py")
common = importlib.util.module_from_spec(spec)
spec.loader.exec_module(common)

VERSION = "0.44.0"
API_CONTRACT = "0.23.0"
MANAGEMENT_VERSION = "0.8.0"
BASELINE_VERSION = "0.43.0"
BASELINE_COMMIT = "9a48c666305602bad0f4ca983abc321a4dfeb424"
BASELINE_MANIFEST_SHA256 = "4b14f65d54baafc3ab10b03c1048e944da15259ca25f25dadc6728c62065ee56"
BASELINE_REVISION = "0049_transaction_entry_source"
REVISION = "0050_weekly_growth"
IMAGE = "khaneyar-api:v" + VERSION
IDENTITY_STATE = Path("/var/lib/khaneyar-management")
PREVIOUS_STATE = Path("/var/lib/khaneyar/releases/reports-0.43.0")
NGINX = Path("/etc/nginx/sites-available/khaneyar.conf")

common.STATE = Path("/var/lib/khaneyar/releases/growth-" + VERSION)
common.BACKUPS = Path("/var/backups/khaneyar/growth-" + VERSION)


def dump_digest(path):
    digest = hashlib.sha256()
    with path.open('rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(block)
    return digest.hexdigest()


class Installer(common.Installer):
    software_version = VERSION
    baseline_revision = BASELINE_REVISION
    baseline_pwa_version = BASELINE_VERSION
    release_label = "Weekly growth"
    staging_suffix = ".growth0440"

    def protected(self):
        return dict(self.protected_without_web(), management_source=common.tree(common.BASE / 'source', cache=True),
                    management_web=common.tree(common.BASE / 'web'))

    def protected_without_web(self):
        return {
            "identity": self.snapshot_identity(self.state_dir),
            "config": common.digest(common.CONFIG),
            "environment": common.digest(common.DEPLOY / ".env"),
            "override": common.digest(common.DEPLOY / "docker-compose.release.json"),
            "runtime": common.digest(common.DEPLOY / "management/runtime.json"),
            "nginx": common.digest(NGINX),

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
        code += "\n" + (self.bundle / 'access-container.py').read_text(encoding='utf8')
        code += "\n" + (self.bundle / 'growth-container.py').read_text(encoding='utf8')
        code += "\ntry:\n growth_main(" + repr(mode) + ",json.loads(" + repr(json.dumps(self.manifest["container"])) + ")," + repr(database) + ")\n"
        code += "except Exception:\n raise SystemExit('Weekly growth release " + mode + " failed; private diagnostics withheld.') from None\n"
        if image:
            return self.run(["docker", "run", "--rm", "--network", "none", "-i", "--entrypoint", "python", IMAGE, "-"],
                            data=code.encode(), timeout=600).decode().strip()
        arguments = ("exec", "-T", "api", "python", "-") if running else (
            "run", "--rm", "--no-deps", "-T", "--entrypoint", "python", "api", "-")
        return self.compose(*arguments, data=code.encode(), timeout=600).decode().strip()

    def single_process(self):
        ids = self.compose('ps', '-q', 'api').decode().split()
        if len(ids) != 1:
            raise ValueError('Exactly one API container required')
        probe = """import os, sys
from pathlib import Path
from zoneinfo import ZoneInfo
from datetime import datetime, timedelta
args = Path('/proc/1/cmdline').read_bytes().split(b'\\0')
if (b'app.main:app' not in args or not any(x.endswith(b'uvicorn') for x in args)
        or any(x.startswith((b'--reload', b'--workers')) for x in args)
        or os.environ.get('WEB_CONCURRENCY','1') != '1'
        or os.environ.get('UVICORN_WORKERS','1') != '1'
        or datetime.now(ZoneInfo('Asia/Tehran')).utcoffset() != timedelta(hours=3,minutes=30)):
    sys.exit('Unsupported API worker or timezone')
print('SINGLE')"""
        if self.compose('exec','-T','api','python','-',data=probe.encode()).strip() != b'SINGLE':
            raise ValueError('API worker verification failed')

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
                BASELINE_VERSION, BASELINE_REVISION, REVISION, True, "pwa-api-management", False):
            raise ValueError("Unexpected growth release contract")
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
        if runtime.is_symlink() or not runtime.is_file() or runtime.stat().st_size > 128 * 1024:
            raise ValueError("Existing management runtime settings are missing or linked")

        self.check = "installed management source and completed 0.43.0 baseline"

        web_root = common.BASE / "web"
        previous_path = PREVIOUS_STATE / "journal.json"
        if previous_path.is_symlink() or not previous_path.is_file():
            raise ValueError("Completed 0.43.0 installation journal is required")
        previous = json.loads(previous_path.read_text(encoding="utf-8"))
        if ((previous.get("phase"), previous.get("manifest_sha256"), previous.get("new_pwa"),
             previous.get("private_backup_verified"), previous.get("database_migration_executed"),
             previous.get("activated")) != (
                "completed", BASELINE_MANIFEST_SHA256, m["baseline_pwa_sha256"], True, False, True)):
            raise ValueError("Completed 0.43.0 installation journal differs")
        previous_protected = previous.get("protected")
        if (not isinstance(previous_protected, dict)
                or not isinstance(previous_protected.get("identity"), str)
                or not previous_protected.get("identity")
                or not isinstance(previous_protected.get("runtime"), str)
                or not previous_protected.get("runtime")):
            raise ValueError("Completed 0.43.0 journal is missing protected state")
        # During a resumed rename the web root may temporarily be absent.
        retained = common.STATE / "journal.json"
        if retained.is_symlink():
            raise ValueError("Linked release journal")
        moving = retained.exists() and json.loads(retained.read_text()).get('phase') == 'swapping'
        current_protected = self.protected_without_web()
        if any(previous_protected.get(key) != current_protected.get(key)
               for key in ("config", "environment", "nginx")):
            raise ValueError("Installed protected state differs from completed 0.43.0 journal")

        common.STATE.mkdir(parents=True, exist_ok=True, mode=0o700)
        journal_path = common.STATE / "journal.json"
        if journal_path.is_symlink():
            raise ValueError("Linked growth installation journal")
        if journal_path.exists():
            self.journal = json.loads(journal_path.read_text(encoding="utf-8"))
            if self.journal.get("manifest_sha256") != manifest_hash:
                raise ValueError("Another release owns the retained journal")
            self.backup = Path(self.journal["backup"])
            if self.backup.parent != common.BACKUPS or not self.backup.is_dir() or self.backup.is_symlink():
                raise ValueError("Invalid retained backup path")
            if self.journal.get("phase") not in {"migrating", "swapping", "activated", "completed"}:
                raise ValueError("Retained installation phase requires review")
            if not self.journal.get("activated"):
                raise ValueError("Incomplete pre-activation attempt requires review")
            if not self.journal.get('private_backup_verified') or (self.journal['phase'] != 'migrating' and not self.journal.get('database_migration_executed')):
                raise ValueError('Unverified retained backup or unexpected migration')
            if self.journal.get('management_web_sha256') != previous_protected['management_web']:
                raise ValueError('Retained baseline web files differ')
            if not moving and self.journal['phase'] != 'migrating':
                common.verify_tree(web_root, self.journal['web_with_retained_sha256'])
            self.quiesced = self.journal['phase'] != 'completed'
        else:
            self.system("is-active")
            self.single_process()
            if previous_protected['override'] != current_protected['override'] or previous_protected['management_source'] != m['baseline_management_source_sha256']:
                raise ValueError('Previous compose or management source differs')
            common.verify_tree(common.BASE / 'source', m['baseline_management_source_sha256'], cache=True)
            current_web = common.tree(web_root)
            if current_web != previous_protected['management_web']:
                raise ValueError('Web assets differ from the completed baseline')
            if json.loads((common.BASE / "web/version.json").read_text(encoding="utf-8")).get("version") != '0.7.0':
                raise ValueError("Installed management version differs from 0.7.0")
            if (any(current_web.get(name) != digest for name, digest in m["baseline_web_sha256"].items())
                    or any(not name.startswith("assets/") for name in current_web.keys() - m["baseline_web_sha256"].keys())):
                raise ValueError("Installed management web differs from the 0.7.0 baseline")
            self.check = "installed PWA 0.43.0, API source 0.22.0 and database revision 0049"
            common.verify_tree(common.PWA, m["baseline_pwa_sha256"])
            if json.loads((common.PWA / "version.json").read_text(encoding="utf-8")).get("version") != BASELINE_VERSION:
                raise ValueError("Installed PWA version differs from 0.43.0")
            if self.container("source", running=True) != "BASELINE":
                raise ValueError("Installed API source differs from the exact 0.22.0 baseline")
            if self.container("database", running=True) != BASELINE_REVISION:
                raise ValueError("Installed database differs from revision 0049")
            self.snapshot_identity(self.state_dir)
            for path in (root.with_name(root.name + self.staging_suffix + suffix)
                         for root in (common.PWA, web_root, common.BASE / 'source') for suffix in ('-next', '-before')):
                if path.exists() or path.is_symlink():
                    raise ValueError("Existing stage or backup was preserved")
            common.BACKUPS.mkdir(parents=True, exist_ok=True, mode=0o700)
            self.backup = Path(tempfile.mkdtemp(prefix="before-" + VERSION + "-", dir=common.BACKUPS))
            self.save(manifest_sha256=manifest_hash, backup=str(self.backup),
                      config_sha256=common.digest(common.CONFIG), pwa_sha256=m["pwa_sha256"],
                      management_source_sha256=m["baseline_management_source_sha256"],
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
        web = common.BASE / 'web'
        target = web.with_name(web.name + self.staging_suffix + '-next')
        shutil.copytree(self.bundle / 'web', target)
        expected = dict(self.manifest['web_sha256'])
        common.verify_tree(target, expected)
        common.verify_tree(web, self.journal['management_web_sha256'])
        for name, digest in self.journal['management_web_sha256'].items():
            if not name.startswith('assets/'):
                continue
            if name in expected:
                if expected[name] != digest:
                    raise ValueError('Conflicting management asset')
                continue
            (target / name).parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(web / name, target / name)
            expected[name] = digest
        for path in [target, *target.rglob('*')]:
            path.chmod(0o755 if path.is_dir() else 0o644)
        common.verify_tree(target, expected)
        self.save(web_with_retained_sha256=expected)
        source = common.BASE / ('source' + self.staging_suffix + '-next')
        shutil.copytree(self.bundle / 'source', source)
        for path in [source, *source.rglob('*')]:
            path.chmod(0o755 if path.is_dir() else 0o644)
        common.verify_tree(source, self.manifest['management_source_sha256'])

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

    def backup_and_verify(self):
        print("2/4 Pausing management/API and saving protected backups...", flush=True)
        self.system("stop")
        self.quiesced = True
        self.compose("stop", "api")
        self.save(identity_sha256=self.snapshot_identity(self.state_dir),
                  runtime_sha256=common.digest(common.DEPLOY / "management/runtime.json"))
        shutil.copytree(self.state_dir, self.backup / "management-state")
        shutil.copyfile(common.CONFIG, self.backup / "management-config.json")
        shutil.copytree(common.PWA, self.backup / "pwa-before")
        shutil.copytree(common.BASE / 'web', self.backup / 'web-before')
        common.verify_tree(self.backup / 'web-before', self.journal['management_web_sha256'])
        common.verify_tree(self.backup / 'pwa-before', self.manifest['baseline_pwa_sha256'])
        shutil.copyfile(common.DEPLOY / "management/runtime.json", self.backup / "runtime-before.json")
        shutil.copyfile(common.DEPLOY / ".env", self.backup / "env-before")
        override = common.DEPLOY / "docker-compose.release.json"
        shutil.copytree(common.BASE / 'source', self.backup / 'source-before')
        common.verify_tree(self.backup / 'source-before', self.manifest['baseline_management_source_sha256'], cache=True)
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
        restore = "khaneyar_notification_restore_growth_" + os.urandom(8).hex()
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
        self.check = '0050 migration rehearsal on restored backup'
        if self.container('migrate', database=restore) != 'MIGRATED' or self.container('database', database=restore) != REVISION:
            raise ValueError('Migration rehearsal failed')
        self.drop_restore()
        if self.container('database') != BASELINE_REVISION or self.container('source') != 'NEW':
            raise ValueError('Unexpected live schema or image')
        self.unchanged_management()
        print('Backup verified; 0049 to 0050 rehearsal passed.', flush=True)
        self.save(private_backup_verified=True, activated=True, phase='migrating', protected=self.protected(),
                  backup_sha256=dump_digest(self.backup / 'database-before.dump'))

    def swap_tree(self, live, old, new):
        previous = live.with_name(live.name + self.staging_suffix + "-before")
        stage = live.with_name(live.name + self.staging_suffix + "-next")
        if any(p.is_symlink() for p in (stage, previous, live)):
            raise ValueError("Linked staging path")
        if not previous.exists():
            common.verify_tree(live, old, cache=live.name == 'source')
            common.verify_tree(stage, new)
            live.rename(previous)
        common.verify_tree(previous, old, cache=live.name == 'source')
        if not live.exists():
            common.verify_tree(stage, new)
            stage.rename(live)
        common.verify_tree(live, new, cache=live.name == 'source')

    def swap(self):
        self.swap_tree(common.PWA, self.manifest['baseline_pwa_sha256'], self.manifest['pwa_sha256'])
        self.swap_tree(common.BASE / 'web', self.journal['management_web_sha256'], self.journal['web_with_retained_sha256'])
        self.swap_tree(common.BASE / 'source', self.manifest['baseline_management_source_sha256'], self.manifest['management_source_sha256'])
        protected = dict(self.journal['protected'], management_source=self.manifest['management_source_sha256'],
                         management_web=self.journal['web_with_retained_sha256'])
        if self.protected() != protected:
            raise ValueError('Protected state changed during activation')
        self.save(phase="activated", protected=protected)

    def unchanged_management(self):
        if self.journal.get("protected") is not None:
            expected = self.journal["protected"].copy()
            if self.journal['phase'] == 'swapping':
                expected.pop('management_web')
                expected.pop('management_source')
                actual = self.protected_without_web()
            else:
                actual = self.protected()
            if actual != expected:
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
                if health.get("feature_notices") != "v1" or health.get("status") != "ok" or health.get("feature_controls") != "v1" or health.get("ai_controls") != "v1":
                    raise ValueError("API health/control contract differs")
                break
            except (OSError, ValueError):
                if attempt == 29:
                    raise ValueError("Activated API did not become healthy") from None
                time.sleep(1)
        self.single_process()
        helper = self.bundle / "management/upgrade-management-web.py"
        spec = importlib.util.spec_from_file_location("domains_management_probe", helper)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        module.probe(self.cfg["origin"], MANAGEMENT_VERSION)

        def public_json(url):
            request = Request(url, headers={"Cache-Control": "no-cache"})
            with urlopen(request, timeout=20) as response:
                return json.load(response)

        version = public_json("https://pwa.khaanehyar.ir/version.json")
        if (version.get("version"), version.get("buildTime")) != (VERSION, self.manifest["build_time"]):
            raise ValueError("Public PWA version differs")
        for name, expected in self.manifest["pwa_sha256"].items():
            if name != "index.html" and not name.endswith((".js", ".css")):
                continue
            request = Request("https://pwa.khaanehyar.ir/" + quote(name) + "?verify=" + VERSION,
                              headers={"Cache-Control": "no-cache"})
            with urlopen(request, timeout=30) as response:
                if hashlib.sha256(response.read()).hexdigest() != expected:
                    raise ValueError("Public PWA file differs: " + name)
        if public_json("https://supp.khaanehyar.ir/management/version.json") != json.loads((self.bundle / 'web/version.json').read_bytes()):
            raise ValueError("Public management version differs")
        health = public_json("https://api.khaanehyar.ir/api/v1/healthz")
        if (health.get("status"), health.get("feature_controls"), health.get("feature_notices"),
                health.get("ai_controls")) != ("ok", "v1", "v1", "v1"):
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
            self.check = "PWA staging and exact file verification"
            if not self.journal.get("activated"):
                print("1/4 Building from the exact installed API image without dependency downloads...", flush=True)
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
                self.check = 'protected backup and restore verification'
                self.backup_and_verify()
            self.unchanged_management()
            if self.container('source') != 'NEW':
                raise ValueError('Unexpected API on resume')
            if self.journal['phase'] == 'migrating':
                self.check = 'verified migration to 0050'
                if dump_digest(self.backup / 'database-before.dump') != self.journal['backup_sha256']:
                    raise ValueError('Backup changed')
                common.verify_tree(common.PWA.with_name(common.PWA.name + self.staging_suffix + '-next'),
                                   self.manifest['pwa_sha256'])
                common.verify_tree(common.BASE / ('web' + self.staging_suffix + '-next'),
                                   self.journal['web_with_retained_sha256'])
                common.verify_tree(common.BASE / ('source' + self.staging_suffix + '-next'),
                                   self.manifest['management_source_sha256'])
                self.system('stop')
                self.compose('stop', 'api')
                self.unchanged_management()
                if self.container('migrate') not in ('MIGRATED','ALREADY') or self.container('database') != REVISION:
                    raise ValueError('Migration verification failed')
                self.save(database_migration_executed=True, phase='swapping')
            if self.container('database') != REVISION:
                raise ValueError('Unexpected target schema')
            if self.journal['phase'] == 'swapping':
                self.check = 'activation of PWA, management source and web'
                print('3/4 Activating verified PWA and management files...', flush=True)
                self.swap()
            common.verify_tree(common.PWA, self.manifest['pwa_sha256'])
            print("Starting the verified API and management services...", flush=True)
            self.compose("up", "-d", "--no-deps", "--no-build", "--pull", "never", "api")
            self.system("start")
            self.check = "API, management identity and public PWA/management verification"
            print("4/4 Verifying PWA, API, management and public endpoints...", flush=True)
            self.probe()
            self.save(phase="completed")
            self.quiesced = False
            print("UPGRADE COMPLETE: KhanehYar PWA " + VERSION + "; API source contract " + API_CONTRACT
                  + " and schema " + REVISION + "; management web " + MANAGEMENT_VERSION + ".", flush=True)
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
                        print("Previous PWA and services restored; schema retained; inspect the protected log.", flush=True)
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
        raise SystemExit("Run as root: python3 upgrade-growth.py EXTRACTED_BUNDLE")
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
        print("Weekly growth upgrade stopped: " + type(error).__name__ + "; inspect the protected log.", flush=True)
        raise SystemExit(1) from None
