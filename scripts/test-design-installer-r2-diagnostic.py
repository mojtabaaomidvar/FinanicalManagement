"""Unit tests for the scrubbed, isolated r2 rehearsal diagnostic."""
from __future__ import annotations

import importlib.util
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location(
    "design_installer_r2_diagnostic_under_test",
    ROOT / "backend/deploy/diagnose-design-installer-r2.py",
)
assert SPEC and SPEC.loader
diagnostic = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(diagnostic)


class DiagnosticSanitizationTests(unittest.TestCase):
    def test_exception_report_keeps_sqlstate_and_safe_identifiers_not_message(self):
        class Diag:
            schema_name = "public"
            table_name = "notification_openings"
            column_name = None
            constraint_name = "ck_notification_opening_key_length"

        class DriverError(Exception):
            sqlstate = "23514"
            diag = Diag()

        private_value = "private-customer-value-9f132"
        cause = DriverError("constraint violation with " + private_value)
        error = RuntimeError("wrapper " + private_value)
        error.orig = cause
        error.__cause__ = cause

        result = diagnostic.exception_report(error, stage="migration")
        encoded = json.dumps(result)
        self.assertEqual(result["sqlstate"], "23514")
        self.assertEqual(result["database_object"]["constraint_name"], "ck_notification_opening_key_length")
        self.assertNotIn(private_value, encoded)
        self.assertNotIn("constraint violation", encoded)

    def test_only_allowlisted_static_reason_is_reported(self):
        safe = RuntimeError("Installed 0042 database schema differs from the rehearsed baseline")
        self.assertEqual(diagnostic.exception_report(safe, stage="migration")["reason_code"],
                         "baseline_schema_mismatch")
        unsafe = RuntimeError("database value 12345 is invalid")
        self.assertIsNone(diagnostic.exception_report(unsafe, stage="migration")["reason_code"])

    def test_generated_container_wrapper_suppresses_private_exception_text(self):
        private_value = "real-row-sensitive-value-87c12"
        helper = f'''from __future__ import annotations
def schema_snapshot(_connection): return {{}}
def main(mode, contract, database=None):
    if mode == "migrate": raise ValueError({private_value!r})
    print("BASELINE")
if __name__ == "__main__": pass
'''.encode()
        adapter = "def install_schema_guard(namespace, contract): pass\n"
        code = diagnostic.diagnostic_program(
            helper, adapter,
            {"baseline_schema_sha256": "a" * 64, "target_schema_sha256": "b" * 64},
            "migrate", "khaneyar_notification_restore_" + "1" * 32,
        )
        completed = subprocess.run([sys.executable, "-c", code.decode()], capture_output=True,
                                   text=True, timeout=20, check=False)
        self.assertEqual(completed.returncode, 10, completed.stderr)
        report = diagnostic.parse_diagnostic_output(completed.stdout.encode())
        self.assertFalse(report["ok"])
        self.assertEqual(report["error_class"], "ValueError")
        self.assertNotIn(private_value, completed.stdout + completed.stderr)

    def test_generated_container_wrapper_preserves_only_verified_status_values(self):
        helper = b'''from __future__ import annotations
def schema_snapshot(_connection): return {}
def main(mode, contract, database=None): print("MIGRATED")
if __name__ == "__main__": pass
'''
        code = diagnostic.diagnostic_program(
            helper, "def install_schema_guard(namespace, contract): pass\n",
            {"baseline_schema_sha256": "a" * 64, "target_schema_sha256": "b" * 64},
            "migrate", "khaneyar_notification_restore_" + "2" * 32,
        )
        completed = subprocess.run([sys.executable, "-c", code.decode()], capture_output=True,
                                   text=True, timeout=20, check=False)
        self.assertEqual(completed.returncode, 0, completed.stderr)
        self.assertEqual(diagnostic.parse_diagnostic_output(completed.stdout.encode()),
                         {"ok": True, "stage": "migrate", "value": "MIGRATED"})


