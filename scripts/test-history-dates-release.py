"""Reuse the reviewed two-tree lifecycle tests with the new pinned contract."""
import importlib.util
import json
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, ROOT / path)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


tests = load("history_dates_shared_tests", "scripts/test-history-compact-release.py")
dates = load("history_dates_installer", "backend/deploy/upgrade-history-dates.py")
tests.release = dates.history


class ReleaseTests(tests.ReleaseTests):
    def test_previous_official_history_archive_matches_the_installer_pin(self):
        baseline = ROOT / ".local-test/history-dates-release/baseline-validation.json"
        self.assertEqual(dates.common.digest(baseline), dates.history.BASELINE_MANIFEST_SHA256)
        value = json.loads(baseline.read_bytes())
        self.assertEqual((value["tag"], value["source_commit"]),
                         ("v0.18.0", dates.history.BASELINE_COMMIT))
        self.assertEqual((value["software_version"], value["management_version"]),
                         ("0.18.0", "0.4.2"))

    def test_release_uses_separate_paths_and_preserves_prior_wallet_journal(self):
        self.assertEqual(dates.history.PREVIOUS_STATE.name, "wallet-0.18.0")
        self.assertEqual(dates.history.STAGE_SUFFIX, "history-dates-0.18.1")
        for kind in ("pwa", "web"):
            self.assertIn("history-dates-0.18.1", self.installer.paths(kind)[1].name)
        self.exercise_preflight()

    def test_new_bootstrap_pins_the_tag_archive_and_unique_extracted_directory(self):
        package = load("history_dates_package_test", "scripts/package-history-dates-release.py")
        value = package.bootstrap("a" * 64).decode()
        self.assertIn("/v0.18.1/history-dates-0.18.1.tgz", value)
        self.assertIn("/releases/history-dates-0.18.1", value)
        self.assertIn('"$release/upgrade-history-dates.py"', value)
        self.assertIn("a" * 64, value)
        self.assertNotIn("/v0.16.1/", value)

    def test_wrapper_sets_both_public_versions_and_uses_no_service_restart(self):
        self.assertEqual((dates.history.PWA_VERSION, dates.history.MANAGEMENT_VERSION),
                         ("0.18.1", "0.4.3"))
        with patch.object(self.installer, "compose", side_effect=AssertionError("No writes")):
            self.apply()
        self.assert_complete()


if __name__ == "__main__":
    unittest.main()
