"""Exercise the existing lifecycle against the exact 0.18.0 installer contract."""
import importlib.util
import os
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, ROOT / path)
    result = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(result)
    return result


tests = load("layout_lifecycle_tests", "scripts/test-wallet-compact-release.py")
layout = load("layout_installer", "backend/deploy/upgrade-wallet-layout.py")
tests.release = layout.compact
os.environ["WALLET_PACKAGE_SCRIPT"] = "scripts/package-wallet-layout-release.py"
os.environ["WALLET_INSTALLER_NAME"] = "upgrade-wallet-layout.py"


class InstallerTests(tests.InstallerTests):
    def test_completed_prior_wallet_journal_and_backup_are_preserved(self):
        previous = layout.compact.PREVIOUS_STATE
        previous.mkdir()
        journal = previous / "journal.json"
        journal.write_text('{"phase":"completed","receipt":"prior-wallet-fixture"}')
        old_backup = self.live.with_name(self.live.name + ".wallet016-before")
        old_backup.mkdir()
        (old_backup / "receipt.txt").write_text("keep prior wallet backup")
        before = journal.read_bytes(), layout.common.tree(old_backup)
        self.installer.apply()
        self.complete()
        self.assertEqual((journal.read_bytes(), layout.common.tree(old_backup)), before)


if __name__ == "__main__":
    unittest.main()
