"""Exercise the PWA installer using an unmodified receipt from the 0.30.1 recovery."""
import contextlib
import importlib.util
import io
import json
from pathlib import Path
import subprocess
import sys
import tarfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('sms_suite', ROOT / 'scripts/test-sms-auto-release.py')
sms = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sms)


class CompanionReleaseTests(sms.SmsReleaseTests):
    def lifecycle(self):
        return sms.load('companion', 'backend/deploy/upgrade-companion.py')

    def make_receipt(self, runtime):
        # Produce the exact canonical shape by activating a disposable 0.30.1 PWA.
        producer = sms.SmsReleaseTests('test_complete_repeat_and_private_backup_without_restarts_or_migrations')
        prior_release = sms.load('prior_companion', 'backend/deploy/upgrade-companion.py')
        producer.lifecycle = lambda: prior_release
        prior_release.VERSION = prior_release.compact.VERSION = prior_release.compact.history.PWA_VERSION = '0.30.1'
        prior_release.compact.BASELINE_VERSION = '0.30.0'
        prior_release.compact.BASELINE_COMMIT = '76195a22994cfbb6cd90b0c6c3cc9a11a6b3db47'
        prior_release.web.BASELINE_MANIFEST = '9456b4142e6459f5b8a55bc0eddcd5e514beb0875151a1da59720835764aa050'
        producer.setUp()
        try:
            prior = json.loads(producer.receipt.read_bytes())
            producer.receipt.write_text(json.dumps({'phase': 'completed', 'manifest_sha256': prior['manifest_sha256'],
                'private_backup_verified': True, 'database_migration_executed': False, 'new_pwa': prior['pwa_sha256'], 'protected': {'management_web': prior['management_web_sha256']}}))
            producer.run_install()
            data = (producer.r.common.STATE / 'journal.json').read_bytes()
            manifest_sha = producer.r.common.digest(producer.bundle / 'validation.json')
            self.assertEqual(json.loads(data)['new_pwa'], self.m['baseline_pwa_sha256'])
            self.enterContext(patch.object(runtime, 'BASELINE_MANIFEST', manifest_sha))
            self.m['baseline_manifest_sha256'] = manifest_sha
            self.receipt.write_bytes(data)
        finally:
            producer.doCleanups()

    def test_receipt_rejects_wrong_inventory_and_unverified_backups(self):
        original = self.receipt.read_bytes()
        try:
            for bad in ({'protected': {}}, {'new_pwa': {}}, {'private_backup_verified': False},
                        {'database_migration_executed': True}, {'manifest_sha256': 'wrong'}):
                self.receipt.write_text(json.dumps(json.loads(original) | bad))
                with self.assertRaises(ValueError):
                    self.run_install()
                self.assertFalse(self.r.common.BACKUPS.exists())
        finally:
            self.receipt.write_bytes(original)

    def test_partial_backup_is_retained_before_rebuilding(self):
        installer = self.Double(self.bundle)
        installer.preflight()
        path = installer.backup / 'management-state-before.tgz'
        path.write_bytes(b'interrupted')
        self.run_install()
        with tarfile.open(path) as archive:
            self.assertEqual(archive.extractfile('management-state/identity').read(), b'fictional identity')
        self.assertEqual([p.read_bytes() for p in path.parent.glob(path.name+'.retained-*')], [b'interrupted'])

    def test_public_model_mismatch_prevents_completion(self):
        installer = self.Double(self.bundle)
        with patch.object(self.r.compact.Installer, 'probe'), patch.object(self.r, 'urlopen', return_value=io.BytesIO(b'wrong')):
            installer.journal = {'new_pwa': {'companion/v1.0-rc1/asset-inventory.json': 'expected'}}
            with self.assertRaisesRegex(ValueError, 'Public companion file differs'):
                self.r.Installer.probe(installer)

    def test_pinned_bootstrap_rejects_traversal_and_preserves_changed_retained_files(self):
        pack = sms.load('companion_package', 'scripts/package-companion-release.py')
        script = pack.bootstrap('a' * 64).decode()
        self.assertIn('/v0.31.0/kitchen-0.31.0.tgz', script)
        self.assertIn('"$release/upgrade-companion.py"', script)
        self.assertIn('a' * 64, script)
        subprocess.run(['bash', '-n'], input=script.encode(), check=True)
        extract = script.split("<<'EXTRACT'\n", 1)[1].split('\nEXTRACT\n', 1)[0]
        target = self.root / 'retained'
        self.assertIn('/opt/khaneyar-management/releases/kitchen-0.31.0', extract)
        extract = extract.replace('/opt/khaneyar-management/releases/kitchen-0.31.0', str(target))
        archive = self.root / 'check.tgz'
        def run(name):
            with tarfile.open(archive, 'w:gz') as tar:
                entry = tarfile.TarInfo(name)
                entry.size = 4
                tar.addfile(entry, io.BytesIO(b'test'))
            with patch.object(sys, 'argv', ['extract', str(archive)]):
                exec(compile(extract, 'extractor', 'exec'), {})
        with self.assertRaises(SystemExit):
            run('../escape')
        run('index.html')
        (target / 'index.html').write_text('retained')
        with self.assertRaises(SystemExit):
            run('index.html')


if __name__ == '__main__':
    unittest.main()
