"""Disposable lifecycle checks; Docker/systemd and private identity are doubles."""
import importlib.util
import io
import json
import os
import sys
import tarfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]


def module(name, path):
    spec = importlib.util.spec_from_file_location(name, ROOT / path)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


tests = module("visual_lifecycle_tests", "scripts/test-wallet-compact-release.py")
release = module("visual_installer", "backend/deploy/upgrade-visual.py")
tests.release = release.compact


class InstallerTests(tests.InstallerTests):
    def setUp(self):
        super().setUp()
        self.manifest["baseline_manifest_sha256"] = release.BASELINE_MANIFEST_SHA256
        self.installer.manifest = self.manifest
        (self.installer.bundle / "validation.json").write_text(json.dumps(self.manifest))
        previous = release.compact.PREVIOUS_STATE
        previous.mkdir()
        (previous / "journal.json").write_text(json.dumps({"phase": "completed", "manifest_sha256": release.BASELINE_MANIFEST_SHA256,
            "new_pwa": self.manifest["baseline_pwa_sha256"], "new_web": self.manifest["baseline_web_sha256"]}))

    def test_unfinished_previous_history_journal_is_preserved(self):
        journal = release.compact.PREVIOUS_STATE / "journal.json"
        journal.write_text('{"phase":"activating"}')
        before = journal.read_bytes()
        with self.assertRaisesRegex(ValueError, "Previous history installation"):
            self.installer.apply()
        self.assertEqual(journal.read_bytes(), before)

    def test_missing_prior_journal_blocks_before_activation(self):
        (release.compact.PREVIOUS_STATE / "journal.json").unlink()
        with self.assertRaisesRegex(ValueError, "journal is required"):
            self.installer.apply()
        self.assertEqual((self.live / "index.html").read_text(), "baseline 0.18.1")

    def test_wrong_baseline_manifest_is_rejected(self):
        self.installer.manifest["baseline_manifest_sha256"] = "0" * 64
        with self.assertRaisesRegex(ValueError, "baseline manifest"):
            self.installer.apply()

    def test_completed_prior_receipt_and_management_files_are_preserved(self):
        journal = release.compact.PREVIOUS_STATE / "journal.json"
        before = journal.read_bytes(), release.common.tree(release.common.BASE / "web")
        self.installer.apply()
        self.complete()
        self.assertEqual((journal.read_bytes(), release.common.tree(release.common.BASE / "web")), before)

    def test_bootstrap_uses_atomic_extraction_and_rejects_unknown_or_unsafe_bytes(self):
        package = module("visual_package_test", "scripts/package-visual-release.py")
        bootstrap = package.bootstrap("a" * 64).decode()
        self.assertIn("/v0.19.0/visual-0.19.0.tgz", bootstrap)
        self.assertIn('"$release/upgrade-visual.py"', bootstrap)
        code = bootstrap.split("<<'EXTRACT'\n", 1)[1].split("\nEXTRACT\n", 1)[0]
        target = self.root / "extracted"
        code = code.replace("target=pathlib.Path('/opt/khaneyar-management/releases/visual-0.19.0')", "target=pathlib.Path(" + repr(str(target)) + ")")
        archive = self.root / "bundle.tgz"
        def write(name, link=False):
            with tarfile.open(archive, "w:gz") as stream:
                item = tarfile.TarInfo(name)
                item.size = 7
                if link:
                    item.type, item.linkname, item.size = tarfile.SYMTYPE, "../outside", 0
                stream.addfile(item, None if link else io.BytesIO(b"checked"))
        def extract():
            before = os.umask(0o077)
            try:
                with patch.object(sys, "argv", ["extract", str(archive)]):
                    exec(compile(code, "local-visual-bootstrap-test", "exec"), {})
            finally:
                os.umask(before)
        write("pwa/index.html")
        extract()
        extract()
        (target / "pwa/index.html").write_text("operator edit")
        with self.assertRaises(SystemExit):
            extract()
        for name, link in (("../outside", False), ("pwa/link", True)):
            write(name, link)
            with self.assertRaises(SystemExit):
                extract()
        self.assertFalse((self.root / "outside").exists())


if __name__ == "__main__":
    unittest.main()
