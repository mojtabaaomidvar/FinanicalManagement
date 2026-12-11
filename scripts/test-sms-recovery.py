"""Exercise the unchanged SMS lifecycle with receipts emitted by its real predecessor.

Files, journals, staging and backups are real and disposable. Docker, systemd,
HTTPS and private identity are explicit doubles inherited from the release suite.
"""
import contextlib
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tarfile
import unittest
from unittest.mock import patch

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]


def load(name, filename):
    spec = importlib.util.spec_from_file_location(name, ROOT / filename)
    result = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(result)
    return result


prior = load("recovery_027_tests", "scripts/test-sms-release.py")
current = load("recovery_028_tests", "scripts/test-sms-auto-release.py")


class SmsRecoveryTests(current.SmsReleaseTests):
    def setUp(self):
        super().setUp()
        self.recovery = load("sms_recovery_tests", "backend/deploy/resume-sms-0.28.0-r1.py")
        producer = prior.SmsReleaseTests("test_complete_repeat_and_private_backup_without_restarts_or_migrations")
        producer.setUp()
        try:
            producer.run_install()
            receipt = (producer.r.common.STATE / "journal.json").read_bytes()
            producer_hash = producer.r.common.digest(producer.bundle / "validation.json")
            self.assertEqual(json.loads(receipt)["new_pwa"], self.m["baseline_pwa_sha256"])
            self.assertEqual(json.loads(receipt)["manifest_sha256"], producer_hash)
            self.assertNotIn("pwa_sha256", json.loads(receipt))
            self.assertNotIn("management_web_sha256", json.loads(receipt))
        finally:
            producer.doCleanups()
        # The producer's synthetic manifest has its own real digest. Keep its
        # emitted receipt untouched; bind the consumer fixture to that digest.
        self.enterContext(patch.object(self.r, "BASELINE_MANIFEST", producer_hash))
        self.m["baseline_manifest_sha256"] = producer_hash
        self.receipt.write_bytes(receipt)
        self.write_manifest()
        self.before = (self.r.common.tree(self.r.common.DEPLOY), self.r.common.tree(self.r.common.BASE),
                       receipt, self.r.NGINX.read_bytes(), self.r.GATEWAY_ENV.read_bytes())
        corrected = self.recovery.corrected_installer(self.r)
        existing_double = self.Double

        class Double(corrected, existing_double):
            pass

        self.Double = Double

    def test_original_consumer_rejects_actual_producer_before_any_backup(self):
        with contextlib.redirect_stdout(io.StringIO()), self.assertRaisesRegex(ValueError, "exact 0.27.0 inventory"):
            self.r.Installer(self.bundle).apply()
        self.assertFalse(self.r.common.BACKUPS.exists())
        self.assertFalse((self.r.common.STATE / "journal.json").exists())
        self.run_install()
        self.assertEqual(self.installer.journal["phase"], "completed")

    def test_canonical_receipt_contract_fails_closed_without_legacy_fallback(self):
        original = self.receipt.read_bytes()
        changes = [
            {"manifest_sha256": "changed"}, {"phase": "activating"},
            {"new_pwa": {}}, {"new_pwa": None}, {"protected": None},
            {"protected": {}}, {"protected": {"management_web": {}}},
            {"new_pwa": {}, "pwa_sha256": self.m["baseline_pwa_sha256"],
             "management_web_sha256": self.m["baseline_web_sha256"]},
        ]
        try:
            for change in changes:
                with self.subTest(change=list(change)):
                    self.receipt.write_text(json.dumps(json.loads(original) | change))
                    with self.assertRaises(ValueError):
                        self.run_install()
                    self.assertFalse(self.r.common.BACKUPS.exists())
                    self.r.common.verify_tree(self.r.common.PWA, self.m["baseline_pwa_sha256"])
        finally:
            self.receipt.write_bytes(original)

    def test_extra_management_asset_is_compared_against_complete_prior_inventory(self):
        extra = self.r.common.BASE / "web/assets/retained.js"
        extra.parent.mkdir()
        extra.write_text("unexpected management asset")
        try:
            with self.assertRaisesRegex(ValueError, "Management inventory"):
                self.run_install()
            self.assertFalse(self.r.common.BACKUPS.exists())
        finally:
            extra.unlink()
            extra.parent.rmdir()

    def test_changed_protected_state_stops_resume_and_preserves_backup(self):
        self.failure = "backup"
        with self.assertRaises(RuntimeError):
            self.run_install()
        path = self.r.common.DEPLOY / ".env"
        before = path.read_bytes()
        path.write_text("operator edited environment")
        try:
            self.failure = None
            with self.assertRaisesRegex(ValueError, "Protected configuration"):
                self.run_install()
            self.r.common.verify_tree(self.r.common.PWA, self.m["baseline_pwa_sha256"])
            self.assertEqual(path.read_text(), "operator edited environment")
            self.assertTrue(self.installer.backup.is_dir())
        finally:
            path.write_bytes(before)
        self.run_install()

    def test_runtime_schema_and_source_mismatch_stop_before_backup(self):
        for invalid in (b"OLD", b"0044_assistant_preferences"):
            with self.subTest(invalid=invalid):
                installer = self.Double(self.bundle)
                installer.verify_runtime = lambda: self.r.Installer.verify_runtime(installer)
                installer.compose = lambda *_, **__: invalid
                with contextlib.redirect_stdout(io.StringIO()), self.assertRaises(ValueError):
                    installer.apply()
                self.assertFalse(self.r.common.BACKUPS.exists())

    def test_retained_stage_is_kept_and_restaged_from_exact_files(self):
        installer = self.Double(self.bundle)
        installer.preflight()
        stage = installer.paths("pwa")[1]
        stage.mkdir()
        (stage / "partial").write_text("interrupted copy")
        self.run_install()
        retained = list(stage.parent.glob(stage.name + ".retained-*"))
        self.assertEqual(len(retained), 1)
        self.assertEqual((retained[0] / "partial").read_text(), "interrupted copy")
        self.r.common.verify_tree(self.r.common.PWA, self.m["pwa_sha256"])

    def test_unknown_journal_owner_and_backup_paths_are_rejected(self):
        self.run_install()
        path = self.r.common.STATE / "journal.json"
        original = path.read_bytes()
        for change in ({"manifest_sha256": "other package"}, {"backup": str(self.root / "unknown")}):
            path.write_text(json.dumps(json.loads(original) | change))
            with self.assertRaises(ValueError):
                self.run_install()
        path.write_bytes(original)

    def test_interrupted_private_backup_is_retained_and_rebuilt_before_activation(self):
        installer = self.Double(self.bundle)
        installer.preflight()
        archive_path = installer.backup / "management-state-before.tgz"
        archive_path.write_bytes(b"interrupted tar write")
        config_path = installer.backup / "environment-before"
        config_path.write_bytes(b"interrupted config copy")
        self.run_install()
        with tarfile.open(archive_path, "r:gz") as archive:
            self.assertEqual(archive.extractfile("management-state/identity").read(), b"fictional identity")
        self.assertEqual(config_path.read_bytes(), (self.r.common.DEPLOY / ".env").read_bytes())
        retained = list(installer.backup.glob("management-state-before.tgz.retained-*"))
        self.assertEqual(len(retained), 1)
        self.assertEqual(retained[0].read_bytes(), b"interrupted tar write")

    def test_pinned_bootstrap_rejects_traversal_and_preserves_changed_retained_files(self):
        pack = load("sms_recovery_package_tests", "scripts/package-sms-recovery.py")
        script = pack.bootstrap("a" * 64).decode()
        self.assertIn("/sms-installer-v0.28.0-r1/sms-recovery-0.28.0-r1.tgz", script)
        self.assertIn('"$release/resume-sms-0.28.0-r1.py"', script)
        self.assertIn("a" * 64, script)
        code = script.split("<<'EXTRACT'\n", 1)[1].split("\nEXTRACT\n", 1)[0]
        target = self.root / "extracted"
        code = code.replace("target=pathlib.Path('/opt/khaneyar-management/releases/sms-recovery-0.28.0-r1')",
                            "target=pathlib.Path(" + repr(str(target)) + ")")
        archive_path = self.root / "test.tgz"

        def extract(name):
            with tarfile.open(archive_path, "w:gz") as archive:
                item = tarfile.TarInfo(name)
                item.size = 4
                archive.addfile(item, io.BytesIO(b"safe"))
            with patch.object(sys, "argv", ["extract", str(archive_path)]):
                exec(compile(code, "extractor", "exec"), {})

        with self.assertRaises(SystemExit):
            extract("../escape")
        extract("index.html")
        (target / "index.html").write_text("retain")
        with self.assertRaises(SystemExit):
            extract("index.html")

    def test_recovery_bundle_hashes_original_archive_and_every_wrapper_file(self):
        bundle = self.root / "recovery-bundle"
        (bundle / "pinned").mkdir(parents=True)
        original_archive = bundle / "pinned" / self.recovery.ARCHIVE
        original_archive.write_bytes(b"synthetic pinned official archive")
        (bundle / "resume-sms-0.28.0-r1.py").write_bytes(b"synthetic recovery")
        pins = {self.recovery.ARCHIVE: hashlib.sha256(original_archive.read_bytes()).hexdigest()}
        manifest = {"tag": self.recovery.REVISION, "software_version": "0.28.0", "management_version": "0.4.4",
                    "official_archive_sha256": pins, "files_sha256": self.r.common.tree(bundle)}
        (bundle / "validation.json").write_text(json.dumps(manifest))
        with patch.object(self.recovery, "PINS", pins):
            self.recovery.verify_recovery_bundle(bundle)
            original_archive.write_bytes(b"changed")
            with self.assertRaises(ValueError):
                self.recovery.verify_recovery_bundle(bundle)

    @unittest.skipUnless(os.name == "posix", "Linux Bash syntax")
    def test_generated_bootstrap_is_valid_bash(self):
        pack = load("sms_recovery_bash_tests", "scripts/package-sms-recovery.py")
        subprocess.run(["bash", "-n"], input=pack.bootstrap("a" * 64), check=True, capture_output=True)

    @unittest.skipUnless(os.name == "posix", "Linux symlinks and canonical lock semantics")
    def test_linked_prior_receipt_is_rejected_without_read_or_write(self):
        original = self.receipt.read_bytes()
        destination = self.receipt.with_name("retained.json")
        self.receipt.rename(destination)
        self.receipt.symlink_to(destination)
        try:
            with self.assertRaisesRegex(ValueError, "linked"):
                self.run_install()
            self.assertFalse(self.r.common.BACKUPS.exists())
            self.assertEqual(destination.read_bytes(), original)
        finally:
            self.receipt.unlink()
            destination.rename(self.receipt)


if __name__ == "__main__":
    unittest.main()
