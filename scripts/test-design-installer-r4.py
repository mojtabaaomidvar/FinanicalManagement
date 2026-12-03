"""Test content-selected reports together with inherited actual preflight boundaries."""
import copy
import importlib.util
import json
import os
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


r4 = load("r4_under_test", ROOT / "backend/deploy/resume-design-0.21.0-r4.py")
inherited = load("r4_inherited_r3_tests", ROOT / "scripts/test-design-installer-r3.py")
inherited.r3 = r4.runtime


class R4PreflightTests(inherited.RecoveryPreflightTests):
    def setUp(self):
        super().setUp()
        # Every inherited recovery test now exercises a different valid report
        # timestamp, reproducing the server issue rather than the hardcoded name.
        actual_path = self.report_path.with_name("r2-rehearsal-20261203T101927Z-a1b2c3d4.json")
        self.report_path.rename(actual_path)
        self.report_path = actual_path

    def test_selector_skips_failed_newer_reports_and_keeps_exact_success_bytes(self):
        failed = self.report | {"result": "restored_backup_baseline_mismatch"}
        inherited.write(self.report_path.with_name("r2-rehearsal-20261203T230000Z-00000000.json"), failed)
        instance = self.instance()
        instance.preflight()
        self.assertEqual((instance.backup / "r3-transition/successful-rehearsal.json").read_bytes(), self.report_path.read_bytes())
        self.assertEqual(instance.journal["recovery_r3"]["successful_report_path"], str(self.report_path))

    def test_multiple_equivalent_successes_have_deterministic_selection(self):
        newer = inherited.write(self.report_path.with_name("r2-rehearsal-20261203T110000Z-00000001.json"), self.report)
        path, raw = r4.successful_report(self.old_backup)
        self.assertEqual(path, newer)
        self.assertEqual(raw, newer.read_bytes())

    def test_no_valid_report_preserves_canonical_journal(self):
        inherited.write(self.report_path, {"result": "migration_passed_on_restored_copy"})
        with self.assertRaises(r4.ReportSelectionError) as caught:
            self.instance().preflight()
        self.assertEqual(caught.exception.code, "no_valid_protected_success_report")
        self.original_unchanged()

    def test_every_success_contract_field_is_required(self):
        for key in ("schema", "r2_bundle_manifest_sha256", "notification_manifest_sha256", "result",
                    "temporary_db_cleanup", "temporary_override_cleanup", "isolated_migration", "live_baseline"):
            report = copy.deepcopy(self.report)
            del report[key]
            self.assertFalse(r4.proves_success(report), key)
        for key in ("failure", "temporary_database_for_cleanup"):
            self.assertFalse(r4.proves_success(self.report | {key: None}), key)

    def test_wrong_pins_baseline_migration_and_boolean_result_are_rejected(self):
        variants = [self.report | {"r2_bundle_manifest_sha256": "a" * 64},
                    self.report | {"notification_manifest_sha256": "b" * 64},
                    self.report | {"isolated_migration": {"ok": True, "stage": "migrate", "value": "ALREADY"}},
                    self.report | {"isolated_migration": {"ok": 1, "stage": "migrate", "value": "MIGRATED"}},
                    self.report | {"live_baseline": self.report["live_baseline"] | {"database_revision": "0043_notification_openings"}}]
        for report in variants:
            self.assertFalse(r4.proves_success(report))

    def test_non_json_and_nonstandard_names_cannot_be_selected(self):
        self.report_path.write_bytes(b"not json")
        inherited.write(self.report_path.with_name("r2-rehearsal-untrusted.json"), self.report)
        with self.assertRaises(r4.ReportSelectionError):
            r4.successful_report(self.old_backup)

    def test_report_count_is_bounded(self):
        for number in range(128):
            inherited.write(self.report_path.with_name("r2-rehearsal-20261203T120000Z-" + format(number, "08x") + ".json"), {})
        with self.assertRaises(r4.ReportSelectionError) as caught:
            r4.successful_report(self.old_backup)
        self.assertEqual(caught.exception.code, "too_many_report_files")

    def test_failure_summary_excludes_exception_messages_and_full_paths(self):
        try:
            raise ValueError("synthetic private customer and SQL text")
        except ValueError as error:
            summary = r4.failure_summary(error)
        self.assertNotIn("private customer", summary)
        self.assertNotIn(str(ROOT), summary)
        self.assertIn("test_failure_summary", summary)


class R4PayloadTests(inherited.PayloadTests):
    pass


if __name__ == "__main__":
    unittest.main(verbosity=2)
