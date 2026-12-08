"""Exercise real files/journals with explicit Docker/systemd/HTTP doubles."""
from __future__ import annotations

import contextlib
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import sqlite3
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, ROOT / path)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


class InstantReleaseTests(unittest.TestCase):
    def setUp(self):
        self.release = load("instant_test_lifecycle", "backend/deploy/upgrade-instant-interactions.py")
        r, c = self.release, self.release.common
        temporary = tempfile.TemporaryDirectory(prefix="ky037-installer-", dir=os.environ.get("TEMP"))
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        for key in ("BASE", "DEPLOY", "CONFIG", "STATE", "BACKUPS", "PWA"):
            setattr(c, key, self.root / key.lower())
        r.base.PREVIOUS_STATE = self.root / "previous"
        r.base.IDENTITY_STATE = self.root / "identity"
        r.NGINX = self.root / "nginx.conf"
        self.bundle = self.root / "bundle"
        for path in (c.BASE / "source", c.BASE / "web", c.DEPLOY / "management", c.DEPLOY / "uploads",
                     c.PWA, r.base.PREVIOUS_STATE, r.base.IDENTITY_STATE, self.bundle / "pwa"):
            path.mkdir(parents=True, exist_ok=True)
        (c.BASE / "source/main.py").write_text("preserved")
        (c.BASE / "web/version.json").write_text('{"version":"0.4.4"}')
        (c.PWA / "version.json").write_text('{"version":"0.25.1"}')
        (self.bundle / "pwa/version.json").write_text('{"version":"0.26.0"}')
        (c.DEPLOY / ".env").write_text("synthetic-private-settings")
        (c.DEPLOY / "management/runtime.json").write_text("{}")
        (c.DEPLOY / "uploads/sample").write_bytes(b"fictional-upload")
        (c.DEPLOY / "docker-compose.release.json").write_text(json.dumps({"services": {"api": {"image": "baseline"}}}))
        r.NGINX.write_text("unchanged nginx")
        c.CONFIG.write_text(json.dumps({"mode": "production", "origin": "https://supp.khaanehyar.ir",
                                       "web_root": str(c.BASE / "web"), "state_dir": str(r.base.IDENTITY_STATE)}))
        with contextlib.closing(sqlite3.connect(r.base.IDENTITY_STATE / "management.sqlite3")) as db:
            db.executescript("CREATE TABLE accounts(id TEXT); CREATE TABLE metadata(id TEXT); CREATE TABLE jobs(status TEXT);"
                             "INSERT INTO accounts VALUES('fictional hash'); INSERT INTO metadata VALUES('fictional TOTP');")
        self.manifest = {"tag": "v0.26.0", "software_version": "0.26.0", "api_source_contract": "0.18.0",
                         "management_version": "0.4.4", "baseline_tag": "v0.25.1", "baseline_commit": r.base.BASELINE_COMMIT,
                         "baseline_manifest_sha256": r.base.BASELINE_MANIFEST_SHA256, "baseline_pwa_version": "0.25.1",
                         "database_baseline_revision": r.base.REVISION, "database_revision": r.base.REVISION,
                         "database_migration_required": False, "gateway_catalog_version": 1,
                         "container": {"baseline_schema_sha256": "same", "target_schema_sha256": "same",
                                       "alembic_sha256": {}, "baseline_alembic_sha256": {}},
                         "baseline_pwa_sha256": c.tree(c.PWA), "pwa_sha256": c.tree(self.bundle / "pwa"),
                         "baseline_web_sha256": c.tree(c.BASE / "web"), "management_source_sha256": c.tree(c.BASE / "source")}
        self.save_manifest()
        self.receipt = r.base.PREVIOUS_STATE / "journal.json"
        self.receipt.write_text(json.dumps({"phase": "completed", "manifest_sha256": r.base.BASELINE_MANIFEST_SHA256,
                                           "pwa_sha256": c.tree(c.PWA), "management_web_sha256": c.tree(c.BASE / "web")}))
        self.commands, self.fail = [], None
        outer = self

        class Double(r.Installer):
            def system(self, operation, *args, **kwargs):
                outer.commands.append(("system", operation))

            def run(self, args, **kwargs):
                outer.commands.append(tuple(args))
                if kwargs.get("output"):
                    kwargs["output"].write(b"synthetic-pgdump" * 16)
                if args[:2] == ["docker", "inspect"]:
                    return b"sha256:baseline-image"
                if outer.fail == "build" and args[:2] == ["docker", "build"]:
                    raise RuntimeError("injected image failure")
                return b"baseline-api-id"

            def container(self, mode, **kwargs):
                outer.commands.append(("probe", mode))
                if mode == "source":
                    return "BASELINE" if kwargs.get("running") and not self.journal.get("activated") else "NEW"
                return {"database": r.base.REVISION, "gateway": "READY", "image": "VERIFIED"}[mode]

            def prepare_compose(self):
                path = c.DEPLOY / "docker-compose.release.json"
                path.write_text('{"services":{"api":{"image":"checked-new"}}}')
                self.save(env_after_sha256=c.digest(c.DEPLOY / ".env"), compose_after_sha256=c.digest(path))

            def probe(self):
                self.unchanged_management()
                c.verify_tree(c.PWA, self.manifest["pwa_sha256"])
                if outer.fail == "public":
                    raise RuntimeError("injected public health failure")

        self.installer_class = Double

    def save_manifest(self):
        c = self.release.common
        self.manifest["files_sha256"] = {name: value for name, value in c.tree(self.bundle).items() if name != "validation.json"}
        (self.bundle / "validation.json").write_text(json.dumps(self.manifest))

    def apply(self):
        with contextlib.redirect_stdout(io.StringIO()):
            self.installer_class(self.bundle).apply()

    def test_complete_repeat_preserves_identity_uploads_and_schema_without_migrations(self):
        c, r = self.release.common, self.release
        before = (c.DEPLOY / ".env").read_bytes(), (r.base.IDENTITY_STATE / "management.sqlite3").read_bytes(), c.tree(c.DEPLOY / "uploads")
        self.apply()
        self.apply()
        journal = json.loads((c.STATE / "journal.json").read_text())
        self.assertEqual(journal["phase"], "completed")
        self.assertFalse(journal["database_migration_executed"])
        self.assertTrue((Path(journal["backup"]) / "uploads-before.tgz").is_file())
        self.assertEqual(before, ((c.DEPLOY / ".env").read_bytes(), (r.base.IDENTITY_STATE / "management.sqlite3").read_bytes(), c.tree(c.DEPLOY / "uploads")))
        self.assertFalse(any("migrate" in str(call) or "downgrade" in str(call) or "createdb" in str(call) for call in self.commands))
        self.assertEqual(sum(call[:2] == ("docker", "build") for call in self.commands), 1)

    def test_changed_receipt_stops_before_backup(self):
        receipt = json.loads(self.receipt.read_text())
        for field, value in (("phase", "activated"), ("manifest_sha256", "wrong"), ("pwa_sha256", {}), ("management_web_sha256", {})):
            self.receipt.write_text(json.dumps(receipt | {field: value}))
            with self.assertRaises(ValueError):
                self.apply()
            self.assertFalse(self.release.common.BACKUPS.exists())

    def test_schema_change_is_rejected_before_service_stop(self):
        self.manifest["database_migration_required"] = True
        self.save_manifest()
        with self.assertRaises(ValueError):
            self.apply()
        self.assertEqual(self.commands, [])

    def test_early_failure_preserves_baseline_and_services(self):
        self.fail = "build"
        with self.assertRaises(RuntimeError):
            self.apply()
        self.release.common.verify_tree(self.release.common.PWA, self.manifest["baseline_pwa_sha256"])

    def test_post_activation_failure_preserves_backups_and_resumes_same_release(self):
        self.fail = "public"
        with self.assertRaises(RuntimeError):
            self.apply()
        self.assertEqual(self.commands[-2:], [("docker", "compose", "stop", "api"), ("system", "stop")])
        self.fail = None
        self.apply()
        self.assertEqual(json.loads((self.release.common.STATE / "journal.json").read_text())["phase"], "completed")

    def test_container_rejects_mutations_even_when_api_is_stopped(self):
        installer = self.release.Installer(self.bundle)
        for mode in ("migrate", "downgrade", "seed"):
            with self.assertRaises(ValueError):
                installer.container(mode)

    def test_bootstrap_pins_immutable_release_and_installer(self):
        package = load("instant_package_test", "scripts/package-instant-release.py")
        script = package.bootstrap("a" * 64).decode()
        self.assertIn("/v0.26.0/instant-0.26.0.tgz", script)
        self.assertIn('"$release/upgrade-instant-interactions.py"', script)
        self.assertIn("a" * 64, script)
        code = script.split("<<'EXTRACT'\n", 1)[1].split("\nEXTRACT\n", 1)[0]
        compile(code, "bootstrap-extractor", "exec")

    def test_actual_container_helper_recognizes_baseline_and_checked_image(self):
        c = self.release.common
        api = self.root / "api"
        (api / "app").mkdir(parents=True)
        (api / "alembic").mkdir()
        (api / "app/main.py").write_text("pass\n")
        (api / "alembic/env.py").write_text("pass\n")
        (api / "pyproject.toml").write_text("# fixture dependency contract\n")
        helper = load("instant_container_probe_test", "backend/deploy/notification-container.py")
        contract = {"app_sha256": helper.normalized_tree(api / "app"),
                    "alembic_sha256": helper.normalized_tree(api / "alembic"),
                    "baseline_app_variants": [], "baseline_alembic_sha256": helper.normalized_tree(api / "alembic"),
                    "pyproject_sha256": hashlib.sha256((api / "pyproject.toml").read_bytes().replace(b"\r\n", b"\n")).hexdigest()}
        self.manifest["container"] = contract
        self.save_manifest()
        for name in ("notification-container.py", "savings-release-container.py", "assistant-release-container.py"):
            shutil.copyfile(ROOT / "backend/deploy" / name, self.bundle / name)
        installer = self.release.Installer(self.bundle)
        def execute(*args, **kwargs):
            result = subprocess.run([sys.executable, "-B", "-"], input=kwargs["data"], cwd=api, capture_output=True)
            if result.returncode:
                raise AssertionError(result.stderr.decode(errors="replace"))
            return result.stdout
        with patch.object(installer, "compose", side_effect=execute), patch.object(installer, "run", side_effect=execute):
            self.assertEqual(installer.container("source", running=True), "NEW")
            self.assertEqual(installer.container("image", image=True), "VERIFIED")
            (api / "app/main.py").write_text("# previous source\n")
            contract["baseline_app_variants"] = [helper.normalized_tree(api / "app")]
            installer.manifest["container"]["baseline_app_variants"] = contract["baseline_app_variants"]
            self.assertEqual(installer.container("source", running=True), "BASELINE")
            with self.assertRaises(AssertionError):
                installer.container("image", image=True)

    def test_compose_preparation_preserves_environment_and_gateway(self):
        c = self.release.common
        installer = self.release.Installer(self.bundle)
        installer.backup = self.root
        before = {"services": {"api": {"image": "baseline", "build": {"context": "previous"},
                  "environment": {"SECRET": "synthetic-only"}, "volumes": []}, "ai-gateway": {"image": "preserved"}}}
        def config():
            value = json.loads(json.dumps(before))
            value["services"]["api"].update(json.loads((c.DEPLOY / "docker-compose.release.json").read_text())["services"]["api"])
            return value
        env = (c.DEPLOY / ".env").read_bytes()
        c.STATE.mkdir()
        with patch.object(installer, "config", side_effect=config):
            installer.prepare_compose()
        self.assertEqual((c.DEPLOY / ".env").read_bytes(), env)
        self.assertEqual(config()["services"]["ai-gateway"], before["services"]["ai-gateway"])
        self.assertEqual(config()["services"]["api"]["image"], "khaneyar-api:v0.26.0")

    @unittest.skipIf(os.name == "nt", "Native Linux O_NOFOLLOW/flock test runs in the pinned Linux image")
    def test_native_canonical_locks_keep_same_inode_and_reject_unknown_alias(self):
        import fcntl
        target = self.root / "lock-target"
        target.mkdir()
        lock = target / "operation.lock"
        lock.touch(mode=0o600)
        alias = self.root / "lock-alias"
        alias.symlink_to(target, target_is_directory=True)
        check = self.release.previous.checked_lock
        self.assertEqual(check(alias / lock.name, {alias: target}), lock)
        with self.assertRaises(ValueError):
            check(alias / lock.name, {})
        before = lock.stat()
        descriptor = os.open(lock, os.O_WRONLY | os.O_APPEND | os.O_NOFOLLOW)
        with os.fdopen(descriptor, "a") as first, lock.open("a") as second:
            self.assertEqual((os.fstat(first.fileno()).st_dev, os.fstat(first.fileno()).st_ino), (before.st_dev, before.st_ino))
            fcntl.flock(first, fcntl.LOCK_EX | fcntl.LOCK_NB)
            with self.assertRaises(BlockingIOError):
                fcntl.flock(second, fcntl.LOCK_EX | fcntl.LOCK_NB)
        lock.chmod(0o666)
        with self.assertRaises(ValueError):
            check(lock, {})


if __name__ == "__main__":
    unittest.main(verbosity=2)
