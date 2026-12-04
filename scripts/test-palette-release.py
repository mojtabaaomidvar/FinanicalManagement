"""Real temporary PWA lifecycle; Docker, systemd, identity and HTTPS are doubles."""
import importlib.util
import io
import json
import os
import sys
import tarfile
import tempfile
import unittest
from contextlib import ExitStack
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, ROOT / path)
    value = importlib.util.module_from_spec(spec); spec.loader.exec_module(value)
    return value


class PaletteTests(unittest.TestCase):
    def setUp(self):
        self.release = r = load("palette_fixture", "backend/deploy/upgrade-palette.py")
        scratch = Path(os.environ.get("LOCALAPPDATA", tempfile.gettempdir())) / "Temp/opencode"
        scratch.mkdir(parents=True, exist_ok=True)
        temporary = tempfile.TemporaryDirectory(prefix="palette-tests-", dir=scratch)
        self.addCleanup(temporary.cleanup); self.root = Path(temporary.name)
        self.bundle = self.root / "bundle"
        self.stack = self.enterContext(ExitStack())
        c = r.common
        self.stack.enter_context(patch.multiple(c, BASE=self.root / "management", DEPLOY=self.root / "deploy",
            CONFIG=self.root / "config.json", PWA=self.root / "pwa", STATE=self.root / "state", BACKUPS=self.root / "backups"))
        self.stack.enter_context(patch.object(r.compact, "PREVIOUS_STATE", self.root / "previous"))
        for folder in (c.BASE / "source", c.BASE / "web", c.DEPLOY / "management", c.PWA, self.bundle / "pwa", r.compact.PREVIOUS_STATE):
            folder.mkdir(parents=True, exist_ok=True)
        (c.BASE / "source/main.py").write_text("unchanged management source")
        (c.BASE / "web/version.json").write_text('{"version":"0.4.4"}')
        (c.PWA / "index.html").write_text("old pwa")
        (c.PWA / "version.json").write_text('{"version":"0.21.0"}')
        for name in (".env", "docker-compose.release.json", "management/runtime.json"):
            (c.DEPLOY / name).write_text("fictional protected settings")
        c.CONFIG.write_text(json.dumps({"mode": "production", "origin": "https://supp.khaanehyar.ir",
            "web_root": str(c.BASE / "web"), "state_dir": "/var/lib/khaneyar-management"}))
        (self.bundle / "pwa/index.html").write_text("palette pwa")
        (self.bundle / "pwa/version.json").write_text('{"version":"0.21.1"}')
        for name in ("notification-container.py", "design-schema-compatibility-r2.py"):
            (self.bundle / name).write_bytes((ROOT / "backend/deploy" / name).read_bytes())
        self.manifest = {"tag": "v0.21.1", "software_version": "0.21.1", "management_version": "0.4.4",
            "baseline_tag": "v0.21.0", "baseline_commit": r.compact.BASELINE_COMMIT, "baseline_manifest_sha256": r.BASELINE_MANIFEST,
            "database_revision": "0043_notification_openings", "database_migration_required": False, "deployment_scope": "pwa-only",
            "container": {}, "files_sha256": c.tree(self.bundle), "pwa_sha256": c.tree(self.bundle / "pwa"),
            "baseline_pwa_sha256": c.tree(c.PWA), "baseline_web_sha256": c.tree(c.BASE / "web"), "management_source_sha256": c.tree(c.BASE / "source")}
        (self.bundle / "validation.json").write_text(json.dumps(self.manifest))
        self.receipt = r.compact.PREVIOUS_STATE / "journal.json"
        self.receipt.write_text(json.dumps({"phase": "completed", "manifest_sha256": r.BASELINE_MANIFEST,
            "new_pwa": self.manifest["baseline_pwa_sha256"], "new_web": c.tree(c.BASE / "web")}))
        self.installer = r.Installer(self.bundle)
        self.stack.enter_context(patch.object(self.installer, "snapshot_identity", return_value="identity hash"))
        self.runtime = self.stack.enter_context(patch.object(self.installer, "verify_runtime"))
        self.system = self.stack.enter_context(patch.object(self.installer, "system"))
        self.compose = self.stack.enter_context(patch.object(self.installer, "compose", side_effect=AssertionError("Unexpected Docker command")))
        self.probe = self.stack.enter_context(patch.object(self.installer, "probe"))
        self.protected = c.tree(c.DEPLOY), c.tree(c.BASE / "web"), self.receipt.read_bytes()

    def tearDown(self):
        c = self.release.common
        self.assertEqual((c.tree(c.DEPLOY), c.tree(c.BASE / "web"), self.receipt.read_bytes()), self.protected)
        self.assertTrue(all(call.args == ("is-active",) for call in self.system.call_args_list))

    def completed(self):
        self.assertEqual(self.installer.journal["phase"], "completed")
        self.assertEqual((self.release.common.PWA / "index.html").read_text(), "palette pwa")
        self.assertEqual((self.installer.backup / "pwa/index.html").read_text(), "old pwa")

    def test_complete_and_repeat(self):
        self.installer.apply(); self.installer.apply(); self.completed()

    def test_gap_between_atomic_renames_resumes(self):
        self.installer.preflight(); self.installer.stage(); self.installer.save(phase="activating")
        self.release.common.PWA.rename(self.installer.paths("pwa")[2])
        self.installer.apply(); self.completed()

    def test_public_probe_failure_retains_resume(self):
        self.probe.side_effect = OSError("offline")
        with self.assertRaises(OSError): self.installer.apply()
        self.assertEqual(self.installer.journal["phase"], "activating")
        self.probe.side_effect = None; self.installer.apply(); self.completed()

    def test_modified_incoming_and_live_bytes_stop(self):
        for path in (self.bundle / "pwa/index.html", self.release.common.PWA / "index.html"):
            before = path.read_bytes(); path.write_bytes(b"operator change")
            with self.assertRaises(ValueError): self.installer.apply()
            self.assertEqual(path.read_bytes(), b"operator change"); path.write_bytes(before)
        self.assertFalse(self.release.common.BACKUPS.exists())

    def test_wrong_baseline_or_schema_stop_before_backup(self):
        for key in ("baseline_manifest_sha256", "baseline_tag", "database_revision"):
            before = self.installer.manifest[key]; self.installer.manifest[key] = "wrong"
            with self.assertRaises(ValueError): self.installer.apply()
            self.installer.manifest[key] = before
        self.assertFalse(self.release.common.BACKUPS.exists())

    def test_unknown_retained_phase_blocks_resume(self):
        self.installer.apply()
        path = self.release.common.STATE / "journal.json"
        row = json.loads(path.read_bytes()); row["phase"] = "operator-review"; path.write_text(json.dumps(row))
        with self.assertRaises(ValueError): self.installer.apply()

    def test_partial_stage_is_preserved(self):
        self.installer.preflight(); stage = self.installer.paths("pwa")[1]; stage.mkdir(); (stage / "operator").write_text("retain")
        self.installer.apply(); self.completed()
        self.assertEqual((next(stage.parent.glob(stage.name + ".retained-*")) / "operator").read_text(), "retain")

    def test_runtime_program_uses_only_read_modes_and_exact_schema_adapter(self):
        def run(*args, **kwargs):
            self.assertEqual(args, ("exec", "-T", "api", "python", "-"))
            program = kwargs["data"].decode(); compile(program, "runtime-program", "exec")
            self.assertIn("install_schema_guard(globals(),contract)", program)
            return b"NEW" if " main('source',contract,None)" in program else b"0043_notification_openings"
        self.compose.side_effect = run
        self.release.Installer.verify_runtime(self.installer)
        self.assertEqual(self.compose.call_count, 2)
        self.compose.side_effect = None; self.compose.return_value = b"unknown"
        with self.assertRaises(ValueError): self.release.Installer.verify_runtime(self.installer)

    def test_bootstrap_extraction_rejects_traversal_and_changed_retained_tree(self):
        pack = load("palette_pack_test", "scripts/package-palette-release.py")
        text = pack.bootstrap("a" * 64).decode()
        self.assertIn("/v0.21.1/palette-0.21.1.tgz", text)
        self.assertIn('"$release/upgrade-palette.py"', text)
        code = text.split("<<'EXTRACT'\n", 1)[1].split("\nEXTRACT\n", 1)[0]
        target = self.root / "extracted"
        code = code.replace("target=pathlib.Path('/opt/khaneyar-management/releases/palette-0.21.1')", "target=pathlib.Path(" + repr(str(target)) + ")")
        path = self.root / "test.tgz"
        def extract(name):
            with tarfile.open(path, "w:gz") as archive:
                info = tarfile.TarInfo(name); info.size = 4; archive.addfile(info, io.BytesIO(b"safe"))
            with patch.object(sys, "argv", ["extract", str(path)]): exec(compile(code, "extractor", "exec"), {})
        with self.assertRaises(SystemExit): extract("../escape")
        extract("index.html"); (target / "index.html").write_text("retain")
        with self.assertRaises(SystemExit): extract("index.html")

    @unittest.skipUnless(os.name == "posix", "Linux canonical lock semantics")
    def test_canonical_standard_alias_holds_same_exclusive_lock(self):
        root = self.root / "linux-root"
        for name in ("var", "run/lock", "opt/khaneyar-management", "var/backups/khaneyar/management"):
            (root / name).mkdir(parents=True, exist_ok=True)
        (root / "var/lock").symlink_to(root / "run/lock")
        self.assertEqual(self.release.locks.release_lock_path(root), root / "run/lock/khaneyar-release.lock")
        with self.release.locks.acquire_locks(root):
            with self.assertRaises(BlockingIOError):
                with self.release.locks.acquire_locks(root): pass

    @unittest.skipUnless(os.name == "posix", "Linux symlink protection")
    def test_unknown_lock_alias_is_rejected(self):
        root = self.root / "linux-root"
        (root / "var").mkdir(parents=True); (root / "untrusted").mkdir()
        (root / "var/lock").symlink_to(root / "untrusted")
        with self.assertRaises(ValueError): self.release.locks.release_lock_path(root)


if __name__ == "__main__": unittest.main()
