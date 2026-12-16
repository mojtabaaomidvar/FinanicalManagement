"""Recover the receipt reader and interrupted backups for unchanged PWA 0.28.0."""
from __future__ import annotations

import importlib.util
import json
import os
from pathlib import Path
import shutil
import sys

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
REVISION = "sms-installer-v0.28.0-r1"
ARCHIVE = "sms-0.28.0.tgz"
PINS = {ARCHIVE: "6cfe53a57494459b7eb0f1801e63b0aaaa4916c3c611ba1aaeeda2ed25adf691"}
MANIFESTS = {ARCHIVE: "3729d0dc5b2701b4183f25a29cbfff9be59943756a01ccd500607a9de5c60ffb"}
TARGET = Path("/opt/khaneyar-management/releases/sms-0.28.0")


def load(name, directory, filename):
    spec = importlib.util.spec_from_file_location(name, directory / filename)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


locks = load("sms_recovery_locks", HERE, "resume-design-0.21.0-r1.py")


def verify_recovery_bundle(bundle):
    locks.no_links(bundle)
    manifest = json.loads((bundle / "validation.json").read_bytes())
    if (manifest.get("tag"), manifest.get("software_version"), manifest.get("management_version"),
            manifest.get("official_archive_sha256")) != (REVISION, "0.28.0", "0.4.4", PINS):
        raise ValueError("Unexpected SMS recovery contract")
    expected = manifest["files_sha256"] | {"validation.json": locks.digest(bundle / "validation.json")}
    actual = {}
    for path in bundle.rglob("*"):
        locks.no_links(path)
        if path.is_file():
            actual[path.relative_to(bundle).as_posix()] = locks.digest(path)
    if actual != expected or locks.digest(bundle / "pinned" / ARCHIVE) != PINS[ARCHIVE]:
        raise ValueError("SMS recovery file inventory or original archive differs")


def corrected_installer(original):
    """Keep the original runtime/activation guards and recover incomplete backups."""
    class Installer(original.Installer):
        def preflight(self):
            self.check = "canonical completed exact " + original.compact.BASELINE_VERSION + " receipt"
            m = self.manifest
            if (m.get("baseline_manifest_sha256"), m.get("api_source_contract")) != (
                    original.BASELINE_MANIFEST, getattr(original, "API_CONTRACT", "0.18.0")):
                raise ValueError("Unexpected SMS baseline/API contract")
            previous = original.compact.PREVIOUS_STATE / "journal.json"
            original.locks.no_links(previous)
            receipt = json.loads(previous.read_bytes())
            if (receipt.get("phase"), receipt.get("manifest_sha256"), receipt.get("new_pwa")) != (
                    "completed", original.BASELINE_MANIFEST, m["baseline_pwa_sha256"]):
                raise ValueError("Completed exact canonical " + original.compact.BASELINE_VERSION + " inventory required")
            protected = receipt.get("protected")
            if (not isinstance(protected, dict) or
                    original.common.tree(original.common.BASE / "web") != protected.get("management_web")):
                raise ValueError("Management inventory differs from the canonical completed receipt")
            # The published compact lifecycle owns all file, source, schema,
            # service, backup, identity, staging and resume checks. Never mutate
            # the old receipt or materialized official installer to adapt it.
            original.compact.Installer.preflight(self)
            if (self.journal.get("old_pwa"), self.journal.get("new_pwa")) != (
                    m["baseline_pwa_sha256"], m["pwa_sha256"]):
                raise ValueError("Retained SMS inventory differs")

        def stage(self):
            # A killed tar/copy can leave a filename before the durable verified
            # checkpoint. Preserve such bytes and let the original lifecycle
            # recreate them; mere existence must not make a partial backup valid.
            if not self.journal.get("private_backup_verified"):
                for name in ("management-state-before.tgz", "uploads-before.tgz", "environment-before",
                             "compose-before", "management-config-before", "runtime-before",
                             "nginx-before", "gateway-environment-before"):
                    path = self.backup / name
                    original.locks.no_links(path)
                    if path.exists():
                        if not path.is_file():
                            raise ValueError("Unexpected unverified private backup type; retained")
                        path.rename(path.with_name(path.name + ".retained-" + os.urandom(8).hex()))
            super().stage()
    return Installer


def main():
    if os.geteuid() != 0 or len(sys.argv) != 2:
        raise SystemExit("Run the verified SMS recovery installer as root in VNC")
    os.umask(0o077)
    for tool in ("docker", "systemctl"):
        if not shutil.which(tool):
            raise ValueError("Required installation tool is unavailable")
    bundle = Path(sys.argv[1]).resolve(strict=True)
    verify_recovery_bundle(bundle)
    locks.PINS, locks.MANIFESTS = PINS, MANIFESTS
    with locks.acquire_locks():
        official = locks.materialize(bundle / "pinned" / ARCHIVE, TARGET)
        original = load("sms_recovery_official_0280", official, "upgrade-sms-auto.py")
        corrected_installer(original)(official).apply()
        print("SMS RECOVERY COMPLETE: original PWA 0.28.0 installed and checked; canonical 0.27.0 receipt preserved.", flush=True)


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print("SMS recovery stopped: " + type(error).__name__ + "; preserve protected backups/logs; no receipt edit, migration or service restart.", file=sys.stderr)
        raise SystemExit(1) from None
