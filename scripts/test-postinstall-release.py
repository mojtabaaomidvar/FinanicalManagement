"""Reuse real filesystem lifecycle regressions and exercise both approved baselines."""
import importlib.util
import json
import io
import sys
import tarfile
import unittest
from unittest.mock import patch
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, ROOT / path)
    value = importlib.util.module_from_spec(spec); spec.loader.exec_module(value)
    return value


base = load("postinstall_test_lifecycle", "scripts/test-palette-release.py")
original_load = base.load
base.load = lambda name, path: original_load(name, "backend/deploy/upgrade-postinstall.py" if path == "backend/deploy/upgrade-palette.py" else path)


class PostinstallTests(base.PaletteTests):
    def setUp(self):
        super().setUp()
        r, c = self.release, self.release.common
        self.stack.enter_context(patch.object(r, "DESIGN_STATE", r.compact.PREVIOUS_STATE))
        self.stack.enter_context(patch.object(r, "PALETTE_STATE", self.root / "palette-state"))
        for name in ("upgrade-palette.py",):
            (self.bundle / name).write_bytes((ROOT / "backend/deploy" / name).read_bytes())
        (self.bundle / "pwa/version.json").write_text('{"version":"0.21.2"}')
        self.manifest.update(tag="v0.21.2", software_version="0.21.2", palette_manifest_sha256=r.PALETTE_MANIFEST, files_sha256=c.tree(self.bundle),
                             pwa_sha256=c.tree(self.bundle / "pwa"), allowed_baselines={
            "0.21.0": {"commit": r.BASE_COMMITS["0.21.0"], "pwa_sha256": c.tree(c.PWA)},
            "0.21.1": {"commit": r.BASE_COMMITS["0.21.1"], "pwa_sha256": {"index.html": "f" * 64}},
        })
        self.write_manifest()

    def write_manifest(self):
        (self.bundle / "validation.json").write_text(json.dumps(self.manifest))
        self.installer = self.release.Installer(self.bundle)
        # Base setUp patches bound instance methods; retain those deliberate
        # external-service doubles when reconstructing the installer.
        self.installer.snapshot_identity = lambda *args: "identity hash"
        self.installer.verify_runtime = self.runtime
        self.installer.system = self.system
        self.installer.compose = self.compose
        self.installer.probe = self.probe

    def test_upgrade_from_exact_palette_keeps_design_and_palette_receipts(self):
        r, c = self.release, self.release.common
        (c.PWA / "index.html").write_text("approved palette")
        (c.PWA / "version.json").write_text('{"version":"0.21.1"}')
        old = c.tree(c.PWA)
        self.manifest["allowed_baselines"]["0.21.1"]["pwa_sha256"] = old
        r.PALETTE_STATE.mkdir()
        receipt = {"phase": "completed", "manifest_sha256": r.PALETTE_MANIFEST,
                   "old_pwa": self.manifest["baseline_pwa_sha256"], "new_pwa": old,
                   "protected": {"management_web": c.tree(c.BASE / "web")}}
        path = r.PALETTE_STATE / "journal.json"; path.write_text(json.dumps(receipt)); before = path.read_bytes()
        self.write_manifest(); self.installer.apply(); self.installer.apply()
        self.assertEqual(path.read_bytes(), before)
        self.assertEqual(self.installer.journal["old_pwa"], old)
        self.assertEqual((c.PWA / "version.json").read_text(), '{"version":"0.21.2"}')

    def test_incomplete_palette_blocks_even_design_baseline_before_backup(self):
        r = self.release; r.PALETTE_STATE.mkdir()
        (r.PALETTE_STATE / "journal.json").write_text('{"phase":"activating"}')
        with self.assertRaises(ValueError): self.installer.apply()
        self.assertFalse(r.common.BACKUPS.exists())

    def test_unknown_baseline_commit_stops_before_backup(self):
        self.installer.manifest["allowed_baselines"]["0.21.1"]["commit"] = "unknown"
        with self.assertRaises(ValueError): self.installer.apply()
        self.assertFalse(self.release.common.BACKUPS.exists())

    def test_published_palette_manifest_and_receipt_are_both_pinned(self):
        r, c = self.release, self.release.common
        (c.PWA / "version.json").write_text('{"version":"0.21.1"}')
        old = c.tree(c.PWA)
        self.manifest["allowed_baselines"]["0.21.1"]["pwa_sha256"] = old
        r.PALETTE_STATE.mkdir()
        path = r.PALETTE_STATE / "journal.json"
        receipt = {"phase": "completed", "manifest_sha256": "unknown",
                   "old_pwa": self.manifest["baseline_pwa_sha256"], "new_pwa": old,
                   "protected": {"management_web": c.tree(c.BASE / "web")}}
        path.write_text(json.dumps(receipt))
        self.write_manifest()
        with self.assertRaises(ValueError): self.installer.apply()
        self.assertFalse(c.BACKUPS.exists())
        receipt["manifest_sha256"] = r.PALETTE_MANIFEST
        path.write_text(json.dumps(receipt))
        self.manifest["palette_manifest_sha256"] = "unknown"
        self.write_manifest()
        with self.assertRaises(ValueError): self.installer.apply()
        self.assertFalse(c.BACKUPS.exists())
        self.manifest["palette_manifest_sha256"] = r.PALETTE_MANIFEST
        self.write_manifest(); self.installer.apply()
        self.assertEqual(c.tree(c.PWA), self.manifest["pwa_sha256"])

    def test_palette_inventory_requires_matching_completed_receipt(self):
        r, c = self.release, self.release.common
        (c.PWA / "index.html").write_text("approved palette")
        self.manifest["allowed_baselines"]["0.21.1"]["pwa_sha256"] = c.tree(c.PWA)
        self.write_manifest()
        with self.assertRaises(ValueError): self.installer.apply()
        r.PALETTE_STATE.mkdir()
        (r.PALETTE_STATE / "journal.json").write_text(json.dumps({"phase": "completed", "old_pwa": {}, "new_pwa": c.tree(c.PWA)}))
        with self.assertRaises(ValueError): self.installer.apply()
        self.assertFalse(c.BACKUPS.exists())

    def test_bootstrap_extraction_rejects_traversal_and_changed_retained_tree(self):
        pack = load("postinstall_pack_test", "scripts/package-postinstall-release.py")
        text = pack.bootstrap("a" * 64).decode()
        self.assertIn("/v0.21.2/postinstall-0.21.2.tgz", text)
        self.assertIn('"$release/upgrade-postinstall.py"', text)
        code = text.split("<<'EXTRACT'\n", 1)[1].split("\nEXTRACT\n", 1)[0]
        target = self.root / "extracted"
        code = code.replace("target=pathlib.Path('/opt/khaneyar-management/releases/postinstall-0.21.2')", "target=pathlib.Path(" + repr(str(target)) + ")")
        path = self.root / "test.tgz"
        def extract(name):
            with tarfile.open(path, "w:gz") as archive:
                info = tarfile.TarInfo(name); info.size = 4; archive.addfile(info, io.BytesIO(b"safe"))
            with patch.object(sys, "argv", ["extract", str(path)]): exec(compile(code, "extractor", "exec"), {})
        with self.assertRaises(SystemExit): extract("../escape")
        extract("index.html"); (target / "index.html").write_text("retain")
        with self.assertRaises(SystemExit): extract("index.html")


if __name__ == "__main__": unittest.main()
