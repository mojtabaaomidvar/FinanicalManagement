"""Test r2 helper construction and unchanged installer orchestration boundaries."""
from __future__ import annotations

import importlib.util
import json
import os
import tarfile
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock

ROOT = Path(__file__).resolve().parents[1]
PINNED = Path(os.environ.get(
    "DESIGN_R1_PINNED",
    str(ROOT.parents[2] / ".local-test/ky-032-installer-r1/source/.local-test/design-installer-r1/pinned"),
))
TEMP_ROOT = Path(os.environ.get("LOCALAPPDATA", tempfile.gettempdir())) / "Temp/opencode"
TEMP_ROOT.mkdir(parents=True, exist_ok=True)


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


repair = load("r2_flow_under_test", ROOT / "backend/deploy/resume-design-0.21.0-r2.py")


class ContainerProgramTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix="design-r2-flow-", dir=TEMP_ROOT)
        self.addCleanup(self.temporary.cleanup)
        self.bundle = Path(self.temporary.name)
        archive = PINNED / "notification-0.20.0.tgz"
        with tarfile.open(archive, "r:gz") as source:
            manifest = json.load(source.extractfile("validation.json"))
            helper_bytes = source.extractfile("notification-container.py").read()
        (self.bundle / "validation.json").write_text(json.dumps(manifest), encoding="utf-8")
        (self.bundle / "notification-container.py").write_bytes(helper_bytes)
        self.adapter = (ROOT / "backend/deploy/design-schema-compatibility-r2.py").read_text(encoding="utf-8")

    def test_program_uses_exact_pinned_helper_and_installs_only_digest_guard(self):
        program = repair.container_program(self.bundle, self.adapter, "database", "khaneyar_notification_restore_test")
        compile(program, "r2-container-program", "exec")
        helper = (self.bundle / "notification-container.py").read_bytes().split(
            b'\nif __name__ == "__main__":', 1)[0]
        self.assertTrue(program.startswith(helper))
        self.assertIn(b"install_schema_guard(globals(),contract)", program)
        self.assertIn(b"main('database',contract,'khaneyar_notification_restore_test')", program)
        self.assertIn(b"except Exception:", program)

    def test_mutated_official_helper_is_rejected_before_container_execution(self):
        helper = self.bundle / "notification-container.py"
        helper.write_text(helper.read_text(encoding="utf-8") + "\n# changed\n", encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "checksum differs"):
            repair.container_program(self.bundle, self.adapter, "source")

    def test_running_container_allows_only_pinned_read_only_verification(self):
        class Installer:
            def __init__(self, bundle):
                self.bundle = bundle
                self.compose = Mock(return_value=b"BASELINE")
                self.run = Mock(return_value=b"IMAGE")

        namespace = type("Notification", (), {"Installer": Installer, "IMAGE": "pinned-api-test-image"})
        Notification, _ = repair.adapted_installers(namespace, type("Visual", (), {"Installer": Installer}), self.adapter)
        instance = Notification(self.bundle)
        self.assertEqual(instance.container("source", running=True), "BASELINE")
        args, kwargs = instance.compose.call_args
        self.assertEqual(args, ("exec", "-T", "api", "python", "-"))
        self.assertTrue(kwargs["data"].startswith((self.bundle / "notification-container.py").read_bytes().split(
            b'\nif __name__ == "__main__":', 1)[0]))
        with self.assertRaisesRegex(ValueError, "read-only"):
            instance.container("migrate", running=True)

    def test_offline_image_probe_has_no_network(self):
        class Installer:
            def __init__(self, bundle):
                self.bundle = bundle
                self.compose = Mock(return_value=b"BASELINE")
                self.run = Mock(return_value=b"IMAGE")

        namespace = type("Notification", (), {"Installer": Installer, "IMAGE": "pinned-api-test-image"})
        Notification, _ = repair.adapted_installers(namespace, type("Visual", (), {"Installer": Installer}), self.adapter)
        instance = Notification(self.bundle)
        self.assertEqual(instance.container("image", image=True), "IMAGE")
        args, kwargs = instance.run.call_args
        command = args[0]
        self.assertIn("--network", command)
        self.assertIn("none", command)
        self.assertEqual(command[-1], "-")
        self.assertIn(b"install_schema_guard", kwargs["data"])
        with self.assertRaisesRegex(ValueError, "permits source verification only"):
            instance.container("migrate", image=True)

    def test_visual_activation_rechecks_source_and_full_database_contract(self):
        class Installer:
            def __init__(self, bundle):
                self.bundle = bundle
                self.compose = Mock(side_effect=[b"NEW", b"0043_notification_openings"])
                self.run = Mock()

        namespace = type("Notification", (), {"Installer": Installer})
        visual_module = type("Visual", (), {"Installer": Installer, "REVISION": "0043_notification_openings"})
        _, Visual = repair.adapted_installers(namespace, visual_module, self.adapter)
        instance = Visual(self.bundle)
        instance.verify_runtime()
        self.assertEqual(instance.compose.call_count, 2)
        for args, kwargs in instance.compose.call_args_list:
            self.assertEqual(args, ("exec", "-T", "api", "python", "-"))
            self.assertIn(b"install_schema_guard", kwargs["data"])


class InstallerFlowTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix="design-r2-installer-flow-", dir=TEMP_ROOT)
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.pwa = self.root / "pwa"
        self.pwa.mkdir()
        self.previous = self.root / "previous"
        self.previous.mkdir()
        self.state = self.root / "state"
        self.state.mkdir()
        self.bundle = self.root / "bundle"
        self.bundle.mkdir()
        (self.bundle / "validation.json").write_text("exact r2 manifest", encoding="utf-8")
        self.calls = []

        class NotificationInstaller:
            failure = None

            def __init__(inner, bundle):
                inner.bundle = bundle

            def apply(inner):
                self.calls.append("notification")
                if NotificationInstaller.failure:
                    raise NotificationInstaller.failure

        class VisualInstaller:
            common = type("Common", (), {"PWA": self.pwa, "STATE": self.state})
            PREVIOUS_STATE = self.previous

            def __init__(inner, bundle):
                inner.bundle = bundle

            def apply(inner):
                self.calls.append("visual")

        self.notification = type("Notification", (), {"Installer": NotificationInstaller})
        self.visual = SimpleNamespace(
            Installer=VisualInstaller,
            common=VisualInstaller.common,
            PREVIOUS_STATE=VisualInstaller.PREVIOUS_STATE,
        )

    def version(self, value):
        (self.pwa / "version.json").write_text(json.dumps({"version": value}), encoding="utf-8")

    def test_019_orders_official_prerequisite_before_visual_upgrade(self):
        self.version("0.19.0")
        repair.install_official(self.notification, self.visual, self.root / "n.tgz", self.bundle, "adapter")
        self.assertEqual(self.calls, ["notification", "visual"])

    def test_prerequisite_failure_stops_before_visual_upgrade(self):
        self.version("0.19.0")
        self.notification.Installer.failure = ValueError("safe preflight refusal")
        with self.assertRaisesRegex(ValueError, "safe preflight"):
            repair.install_official(self.notification, self.visual, self.root / "n.tgz", self.bundle, "adapter")
        self.assertEqual(self.calls, ["notification"])

    def test_completed_release_skips_prerequisite_but_runs_visual(self):
        self.version("0.21.0")
        (self.previous / "journal.json").write_text('{"phase":"completed"}', encoding="utf-8")
        repair.install_official(self.notification, self.visual, self.root / "n.tgz", self.bundle, "adapter")
        self.assertEqual(self.calls, ["visual"])

    def test_unknown_release_is_never_downgraded(self):
        self.version("9.9.9")
        with self.assertRaisesRegex(ValueError, "no downgrade"):
            repair.install_official(self.notification, self.visual, self.root / "n.tgz", self.bundle, "adapter")
        self.assertEqual(self.calls, [])


if __name__ == "__main__":
    unittest.main(verbosity=2)
