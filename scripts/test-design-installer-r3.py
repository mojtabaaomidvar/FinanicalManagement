"""Exercise real original preflight plus r3 evidence, crash and schema boundaries."""
from __future__ import annotations

import contextlib
import importlib.util
import json
import os
import sqlite3
import tarfile
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
PINNED = Path(os.environ.get("DESIGN_R1_PINNED", str(
    ROOT.parents[2] / ".local-test/ky-032-installer-r1/source/.local-test/design-installer-r1/pinned")))
SCRATCH = Path(os.environ.get("LOCALAPPDATA", tempfile.gettempdir())) / "Temp/opencode"
SCRATCH.mkdir(parents=True, exist_ok=True)


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


r3 = load("r3_under_test", ROOT / "backend/deploy/resume-design-0.21.0-r3.py")


def write(path, value):
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    path.write_bytes(json.dumps(value, sort_keys=True).encode() if not isinstance(value, bytes) else value)
    path.chmod(0o600)
    return path


class RecoveryPreflightTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix="r3-preflight-", dir=SCRATCH)
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.bundle = self.root / "bundle"
        self.bundle.mkdir(mode=0o700)
        # Load the actual immutable original installer hierarchy for each test.
        with tarfile.open(PINNED / "notification-0.20.0.tgz", "r:gz") as archive:
            for item in archive.getmembers():
                if item.name.endswith(".py") and not item.name.startswith("api/"):
                    path = self.bundle / item.name
                    path.parent.mkdir(parents=True, exist_ok=True)
                    path.write_bytes(archive.extractfile(item).read())
            manifest = json.load(archive.extractfile("validation.json"))
        self.n = load("r3_original_fixture_" + self.root.name.replace("-", "_"), self.bundle / "upgrade-notification.py")
        c = self.n.common
        c.BASE = self.root / "management"
        c.PWA = self.root / "pwa"
        c.DEPLOY = self.root / "deploy"
        c.CONFIG = self.root / "config.json"
        c.STATE = self.root / "state"
        c.BACKUPS = self.root / "backups"
        self.n.PREVIOUS_STATE = self.root / "visual-state"
        self.n.IDENTITY_STATE = self.root / "identity"
        for path in (c.STATE, c.BACKUPS, self.n.IDENTITY_STATE):
            path.mkdir(mode=0o700)
        write(c.PWA / "version.json", {"version": "0.19.0"})
        write(c.BASE / "web/version.json", {"version": "0.4.3"})
        write(c.BASE / "source/app.py", b"synthetic management source\n")
        write(c.DEPLOY / "management/runtime.json", {})
        write(c.DEPLOY / ".env", b"synthetic fixture, no secrets\n")
        write(c.DEPLOY / "docker-compose.release.json", {})
        write(c.CONFIG, {"mode": "production", "origin": "https://supp.khaanehyar.ir",
                         "web_root": str(c.BASE / "web"), "state_dir": str(self.n.IDENTITY_STATE)})
        with contextlib.closing(sqlite3.connect(self.n.IDENTITY_STATE / "management.sqlite3")) as database:
            database.executescript("CREATE TABLE jobs(status TEXT); CREATE TABLE accounts(id TEXT); CREATE TABLE metadata(id TEXT);")
        manifest.update({"baseline_pwa_sha256": c.tree(c.PWA), "baseline_web_sha256": c.tree(c.BASE / "web"),
                         "management_source_sha256": c.tree(c.BASE / "source"), "files_sha256": c.tree(self.bundle)})
        write(self.bundle / "validation.json", manifest)
        write(self.n.PREVIOUS_STATE / "journal.json", {"phase": "completed",
              "manifest_sha256": self.n.BASELINE_MANIFEST_SHA256,
              "new_pwa": manifest["baseline_pwa_sha256"], "protected": {"management_web": c.tree(c.BASE / "web")}})
        self.old_backup = c.BACKUPS / "before-0.20.0-original"
        self.old_backup.mkdir(mode=0o700)
        write(self.old_backup / "database-before.dump", b"synthetic dump fixture")
        self.old = {"phase": "failed-before-activation", "backup": str(self.old_backup),
                    "manifest_sha256": c.digest(self.bundle / "validation.json")}
        # Original journal belongs to the exact official manifest even though the
        # environment trees in this fixture are synthetic and separately hashed.
        self.addCleanup(patch.stopall)
        self.expected_manifest = c.digest(self.bundle / "validation.json")
        patch.dict(r3.MANIFESTS, {"notification-0.20.0.tgz": self.expected_manifest}).start()
        self.journal_path = write(c.STATE / "journal.json", self.old)
        self.old_raw = self.journal_path.read_bytes()
        self.report = {"schema": "kh-ky032-r2-diagnostic-v1", "r2_bundle_manifest_sha256": r3.R2_MANIFEST,
                       "notification_manifest_sha256": self.expected_manifest,
                       "result": "migration_passed_on_restored_copy", "temporary_db_cleanup": "ok",
                       "temporary_override_cleanup": "ok", "isolated_migration": {"ok": True, "stage": "migrate", "value": "MIGRATED"},
                       "live_baseline": {"pwa": "0.19.0", "management": "0.4.3", "api_source": "BASELINE",
                                         "database_revision": "0042_meal_inventory_links"}}
        self.report_path = write(self.old_backup / "diagnostics/r2-rehearsal-20261203T102512Z-12345678.json", self.report)
        self.events = []
        events = self.events

        class OriginalWithReadOnlyContainerStub(self.n.Installer):
            def system(inner, operation, *args, **kwargs):
                events.append("service:" + operation)
                return b"active"

            def container(inner, mode, **kwargs):
                events.append("verifier:" + mode)
                return {"source": "BASELINE", "database": "0042_meal_inventory_links"}[mode]

        # r3 overrides container; only the read-only transport is substituted.
        Notification, _ = r3.adapted_installers(self.n, SimpleNamespace(Installer=object), "adapter", "a" * 64)
        Notification.container = OriginalWithReadOnlyContainerStub.container
        Notification.system = OriginalWithReadOnlyContainerStub.system
        self.Notification = Notification
        self.addCleanup(self.close_logs)
        self.instances = []

    def close_logs(self):
        for instance in self.instances:
            if instance.log:
                instance.log.close()

    def instance(self):
        instance = self.Notification(self.bundle)
        self.instances.append(instance)
        return instance

    def original_unchanged(self):
        self.assertEqual(self.journal_path.read_bytes(), self.old_raw)

    def test_archives_exact_original_and_report_only_after_original_preflight(self):
        # Leave old staging trees in place: the new attempt must preserve them.
        old_stage = self.n.common.PWA.with_name("pwa.notify020-next")
        write(old_stage / "untouched", b"old incomplete stage")
        instance = self.instance()
        instance.preflight()
        self.assertEqual(self.events, ["service:is-active", "verifier:source", "verifier:database"])
        self.assertEqual((instance.backup / "r3-transition/previous-journal.json").read_bytes(), self.old_raw)
        self.assertEqual((instance.backup / "r3-transition/successful-rehearsal.json").read_bytes(), self.report_path.read_bytes())
        journal = json.loads(self.journal_path.read_bytes())
        self.assertEqual(journal["phase"], "preflight")
        self.assertEqual(journal["backup"], str(instance.backup))
        self.assertNotEqual(instance.backup, self.old_backup)
        self.assertEqual((old_stage / "untouched").read_bytes(), b"old incomplete stage")
        self.assertRegex(instance.staging_suffix, r"^\.notify020-r3-[0-9a-f]{16}$")
        self.assertEqual(self.n.common.STATE, self.journal_path.parent)

    def test_original_full_web_hash_gate_refuses_tampering(self):
        write(self.n.common.PWA / "unexpected.txt", b"changed")
        with self.assertRaisesRegex(ValueError, "files differ"):
            self.instance().preflight()
        self.original_unchanged()

    def test_original_live_schema_gate_refuses_0043_or_unknown_drift(self):
        with patch.object(self.Notification, "container", side_effect=["BASELINE", "0043_notification_openings"]):
            with self.assertRaisesRegex(ValueError, "0042"):
                self.instance().preflight()
        self.original_unchanged()

    def test_pending_management_jobs_still_refuse_upgrade(self):
        with contextlib.closing(sqlite3.connect(self.n.IDENTITY_STATE / "management.sqlite3")) as db:
            db.execute("INSERT INTO jobs VALUES ('queued')")
            db.commit()
        with self.assertRaisesRegex(ValueError, "pending"):
            self.instance().preflight()
        self.original_unchanged()

    def test_failed_report_or_missing_cleanup_never_allows_transition(self):
        for key, value in (("result", "reproduced_failure"), ("temporary_db_cleanup", "failed"),
                           ("r2_bundle_manifest_sha256", "b" * 64), ("isolated_migration", {"ok": True, "value": "ALREADY"})):
            report = self.report | {key: value}
            write(self.report_path, report)
            with self.subTest(key=key), self.assertRaisesRegex(ValueError, "does not prove"):
                self.instance().preflight()
            self.original_unchanged()

    def test_unknown_journal_phase_or_activation_is_rejected(self):
        for phase, activated in (("migrated", False), ("preflight", False), ("failed-before-activation", True)):
            write(self.journal_path, self.old | {"phase": phase, "activated": activated})
            before = self.journal_path.read_bytes()
            with self.subTest(phase=phase), self.assertRaises(ValueError):
                self.instance().preflight()
            self.assertEqual(self.journal_path.read_bytes(), before)

    def test_insufficient_disk_stops_before_any_new_attempt(self):
        with patch.object(r3.shutil, "disk_usage", return_value=SimpleNamespace(free=1024)):
            with self.assertRaisesRegex(ValueError, "disk space"):
                self.instance().preflight()
        self.original_unchanged()
        self.assertFalse((self.n.common.STATE / "r3-attempts").exists())

    def test_changed_journal_during_preflight_is_not_overwritten(self):
        changed = self.old | {"phase": "migrated"}
        original = r3.durable_file
        def race(path, data):
            original(path, data)
            if path.name == "transition.json":
                write(self.journal_path, changed)
        with patch.object(r3, "durable_file", side_effect=race):
            with self.assertRaisesRegex(ValueError, "journal changed"):
                self.instance().preflight()
        self.assertEqual(json.loads(self.journal_path.read_bytes()), changed)

    def test_failed_evidence_archive_does_not_replace_old_journal(self):
        with patch.object(r3, "durable_file", side_effect=OSError("fixture disk failure")):
            with self.assertRaises(OSError):
                self.instance().preflight()
        self.original_unchanged()
        self.assertEqual(self.n.common.STATE, self.journal_path.parent)

    def test_crash_before_atomic_transition_leaves_old_journal_intact(self):
        atomic = self.n.common.atomic
        def interrupt(path, value):
            if path == self.journal_path:
                raise OSError("fixture simulated interruption")
            return atomic(path, value)
        with patch.object(self.n.common, "atomic", side_effect=interrupt):
            with self.assertRaises(OSError):
                self.instance().preflight()
        self.original_unchanged()

    def test_r3_preflight_interruption_restarts_with_new_backup_and_archive(self):
        first = self.instance()
        first.preflight()
        first_raw = self.journal_path.read_bytes()
        second = self.instance()
        second.preflight()
        self.assertNotEqual(first.backup, second.backup)
        self.assertNotEqual(first.staging_suffix, second.staging_suffix)
        self.assertEqual((second.backup / "r3-transition/previous-journal.json").read_bytes(), first_raw)
        self.assertEqual((first.backup / "r3-transition/previous-journal.json").read_bytes(), self.old_raw)

    def test_original_apply_build_failure_preserves_recoverable_preflight_and_services(self):
        instance = self.instance()
        with patch.object(self.Notification, "compose", return_value=b"fixture-container"), patch.object(
                self.Notification, "run", side_effect=[b"fixture-image", b"", OSError("fixture build failure")]):
            with self.assertRaises(OSError):
                instance.apply()
        self.assertEqual(json.loads(self.journal_path.read_bytes())["phase"], "preflight")
        self.assertNotIn("service:stop", self.events)
        self.assertEqual((instance.backup / "r3-transition/previous-journal.json").read_bytes(), self.old_raw)
        self.instance().preflight()

    def test_archived_evidence_tampering_blocks_same_release_resume(self):
        first = self.instance()
        first.preflight()
        write(first.backup / "r3-transition/previous-journal.json", {"phase": "changed"})
        current = self.journal_path.read_bytes()
        with self.assertRaisesRegex(ValueError, "evidence changed"):
            self.instance().preflight()
        self.assertEqual(self.journal_path.read_bytes(), current)

    def test_post_activation_resume_retains_original_native_checks_and_suffix(self):
        first = self.instance()
        first.preflight()
        journal = json.loads(self.journal_path.read_bytes()) | {"phase": "activated", "activated": True}
        write(self.journal_path, journal)
        current = self.journal_path.read_bytes()
        second = self.instance()
        second.preflight()
        self.assertEqual(second.staging_suffix, first.staging_suffix)
        self.assertEqual(second.backup, first.backup)
        self.assertTrue(second.quiesced)
        self.assertEqual(self.journal_path.read_bytes(), current)

    @unittest.skipUnless(os.name == "posix", "Native Linux permissions")
    def test_readable_or_hardlinked_report_is_rejected(self):
        self.report_path.chmod(0o644)
        with self.assertRaises(ValueError):
            self.instance().preflight()
        self.report_path.chmod(0o600)
        os.link(self.report_path, self.report_path.with_suffix(".alias"))
        with self.assertRaises(ValueError):
            self.instance().preflight()
        self.original_unchanged()


class PayloadTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix="r3-payload-", dir=SCRATCH)
        self.addCleanup(self.temporary.cleanup)
        self.bundle = Path(self.temporary.name)
        with tarfile.open(PINNED / "notification-0.20.0.tgz", "r:gz") as archive:
            for name in ("validation.json", "notification-container.py"):
                (self.bundle / name).write_bytes(archive.extractfile(name).read())
        self.adapter = (ROOT / "backend/deploy/design-schema-compatibility-r2.py").read_text(encoding="utf-8")

    def test_ordinal_overlay_only_enters_explicit_restore_payload(self):
        live = r3.container_program(self.bundle, self.adapter, "database")
        temporary = r3.container_program(self.bundle, self.adapter, "database", "khaneyar_notification_restore_" + "a" * 16)
        self.assertNotIn(r3.OVERLAY.encode(), live)
        self.assertIn(r3.OVERLAY.encode(), temporary)
        self.assertEqual(live, r3.r2.container_program(self.bundle, self.adapter, "database"))
        compile(temporary, "r3-container", "exec")

    def test_live_or_untrusted_database_override_is_rejected(self):
        for database in ("production", "khaneyar_notification_restore_BAD", "khaneyar_notification_restore_" + "f" * 64):
            with self.subTest(database=database), self.assertRaises(ValueError):
                r3.container_program(self.bundle, self.adapter, "migrate", database)

    def test_running_api_cannot_take_override_or_migrate(self):
        Notification, _ = r3.adapted_installers(SimpleNamespace(Installer=object), SimpleNamespace(Installer=object), self.adapter, "a" * 64)
        instance = Notification()
        for mode, kwargs in (("migrate", {"running": True}), ("database", {"running": True, "database": "production"}),
                             ("migrate", {"image": True})):
            with self.subTest(mode=mode, kwargs=kwargs), self.assertRaises(ValueError):
                instance.container(mode, **kwargs)


if __name__ == "__main__":
    unittest.main(verbosity=2)
