"""Real PWA files/journals; explicit Docker/systemd/HTTPS/identity doubles."""
import contextlib
import importlib.util
import io
import json
import os
from pathlib import Path
import tempfile
import tarfile
import sys
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]


def load(name, filename):
    spec = importlib.util.spec_from_file_location(name, ROOT / filename)
    value = importlib.util.module_from_spec(spec); spec.loader.exec_module(value)
    return value


class SmsReleaseTests(unittest.TestCase):
    def lifecycle(self):
        return load("sms_test_lifecycle", "backend/deploy/upgrade-sms-auto.py")

    def setUp(self):
        self.r = r = self.lifecycle()
        temporary = tempfile.TemporaryDirectory(prefix="ky037-sms-installer-", dir=os.environ.get("TEMP"))
        self.addCleanup(temporary.cleanup); self.root = Path(temporary.name)
        self.stack = self.enterContext(contextlib.ExitStack()); c = r.common
        self.stack.enter_context(patch.multiple(c, BASE=self.root / "management", DEPLOY=self.root / "deploy",
            CONFIG=self.root / "config.json", PWA=self.root / "pwa", STATE=self.root / "state", BACKUPS=self.root / "backups"))
        self.stack.enter_context(patch.object(r.compact, "PREVIOUS_STATE", self.root / "previous"))
        runtime = getattr(r, 'web', r)
        self.stack.enter_context(patch.object(runtime, "NGINX", self.root / "nginx"))
        self.stack.enter_context(patch.object(runtime, "GATEWAY_ENV", self.root / "gateway"))
        self.bundle = self.root / "bundle"; self.identity = self.root / "identity"
        for path in (c.BASE / "source", c.BASE / "web", c.DEPLOY / "uploads", c.DEPLOY / "management", c.PWA,
                     self.bundle / "pwa", r.compact.PREVIOUS_STATE, self.identity):
            path.mkdir(parents=True, exist_ok=True)
        (c.BASE / "source/main.py").write_text("same management")
        (c.BASE / "web/version.json").write_text('{"version":"0.4.4"}')
        (c.PWA / "version.json").write_text(json.dumps({"version":r.compact.BASELINE_VERSION}, separators=(',',':')))
        (self.bundle / "pwa/version.json").write_text(json.dumps({"version":r.VERSION}, separators=(',',':')))
        for name in (".env", "docker-compose.release.json", "management/runtime.json", "uploads/sample"):
            (c.DEPLOY / name).write_text("synthetic unchanged settings")
        (self.identity / "identity").write_text("fictional identity")
        runtime.NGINX.write_text("same nginx"); runtime.GATEWAY_ENV.write_text("same gateway")
        c.CONFIG.write_text(json.dumps({"mode": "production", "origin": "https://supp.khaanehyar.ir",
            "web_root": str(c.BASE / "web"), "state_dir": "/var/lib/khaneyar-management"}))
        for name in ("notification-container.py", "savings-release-container.py"):
            (self.bundle / name).write_bytes((ROOT / "backend/deploy" / name).read_bytes())
        self.m = {"tag": "v" + r.VERSION, "software_version": r.VERSION, "management_version": "0.4.4",
            "api_source_contract": "0.18.0", "baseline_tag": "v" + r.compact.BASELINE_VERSION, "baseline_commit": r.compact.BASELINE_COMMIT,
            "baseline_manifest_sha256": runtime.BASELINE_MANIFEST, "database_revision": "0045_family_savings",
            "database_migration_required": False, "deployment_scope": "pwa-only", "container": {},
            "pwa_sha256": c.tree(self.bundle / "pwa"), "baseline_pwa_sha256": c.tree(c.PWA),
            "baseline_web_sha256": c.tree(c.BASE / "web"), "management_source_sha256": c.tree(c.BASE / "source")}
        self.receipt = r.compact.PREVIOUS_STATE / "journal.json"
        self.make_receipt(runtime)
        self.write_manifest(); self.calls = []; self.failure = None; outer = self

        class Double(r.Installer):
            def snapshot_identity(self, *_): return "synthetic identity hash"
            def system(self, *args, **_): outer.calls.append(("system", *args))
            def verify_runtime(self): outer.calls.append(("read-only-runtime",))
            def compose(self, *args, **kwargs):
                outer.calls.append(args)
                if outer.failure == "backup": raise RuntimeError("synthetic backup failure")
                if kwargs.get("output") and args[-1] != "--list": kwargs["output"].write(b"synthetic protected dump" * 20)
                return b""
            def stage(self):
                self.state_dir = outer.identity
                super().stage()
            def probe(self):
                c.verify_tree(c.PWA, self.manifest["pwa_sha256"])
                if outer.failure == "public": raise RuntimeError("synthetic HTTPS failure")
                if self.protected() != self.journal["protected"]: raise ValueError("Protected state changed")

        self.Double = Double
        self.before = c.tree(c.DEPLOY), c.tree(c.BASE), self.receipt.read_bytes(), runtime.NGINX.read_bytes(), runtime.GATEWAY_ENV.read_bytes()

    def make_receipt(self, runtime):
        self.receipt.write_text(json.dumps({"phase": "completed", "manifest_sha256": runtime.BASELINE_MANIFEST,
            "pwa_sha256": self.m['baseline_pwa_sha256'], "management_web_sha256": self.m['baseline_web_sha256']}))

    def write_manifest(self):
        c = self.r.common
        self.m["files_sha256"] = {k: v for k, v in c.tree(self.bundle).items() if k != "validation.json"}
        (self.bundle / "validation.json").write_text(json.dumps(self.m))

    def run_install(self):
        self.installer = self.Double(self.bundle)
        with contextlib.redirect_stdout(io.StringIO()): self.installer.apply()

    def tearDown(self):
        c, r = self.r.common, getattr(self.r, 'web', self.r)
        self.assertEqual(self.before, (c.tree(c.DEPLOY), c.tree(c.BASE), self.receipt.read_bytes(), r.NGINX.read_bytes(), r.GATEWAY_ENV.read_bytes()))
        self.assertTrue(all(call == ("system", "is-active") for call in self.calls if call[0] == "system"))

    def test_complete_repeat_and_private_backup_without_restarts_or_migrations(self):
        self.run_install(); self.run_install()
        self.assertEqual(self.installer.journal["phase"], "completed")
        self.assertFalse(self.installer.journal["database_migration_executed"])
        for name in ("pwa/version.json", "database-before.dump", "uploads-before.tgz", "management-state-before.tgz", "environment-before"):
            self.assertTrue((self.installer.backup / name).is_file())
        self.assertEqual(sum(call[-1:] == ('exec pg_dump -Fc -U "$POSTGRES_USER" -d "$POSTGRES_DB"',) for call in self.calls), 1)
        self.assertFalse(any("migrate" in str(call) or "downgrade" in str(call) or "stop" in call for call in self.calls))

    def test_backup_failure_keeps_live_pwa_and_resumes(self):
        self.failure = "backup"
        with self.assertRaises(RuntimeError): self.run_install()
        self.r.common.verify_tree(self.r.common.PWA, self.m["baseline_pwa_sha256"])
        self.failure = None; self.run_install()

    def test_activation_gap_and_public_failure_resume_same_bundle(self):
        i = self.Double(self.bundle); i.preflight(); i.stage(); i.save(phase="activating")
        self.r.common.PWA.rename(i.paths("pwa")[2])
        self.failure = "public"
        with self.assertRaises(RuntimeError): self.run_install()
        self.failure = None; self.run_install()
        self.assertEqual(self.installer.journal["phase"], "completed")

    def test_modified_live_or_incoming_file_stops(self):
        for path in (self.r.common.PWA / "version.json", self.bundle / "pwa/version.json"):
            before = path.read_bytes(); path.write_bytes(b"operator data")
            with self.assertRaises(ValueError): self.run_install()
            self.assertEqual(path.read_bytes(), b"operator data"); path.write_bytes(before)
        self.assertFalse(self.r.common.BACKUPS.exists())

    def test_wrong_schema_manifest_or_source_baseline_stops(self):
        for key, wrong in (("database_revision", "unknown"), ("database_migration_required", True),
                           ("baseline_manifest_sha256", "unknown"), ("baseline_commit", "unknown"), ("api_source_contract", "unknown")):
            old = self.m[key]; self.m[key] = wrong; self.write_manifest()
            with self.assertRaises(ValueError): self.run_install()
            self.m[key] = old
        self.assertFalse(self.r.common.BACKUPS.exists())

    def test_incomplete_receipt_stops_before_backup(self):
        before = self.receipt.read_bytes(); value = json.loads(before); value["phase"] = "activated"
        self.receipt.write_text(json.dumps(value))
        with self.assertRaises(ValueError): self.run_install()
        self.assertFalse(self.r.common.BACKUPS.exists()); self.receipt.write_bytes(before)

    def test_unknown_retained_journal_is_preserved(self):
        self.run_install(); path = self.r.common.STATE / "journal.json"; value = json.loads(path.read_bytes())
        value["phase"] = "review"; path.write_text(json.dumps(value))
        with self.assertRaises(ValueError): self.run_install()

    def test_actual_runtime_program_only_reads_exact_source_and_schema(self):
        i = self.Double(self.bundle); calls = []
        def compose(*args, **kwargs):
            self.assertEqual(args, ("exec", "-T", "api", "python", "-"))
            code = kwargs["data"].decode(); compile(code, "probe", "exec"); calls.append(code)
            return b"NEW" if "main('source'," in code else b"0045_family_savings"
        i.compose = compose; self.r.Installer.verify_runtime(i); self.assertEqual(len(calls), 2)
        i.compose = lambda *_, **__: b"unexpected"
        with self.assertRaises(ValueError): self.r.Installer.verify_runtime(i)

    def test_pinned_bootstrap_rejects_traversal_and_preserves_changed_retained_files(self):
        pack = load("sms_auto_package_test", "scripts/package-sms-auto-release.py")
        script = pack.bootstrap("a" * 64).decode()
        self.assertIn("/v0.28.0/sms-0.28.0.tgz", script)
        self.assertIn('"$release/upgrade-sms-auto.py"', script)
        self.assertIn("a" * 64, script)
        code = script.split("<<'EXTRACT'\n", 1)[1].split("\nEXTRACT\n", 1)[0]
        target = self.root / "extracted"
        code = code.replace("target=pathlib.Path('/opt/khaneyar-management/releases/sms-0.28.0')", "target=pathlib.Path(" + repr(str(target)) + ")")
        archive_path = self.root / "test.tgz"
        def extract(name):
            with tarfile.open(archive_path, "w:gz") as archive:
                item = tarfile.TarInfo(name); item.size = 4; archive.addfile(item, io.BytesIO(b"safe"))
            with patch.object(sys, "argv", ["extract", str(archive_path)]): exec(compile(code, "extractor", "exec"), {})
        with self.assertRaises(SystemExit): extract("../escape")
        extract("index.html"); (target / "index.html").write_text("retain")
        with self.assertRaises(SystemExit): extract("index.html")

    @unittest.skipUnless(os.name == "posix", "Linux canonical lock semantics")
    def test_same_canonical_exclusive_lock(self):
        root = self.root / "linux"
        for name in ("var", "run/lock", "opt/khaneyar-management", "var/backups/khaneyar/management"):
            (root / name).mkdir(parents=True, exist_ok=True)
        (root / "var/lock").symlink_to(root / "run/lock")
        with self.r.locks.acquire_locks(root):
            with self.assertRaises(BlockingIOError):
                with self.r.locks.acquire_locks(root): pass


if __name__ == "__main__": unittest.main()