class PreflightAndCommandTests(unittest.TestCase):
    def test_journal_requires_failed_before_activation_and_exact_backup(self):
        with tempfile.TemporaryDirectory(prefix="r2-diag-journal-") as temporary:
            root = Path(temporary)
            backup_root = root / "backups"
            backup = backup_root / "before-0.20.0-test"
            backup.mkdir(parents=True)
            backup.chmod(0o700)
            (backup / "database-before.dump").write_bytes(b"disposable test dump")
            (backup / "database-before.dump").chmod(0o600)
            journal = root / "state" / "journal.json"
            journal.parent.mkdir()
            journal.write_text(json.dumps({
                "phase": "failed-before-activation", "activated": False,
                "manifest_sha256": "c" * 64, "backup": str(backup),
            }), encoding="utf-8")
            journal.chmod(0o600)
            value, resolved = diagnostic.validate_journal(journal, backup_root, "c" * 64)
            self.assertEqual(value["phase"], "failed-before-activation")
            self.assertEqual(resolved, backup)
            value["phase"] = "activated"
            journal.write_text(json.dumps(value), encoding="utf-8")
            journal.chmod(0o600)
            with self.assertRaisesRegex(diagnostic.DiagnosticFailure, "journal_not_failed"):
                diagnostic.validate_journal(journal, backup_root, "c" * 64)
            value["phase"] = "failed-before-activation"
            value.pop("activated")
            journal.write_text(json.dumps(value), encoding="utf-8")
            journal.chmod(0o600)
            value, resolved = diagnostic.validate_journal(journal, backup_root, "c" * 64)
            self.assertNotIn("activated", value)
            self.assertEqual(resolved, backup)
            value["activated"] = True
            journal.write_text(json.dumps(value), encoding="utf-8")
            journal.chmod(0o600)
            with self.assertRaisesRegex(diagnostic.DiagnosticFailure, "journal_not_failed"):
                diagnostic.validate_journal(journal, backup_root, "c" * 64)

    def test_compose_resolution_stays_inside_deployment_directory(self):
        with tempfile.TemporaryDirectory(prefix="r2-diag-compose-") as temporary:
            root = Path(temporary)
            (root / "docker-compose.yml").write_text("services: {}\n", encoding="utf-8")
            (root / "docker-compose.release.json").write_text("{}", encoding="utf-8")
            config = {"services": {"api": {"environment": {
                "COMPOSE_FILE": "docker-compose.yml:docker-compose.release.json"
            }}}}
            files = diagnostic.resolve_compose_files(config, root)
            self.assertEqual(len(files), 2)
            outside = root.parent / (root.name + "-outside.yml")
            outside.write_text("services: {}\n", encoding="utf-8")
            unsafe = {"services": {"api": {"environment": {
                "COMPOSE_FILE": "../" + outside.name
            }}}}
            with self.assertRaisesRegex(diagnostic.DiagnosticFailure, "outside_deployment_root"):
                diagnostic.resolve_compose_files(unsafe, root)

    def test_temporary_override_changes_only_the_api_image(self):
        with tempfile.TemporaryDirectory(prefix="r2-diag-override-") as temporary:
            path = diagnostic.make_compose_override(Path(temporary), "khaneyar-api:v0.20.0")
            value = json.loads(path.read_bytes())
            self.assertEqual(value, {"services": {"api": {"image": "khaneyar-api:v0.20.0"}}})
            self.assertFalse(path.is_symlink())

    def test_rehearsal_container_command_never_starts_or_reconfigures_services(self):
        prefix = ["docker", "compose", "-f", "/tmp/source.yml", "-f", "/var/tmp/override.json"]
        command = diagnostic.compose_probe_command(prefix, running=False)
        self.assertIn("run", command)
        self.assertIn("--no-deps", command)
        self.assertIn("--pull", command)
        self.assertIn("never", command)
        self.assertNotIn("up", command)
        self.assertNotIn("stop", command)


