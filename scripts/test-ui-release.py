"""Run the existing real-filesystem lifecycle matrix against the new UI release."""
import importlib.util
import io
import json
import sys
import tarfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, ROOT / path)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


base = load("ui_test_existing", "scripts/test-docked-nav-release.py")
base.base.load = lambda name, path: base.original_load(name, "backend/deploy/upgrade-ui.py" if path == "backend/deploy/upgrade-palette.py" else path)


class UiTests(base.DockedNavTests):
    def setUp(self):
        super().setUp()
        r, c = self.release, self.release.common
        (c.PWA / "version.json").write_text('{"version":"0.21.3"}')
        (self.bundle / "pwa/version.json").write_text('{"version":"0.22.0"}')
        self.manifest.update(tag="v0.22.0", software_version="0.22.0", baseline_tag="v0.21.3",
            baseline_commit=r.compact.BASELINE_COMMIT, baseline_manifest_sha256=r.BASELINE_MANIFEST,
            baseline_pwa_sha256=c.tree(c.PWA), pwa_sha256=c.tree(self.bundle / "pwa"), files_sha256=c.tree(self.bundle))
        (self.bundle / "validation.json").write_text(json.dumps(self.manifest))
        self.receipt.write_text(json.dumps({"phase": "completed", "manifest_sha256": r.BASELINE_MANIFEST,
            "new_pwa": self.manifest["baseline_pwa_sha256"], "protected": {"management_web": c.tree(c.BASE / "web")}}))
        self.protected = c.tree(c.DEPLOY), c.tree(c.BASE / "web"), self.receipt.read_bytes()
        self.installer.manifest = self.manifest

    def test_bootstrap_extraction_rejects_traversal_and_changed_retained_tree(self):
        text = load("ui_pack_test", "scripts/package-ui-release.py").bootstrap("a" * 64).decode()
        self.assertIn("/v0.22.0/ui-0.22.0.tgz", text)
        self.assertIn('"$release/upgrade-ui.py"', text)
        code = text.split("<<'EXTRACT'\n", 1)[1].split("\nEXTRACT\n", 1)[0]
        target = self.root / "extracted"
        code = code.replace("target=pathlib.Path('/opt/khaneyar-management/releases/ui-0.22.0')", "target=pathlib.Path(" + repr(str(target)) + ")")
        path = self.root / "test.tgz"

        def extract(name):
            with tarfile.open(path, "w:gz") as archive:
                info = tarfile.TarInfo(name); info.size = 4; archive.addfile(info, io.BytesIO(b"safe"))
            with patch.object(sys, "argv", ["extract", str(path)]):
                exec(compile(code, "extractor", "exec"), {})

        with self.assertRaises(SystemExit):
            extract("../escape")
        extract("index.html"); (target / "index.html").write_text("retain")
        with self.assertRaises(SystemExit):
            extract("index.html")


if __name__ == "__main__":
    unittest.main()
