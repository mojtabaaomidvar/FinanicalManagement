"""Linux locks are real; orchestration uses explicit installer doubles and no production services."""
from __future__ import annotations

import contextlib
import hashlib
import importlib.util
import io
import json
import os
import subprocess
import sys
import tarfile
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("repair_under_test", ROOT / "backend/deploy/resume-design-0.21.0-r1.py")
repair = importlib.util.module_from_spec(spec)
spec.loader.exec_module(repair)


@unittest.skipUnless(sys.platform == "linux" and os.geteuid() == 0, "Real root-owned Linux locks required")
class LinuxLocks(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix="design-lock-test-")
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.root.chmod(0o700)
        for name in ("var", "run/lock", "opt/khaneyar-management", "var/backups/khaneyar/management"):
            (self.root / name).mkdir(parents=True, exist_ok=True, mode=0o755)
        (self.root / "run/lock").chmod(0o1777)
        (self.root / "var/lock").symlink_to(self.root / "run/lock", target_is_directory=True)

    def test_standard_alias_and_canonical_path_refer_to_same_inode_and_exclude_old_process(self):
        import fcntl
        canonical = repair.release_lock_path(self.root)
        self.assertEqual(canonical, self.root / "run/lock/khaneyar-release.lock")
        with repair.acquire_locks(self.root):
            alias = self.root / "var/lock/khaneyar-release.lock"
            self.assertEqual(alias.stat().st_ino, canonical.stat().st_ino)
            code = "import fcntl,sys;f=open(sys.argv[1],'a');fcntl.flock(f,fcntl.LOCK_EX|fcntl.LOCK_NB)"
            result = subprocess.run([sys.executable, "-c", code, str(alias)], capture_output=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn(b"BlockingIOError", result.stderr)
        with canonical.open("r+b") as stream:
            fcntl.flock(stream.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)

    def test_all_three_locks_are_held_until_context_exit(self):
        import fcntl
        paths = (self.root / "run/lock/khaneyar-release.lock", self.root / "opt/khaneyar-management/.web-upgrade.lock",
                 self.root / "var/backups/khaneyar/management/.operation.lock")
        with repair.acquire_locks(self.root):
            for path in paths:
                with path.open("r+b") as stream, self.assertRaises(BlockingIOError):
                    fcntl.flock(stream.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        for path in paths:
            with path.open("r+b") as stream:
                fcntl.flock(stream.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)

    def test_real_var_lock_directory_also_works(self):
        (self.root / "var/lock").unlink()
        (self.root / "var/lock").mkdir(mode=0o755)
        self.assertEqual(repair.release_lock_path(self.root), self.root / "var/lock/khaneyar-release.lock")
        with repair.acquire_locks(self.root):
            self.assertTrue((self.root / "var/lock/khaneyar-release.lock").is_file())

    def test_unexpected_alias_is_rejected_without_touching_target(self):
        (self.root / "var/lock").unlink()
        other = self.root / "other"
        other.mkdir()
        (self.root / "var/lock").symlink_to(other, target_is_directory=True)
        with self.assertRaisesRegex(ValueError, "exact standard"):
            with repair.acquire_locks(self.root):
                self.fail("Unexpected alias accepted")
        self.assertEqual(list(other.iterdir()), [])

    def test_symlinked_canonical_directory_is_rejected(self):
        (self.root / "run/lock").rmdir()
        other = self.root / "other"
        other.mkdir()
        (self.root / "run/lock").symlink_to(other, target_is_directory=True)
        with self.assertRaisesRegex(ValueError, "linked"):
            with repair.acquire_locks(self.root):
                self.fail("Linked canonical directory accepted")

    def test_final_lock_symlink_is_not_followed(self):
        target = self.root / "private"
        target.write_text("preserve")
        (self.root / "run/lock/khaneyar-release.lock").symlink_to(target)
        with self.assertRaisesRegex(ValueError, "linked"):
            with repair.acquire_locks(self.root):
                self.fail("Linked lock accepted")
        self.assertEqual(target.read_text(), "preserve")

    def test_hardlinked_lock_is_rejected(self):
        target = self.root / "private"
        target.write_text("preserve")
        os.link(target, self.root / "run/lock/khaneyar-release.lock")
        with self.assertRaisesRegex(ValueError, "hard link"):
            with repair.acquire_locks(self.root):
                self.fail("Hardlinked lock accepted")
        self.assertEqual(target.read_text(), "preserve")

    def test_non_root_owned_lock_is_rejected(self):
        path = self.root / "run/lock/khaneyar-release.lock"
        path.write_text("preserve")
        os.chown(path, 10001, 10001)
        # With capabilities dropped, Linux may reject the open before the
        # launcher's subsequent ownership check. Both are safe refusal paths.
        with self.assertRaises((ValueError, PermissionError)):
            with repair.acquire_locks(self.root):
                self.fail("Untrusted owner accepted")
        self.assertEqual(path.stat().st_uid, 10001)

    def test_nonsticky_writable_parent_is_rejected(self):
        (self.root / "run/lock").chmod(0o777)
        with self.assertRaisesRegex(ValueError, "sticky"):
            with repair.acquire_locks(self.root):
                self.fail("Unprotected writable directory accepted")

    def test_failure_acquiring_third_lock_releases_first_two(self):
        import fcntl
        final = self.root / "var/backups/khaneyar/management/.operation.lock"
        with final.open("a+b") as blocker:
            fcntl.flock(blocker.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
            with self.assertRaises(BlockingIOError):
                with repair.acquire_locks(self.root):
                    self.fail("Concurrent management lock accepted")
            with (self.root / "run/lock/khaneyar-release.lock").open("r+b") as first:
                fcntl.flock(first.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)


class RepairFlow(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix="design-flow-test-")
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.pwa, self.previous, self.state, self.bundle = (self.root / name for name in ("pwa", "previous", "state", "bundle"))
        for path in (self.pwa, self.previous, self.state, self.bundle):
            path.mkdir()
        (self.bundle / "validation.json").write_text("exact visual manifest")
        self.visual = SimpleNamespace(common=SimpleNamespace(PWA=self.pwa, STATE=self.state), PREVIOUS_STATE=self.previous,
                                      Installer=Mock(return_value=SimpleNamespace(apply=Mock())))
        self.notification = SimpleNamespace(Installer=Mock(return_value=SimpleNamespace(apply=Mock())))

    def version(self, value):
        (self.pwa / "version.json").write_text(json.dumps({"version": value}))

    def test_019_executes_original_prerequisite_then_original_visual(self):
        self.version("0.19.0")
        calls = []
        self.notification.Installer.return_value.apply.side_effect = lambda: calls.append("notification")
        self.visual.Installer.return_value.apply.side_effect = lambda: calls.append("visual")
        repair.install_official(self.notification, self.visual, self.root / "notification", self.bundle)
        self.assertEqual(calls, ["notification", "visual"])

    def test_failure_in_original_prerequisite_never_runs_visual(self):
        self.version("0.19.0")
        self.notification.Installer.return_value.apply.side_effect = ValueError("unchanged preflight stopped")
        with self.assertRaises(ValueError):
            repair.install_official(self.notification, self.visual, self.root / "notification", self.bundle)
        self.visual.Installer.assert_not_called()

    def test_completed_020_and_021_do_not_repeat_prerequisite(self):
        for version in ("0.20.0", "0.21.0"):
            self.version(version)
            (self.previous / "journal.json").write_text('{"phase":"completed"}')
            self.assertFalse(repair.needs_notification(self.visual, self.bundle))

    def test_incomplete_020_reenters_original_resume_checks(self):
        self.version("0.20.0")
        (self.previous / "journal.json").write_text('{"phase":"activated"}')
        self.assertTrue(repair.needs_notification(self.visual, self.bundle))

    def test_unknown_version_is_not_downgraded(self):
        self.version("9.0.0")
        with self.assertRaisesRegex(ValueError, "no downgrade"):
            repair.install_official(self.notification, self.visual, self.root / "notification", self.bundle)
        self.notification.Installer.assert_not_called()
        self.visual.Installer.assert_not_called()

    def test_interrupted_visual_rename_can_resume_only_with_exact_manifest_journal(self):
        (self.state / "journal.json").write_text(json.dumps({"phase": "activating", "manifest_sha256": repair.digest(self.bundle / "validation.json")}))
        self.assertFalse(repair.needs_notification(self.visual, self.bundle))
        (self.state / "journal.json").write_text('{"phase":"activating","manifest_sha256":"wrong"}')
        with self.assertRaises(FileNotFoundError):
            repair.needs_notification(self.visual, self.bundle)

    def test_archive_traversal_links_and_duplicates_are_rejected(self):
        for names, link in ((["../escape"], False), (["index.html"], True), (["same", "same"], False)):
            data = io.BytesIO()
            with tarfile.open(fileobj=data, mode="w") as archive:
                for name in names:
                    item = tarfile.TarInfo(name)
                    if link:
                        item.type, item.linkname = tarfile.SYMTYPE, "/private"
                    archive.addfile(item)
            data.seek(0)
            with tarfile.open(fileobj=data, mode="r") as archive, self.assertRaises(ValueError):
                repair.archive_members(archive)

    def test_original_archives_are_verified_and_retained_extraction_is_never_overwritten(self):
        output = ROOT / ".local-test/design-installer-r1"
        for name in repair.PINS:
            archive = output / "pinned" / name
            self.assertTrue(archive.is_file(), "Stage the exact public archives before testing")
            self.assertEqual(repair.digest(archive), repair.PINS[name])
            target = self.root / name.removesuffix(".tgz")
            repair.materialize(archive, target)
            self.assertEqual(repair.digest(target / "validation.json"), repair.MANIFESTS[name])
            self.assertEqual(repair.materialize(archive, target), target)
            changed = target / "operator-marker"
            changed.write_text("preserve operator bytes")
            with self.assertRaisesRegex(ValueError, "preserved"):
                repair.materialize(archive, target)
            self.assertEqual(changed.read_text(), "preserve operator bytes")


if __name__ == "__main__":
    unittest.main(verbosity=2)