class IsolatedRehearsalTests(unittest.TestCase):
    def setUp(self):
        self.prefix = ["docker", "compose", "-f", "compose.yml", "-f", "temporary.json"]
        self.helper = b'''from __future__ import annotations
def schema_snapshot(_connection): return {}
def main(mode, contract, database=None): print("BASELINE")
if __name__ == "__main__": pass
'''
        self.adapter = "def install_schema_guard(namespace, contract): pass\n"
        self.contract = {"baseline_schema_sha256": "a" * 64, "target_schema_sha256": "b" * 64}
        self.temporary = tempfile.TemporaryDirectory(prefix="r2-diag-restore-")
        self.addCleanup(self.temporary.cleanup)
        self.dump = Path(self.temporary.name) / "database-before.dump"
        self.dump.write_bytes(b"synthetic protected-dump fixture")

    def report(self, value, *, ok=True):
        payload = {"ok": ok, "stage": "database" if value in {
                       "BASELINE", diagnostic.BASELINE_REVISION, diagnostic.TARGET_REVISION
                   } else "migrate",
                   "value": value} if ok else {
                       "ok": False, "stage": "migrate", "error_class": "IntegrityError",
                       "reason_code": "notification_constraints_missing", "sqlstate": "23514",
                       "database_object": {"constraint_name": "notification_openings_key_valid"},
                       "exception_chain": ["IntegrityError"], "frames": [],
                   }
        return diagnostic.REPORT_PREFIX.encode() + json.dumps(payload).encode() + b"\n"

    def test_successful_failure_reproduction_always_drops_only_temp_database(self):
        calls = []

        def runner(command, **kwargs):
            calls.append((command, kwargs))
            joined = " ".join(command)
            if "createdb" in joined:
                return subprocess.CompletedProcess(command, 0, b"", b"")
            if "pg_restore" in joined:
                self.assertEqual(kwargs["stdin"].read(), b"synthetic protected-dump fixture")
                return subprocess.CompletedProcess(command, 0, b"", b"")
            if "dropdb --if-exists" in joined:
                return subprocess.CompletedProcess(command, 0, b"", b"")
            mode = "database" if b"_diag_mode='database'" in kwargs["data"] else "migrate"
            if mode == "database":
                return subprocess.CompletedProcess(command, 0,
                                                   self.report(diagnostic.BASELINE_REVISION), b"")
            return subprocess.CompletedProcess(command, 10, self.report("reproduced", ok=False), b"")

        result = diagnostic.run_isolated_rehearsal(
            self.prefix, self.dump, self.helper, self.adapter, self.contract, runner,
        )
        self.assertEqual(result["result"], "reproduced_failure")
        self.assertEqual(result["temporary_db_cleanup"], "ok")
        self.assertEqual(result["isolated_migration"]["sqlstate"], "23514")
        self.assertEqual(len(calls), 5)  # create, restore, read-only baseline, migration, drop
        migration = calls[3]
        self.assertIn("--no-deps", migration[0])
        self.assertEqual(migration[1]["check"], False)
        temp_names = {arg for command, _ in calls for arg in command
                      if isinstance(arg, str) and arg.startswith("khaneyar_notification_restore_")}
        self.assertEqual(len(temp_names), 1)
        self.assertLessEqual(max(map(len, temp_names)), 63)
        self.assertIn("--if-exists", " ".join(calls[-1][0]))

    def test_restore_failure_still_attempts_temporary_database_cleanup(self):
        calls = []

        def runner(command, **kwargs):
            calls.append(command)
            if "pg_restore" in " ".join(command):
                raise diagnostic.DiagnosticFailure("restore", "command_failed", command_exit=1)
            return subprocess.CompletedProcess(command, 0, b"", b"")

        result = diagnostic.run_isolated_rehearsal(
            self.prefix, self.dump, self.helper, self.adapter, self.contract, runner,
        )
        self.assertEqual(result["result"], "temporary_rehearsal_command_failed")
        self.assertEqual(result["temporary_db_cleanup"], "ok")
        self.assertIn("dropdb --if-exists", " ".join(calls[-1]))
        self.assertEqual(len(calls), 3)

    def test_baseline_mismatch_skips_migration_but_cleans_database(self):
        calls = []

        def runner(command, **kwargs):
            calls.append(command)
            if "api" in command:
                return subprocess.CompletedProcess(command, 0,
                                                   self.report(diagnostic.TARGET_REVISION), b"")
            return subprocess.CompletedProcess(command, 0, b"", b"")

        result = diagnostic.run_isolated_rehearsal(
            self.prefix, self.dump, self.helper, self.adapter, self.contract, runner,
        )
        self.assertEqual(result["result"], "restored_backup_baseline_mismatch")
        self.assertEqual(result["temporary_db_cleanup"], "ok")
        self.assertFalse(any("migrate" in str(command) for command in calls))
        self.assertIn("dropdb --if-exists", " ".join(calls[-1]))

    def test_failed_normal_drop_attempts_forced_drop_and_preserves_cleanup_name(self):
        calls = []

        def runner(command, **kwargs):
            calls.append(command)
            joined = " ".join(command)
            if "createdb" in joined or "pg_restore" in joined:
                return subprocess.CompletedProcess(command, 0, b"", b"")
            if "dropdb --if-exists" in joined:
                raise diagnostic.DiagnosticFailure("cleanup", "command_failed", command_exit=1)
            if "dropdb --force" in joined:
                raise diagnostic.DiagnosticFailure("cleanup", "command_failed", command_exit=1)
            mode = "database" if b"_diag_mode='database'" in kwargs["data"] else "migrate"
            output = (self.report(diagnostic.BASELINE_REVISION) if mode == "database"
                      else self.report("MIGRATED"))
            return subprocess.CompletedProcess(command, 0, output, b"")

        result = diagnostic.run_isolated_rehearsal(
            self.prefix, self.dump, self.helper, self.adapter, self.contract, runner,
        )
        self.assertEqual(result["temporary_db_cleanup"], "failed")
        self.assertTrue(result["temporary_database_for_cleanup"].startswith(
            "khaneyar_notification_restore_"))
        self.assertIn("dropdb --force", " ".join(calls[-1]))


if __name__ == "__main__":
    unittest.main(verbosity=2)
