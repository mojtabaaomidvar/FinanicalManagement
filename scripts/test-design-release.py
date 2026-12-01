"""Real web files, backups and journals; Docker, systemd and HTTPS are explicit doubles."""
from __future__ import annotations

import hashlib
from contextlib import closing
import importlib.util
import io
import json
import os
import shutil
import sqlite3
import tempfile
import tarfile
import sys
import unittest
import urllib.error
import urllib.request
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]


class DesignReleaseTests(unittest.TestCase):
    def setUp(self):
        spec = importlib.util.spec_from_file_location("design_installer_test", ROOT / "backend/deploy/upgrade-design.py")
        self.upgrade = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.upgrade)
        self.common = self.upgrade.common
        self.temporary = tempfile.TemporaryDirectory(prefix="design-installer-", dir=Path(os.environ["LOCALAPPDATA"]) / "Temp/opencode")
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        for key, name in (("BASE", "management"), ("DEPLOY", "deploy"), ("CONFIG", "config.json"),
                          ("STATE", "state"), ("BACKUPS", "backups"), ("PWA", "pwa")):
            setattr(self.common, key, self.root / name)
        self.upgrade.PREVIOUS_STATE = self.root / "previous"
        self.upgrade.IDENTITY_STATE = self.root / "identity"
        self.bundle = self.root / "bundle"
        for path in (self.common.BASE / "source", self.common.BASE / "web/assets", self.common.DEPLOY / "management",
                     self.common.PWA, self.upgrade.PREVIOUS_STATE, self.upgrade.IDENTITY_STATE,
                     self.bundle / "pwa", self.bundle / "web/assets", self.bundle / "management", self.bundle / "prerequisite"):
            path.mkdir(parents=True, exist_ok=True)
        (self.common.BASE / "source/main.py").write_text("preserved management runtime")
        (self.common.BASE / "web/management.html").write_text("old management")
        (self.common.BASE / "web/version.json").write_text('{"version":"0.4.3"}')
        (self.common.BASE / "web/assets/old.js").write_text("previous browser tab")
        (self.common.PWA / "index.html").write_text("old pwa")
        (self.common.PWA / "version.json").write_text('{"version":"0.20.0"}')
        (self.bundle / "pwa/index.html").write_text("new pwa")
        (self.bundle / "pwa/version.json").write_text('{"version":"0.21.0"}')
        (self.bundle / "web/management.html").write_text("new management")
        (self.bundle / "web/version.json").write_text('{"version":"0.4.4"}')
        (self.bundle / "web/assets/new.js").write_text("new management script")
        for name in (".env", "docker-compose.release.json", "management/runtime.json"):
            (self.common.DEPLOY / name).write_text("fictional preserved private settings")
        with closing(sqlite3.connect(self.upgrade.IDENTITY_STATE / "management.sqlite3")) as connection:
            connection.executescript("CREATE TABLE jobs(id integer,status text); CREATE TABLE accounts(id integer,value text);"
                                     "CREATE TABLE metadata(id integer,value text);"
                                     "INSERT INTO accounts VALUES(1,'fictional password hash');"
                                     "INSERT INTO metadata VALUES(1,'fictional TOTP');")
        self.common.CONFIG.write_text(json.dumps({"mode": "production", "origin": "https://supp.khaanehyar.ir",
            "web_root": str(self.common.BASE / "web"), "state_dir": str(self.upgrade.IDENTITY_STATE)}))
        for name in ("notification-container.py", "management/upgrade-management-web.py"):
            shutil.copyfile(ROOT / "backend/deploy" / name, self.bundle / name)
        self.prerequisite = b"fictional pinned prerequisite"
        (self.bundle / "prerequisite/install-notification.sh").write_bytes(self.prerequisite)
        self.upgrade.PREREQUISITE_SHA = hashlib.sha256(self.prerequisite).hexdigest()
        old_web = self.common.tree(self.common.BASE / "web")
        self.manifest = {"tag": "v0.21.0", "software_version": "0.21.0", "management_version": "0.4.4",
            "baseline_tag": "v0.20.0", "baseline_commit": self.upgrade.BASELINE_COMMIT,
            "baseline_manifest_sha256": self.upgrade.BASELINE_MANIFEST,
            "database_revision": self.upgrade.REVISION, "database_migration_required": False,
            "deployment_scope": "pwa-and-management-web-only", "container": {},
            "management_source_sha256": self.common.tree(self.common.BASE / "source"),
            "baseline_pwa_sha256": self.common.tree(self.common.PWA), "baseline_web_sha256": old_web,
            "pwa_sha256": self.common.tree(self.bundle / "pwa"), "web_sha256": self.common.tree(self.bundle / "web")}
        self.save_manifest()
        self.previous = {"phase": "completed", "manifest_sha256": self.upgrade.BASELINE_MANIFEST,
            "pwa_sha256": self.manifest["baseline_pwa_sha256"], "management_web_sha256": old_web}
        self.previous_path = self.upgrade.PREVIOUS_STATE / "journal.json"
        self.previous_path.write_text(json.dumps(self.previous))
        self.commands = []
        self.public_failed = False
        self.runtime_wrong = False
        outer = self

        class DoubledInstaller(self.upgrade.Installer):
            def compose(self, *args, **kwargs):
                outer.commands.append(("compose", *args))
                outer.assertEqual(args, ("exec", "-T", "api", "python", "-"))
                program = kwargs["data"]
                compile(program, "checked-runtime-probe", "exec")
                if outer.runtime_wrong:
                    return b"unexpected"
                return b"NEW" if b"main('source'" in program else outer.upgrade.REVISION.encode()

            def system(self, operation, *args, **kwargs):
                outer.commands.append(("system", operation))
                outer.assertEqual(operation, "is-active", "design must not stop or restart services")

        self.installer_class = DoubledInstaller
        self.http_patch = patch.object(urllib.request, "urlopen", side_effect=self.urlopen)
        self.http_patch.start()
        self.addCleanup(self.http_patch.stop)
        self.history_http_patch = patch.object(self.upgrade.history, "urlopen", side_effect=self.urlopen)
        self.history_http_patch.start()
        self.addCleanup(self.history_http_patch.stop)

    def save_manifest(self):
        self.manifest["files_sha256"] = {name: digest for name, digest in self.common.tree(self.bundle).items() if name != "validation.json"}
        (self.bundle / "validation.json").write_text(json.dumps(self.manifest))

    def urlopen(self, request, **kwargs):
        url = request if isinstance(request, str) else request.full_url
        self.commands.append(("http", url))
        if self.public_failed:
            raise OSError("fictional public probe failure")
        if "api/state/analytics" in url:
            error = urllib.error.HTTPError(url, 401, "Unauthorized", {}, io.BytesIO())
            self.addCleanup(error.close)
            raise error
        if "api/session" in url:
            return io.BytesIO(b'{"mode":"production","authenticated":false}')
        if "pwa.khaanehyar.ir" in url:
            path = self.common.PWA / url.split("pwa.khaanehyar.ir/", 1)[1]
        else:
            name = url.split("/management/", 1)[1]
            path = self.common.BASE / "web" / (name or "management.html")
        return io.BytesIO(path.read_bytes())

    def apply(self):
        self.installer_class(self.bundle).apply()

    def assert_completed(self):
        journal = json.loads((self.common.STATE / "journal.json").read_text())
        self.assertEqual(journal["phase"], "completed")
        self.assertEqual((self.common.PWA / "index.html").read_text(), "new pwa")
        self.assertEqual((self.common.BASE / "web/management.html").read_text(), "new management")
        self.assertEqual((self.common.BASE / "web/assets/old.js").read_text(), "previous browser tab")
        self.assertEqual((Path(journal["backup"]) / "pwa/index.html").read_text(), "old pwa")
        self.assertEqual(json.loads(self.previous_path.read_text()), self.previous)

    def test_complete_and_repeat_preserve_private_files_and_both_web_backups(self):
        protected = self.common.tree(self.common.DEPLOY), (self.upgrade.IDENTITY_STATE / "management.sqlite3").read_bytes()
        self.apply()
        self.apply()
        self.assert_completed()
        self.assertEqual(protected, (self.common.tree(self.common.DEPLOY), (self.upgrade.IDENTITY_STATE / "management.sqlite3").read_bytes()))

    def test_first_tree_activation_failure_resumes_second_tree(self):
        original = self.installer_class.swap
        def fail(installer, kind):
            original(installer, kind)
            if kind == "pwa":
                raise OSError("interrupted after pwa")
        with patch.object(self.installer_class, "swap", fail), self.assertRaises(OSError):
            self.apply()
        self.apply()
        self.assert_completed()

    def test_interruption_between_renames_can_resume_without_live_version_file(self):
        installer = self.installer_class(self.bundle)
        installer.preflight()
        installer.stage()
        installer.save(phase="activating")
        live, _, previous = installer.paths("pwa")
        live.rename(previous)
        self.upgrade.prerequisite(self.bundle)
        self.apply()
        self.assert_completed()

    def test_failed_public_probe_keeps_new_files_and_resume_path(self):
        self.public_failed = True
        with self.assertRaises(OSError):
            self.apply()
        self.public_failed = False
        self.apply()
        self.assert_completed()

    def test_unknown_or_changed_baselines_are_preserved(self):
        for relative in ("pwa/index.html", "management/web/management.html", "management/source/main.py", "bundle/pwa/index.html"):
            with self.subTest(relative=relative):
                path = self.root / relative
                old = path.read_bytes()
                path.write_bytes(b"operator change")
                with self.assertRaises(ValueError):
                    self.apply()
                self.assertEqual(path.read_bytes(), b"operator change")
                path.write_bytes(old)
        self.assertFalse(self.common.BACKUPS.exists())

    def test_unfinished_prerequisite_and_wrong_manifest_stop_before_backups(self):
        for changes in ({"phase": "activated"}, {"manifest_sha256": "0" * 64}, {"pwa_sha256": {}}):
            self.previous_path.write_text(json.dumps(self.previous | changes))
            with self.assertRaisesRegex(ValueError, "completed exact"):
                self.apply()
        self.assertFalse(self.common.BACKUPS.exists())

    def test_unknown_retained_journal_and_changed_identity_block_resume(self):
        self.apply()
        path = self.common.STATE / "journal.json"
        journal = json.loads(path.read_text())
        path.write_text(json.dumps(journal | {"phase": "operator-review"}))
        with self.assertRaisesRegex(ValueError, "journal"):
            self.apply()
        path.write_text(json.dumps(journal))
        (self.common.DEPLOY / ".env").write_text("changed privately by operator")
        with self.assertRaisesRegex(ValueError, "Private settings"):
            self.apply()

    def test_wrong_runtime_stops_before_web_mutation(self):
        self.runtime_wrong = True
        with self.assertRaisesRegex(ValueError, "source/schema"):
            self.apply()
        self.assertEqual((self.common.PWA / "index.html").read_text(), "old pwa")

    def test_prerequisite_runs_only_for_old_or_incomplete_supported_release(self):
        with patch.object(self.upgrade.subprocess, "run") as run:
            self.upgrade.prerequisite(self.bundle)
            run.assert_not_called()
            (self.common.PWA / "version.json").write_text('{"version":"0.19.0"}')
            self.upgrade.prerequisite(self.bundle)
            self.assertEqual(run.call_count, 1)
            (self.common.PWA / "version.json").write_text('{"version":"0.20.0"}')
            self.previous_path.write_text(json.dumps(self.previous | {"phase": "activated"}))
            self.upgrade.prerequisite(self.bundle)
            self.assertEqual(run.call_count, 2)
            (self.common.PWA / "version.json").write_text('{"version":"9.0.0"}')
            with self.assertRaises(ValueError):
                self.upgrade.prerequisite(self.bundle)
            self.assertEqual(run.call_count, 2)

    def test_changed_prerequisite_never_executes(self):
        (self.bundle / "prerequisite/install-notification.sh").write_text("changed")
        self.save_manifest()
        with patch.object(self.upgrade.subprocess, "run") as run, self.assertRaisesRegex(ValueError, "bytes differ"):
            self.upgrade.prerequisite(self.bundle)
        run.assert_not_called()

    def bootstrap(self):
        spec = importlib.util.spec_from_file_location("design_package_test", ROOT / "scripts/package-design-release.py")
        package = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(package)
        return package.bootstrap("a" * 64).decode()

    def test_bootstrap_pins_version_hash_and_atomic_extraction(self):
        bootstrap = self.bootstrap()
        self.assertIn("/v0.21.0/design-0.21.0.tgz", bootstrap)
        self.assertIn('"$release/upgrade-design.py"', bootstrap)
        self.assertIn("a" * 64, bootstrap)
        self.assertIn("stage.rename(target)", bootstrap)
        self.assertNotIn("/latest/", bootstrap)

    def test_actual_extractor_rejects_unsafe_archive_and_preserves_changed_retained_release(self):
        program = self.bootstrap().split("<<'EXTRACT'\n", 1)[1].split("\nEXTRACT\n", 1)[0]
        target = self.root / "extracted"
        program = program.replace("target=pathlib.Path('/opt/khaneyar-management/releases/design-0.21.0')",
                                  "target=pathlib.Path(" + repr(str(target)) + ")")
        archive_path = self.root / "release.tgz"
        def archive(name):
            with tarfile.open(archive_path, "w:gz") as archive:
                item = tarfile.TarInfo(name)
                item.size = 4
                archive.addfile(item, io.BytesIO(b"safe"))
        with patch.object(sys, "argv", ["extractor", str(archive_path)]):
            archive("../escape")
            with self.assertRaises(SystemExit):
                exec(compile(program, "extractor", "exec"), {})
            self.assertFalse(target.exists())
            archive("index.html")
            exec(compile(program, "extractor", "exec"), {})
            (target / "index.html").write_text("operator bytes")
            with self.assertRaises(SystemExit):
                exec(compile(program, "extractor", "exec"), {})
            self.assertEqual((target / "index.html").read_text(), "operator bytes")


if __name__ == "__main__":
    unittest.main()
