"""Use immutable official installers with canonical locks and a precise schema adapter."""
from __future__ import annotations

import hashlib
import importlib.util
import json
import os
import shutil
import sys
from pathlib import Path

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
REVISION = "design-installer-v0.21.0-r2"
spec = importlib.util.spec_from_file_location("design_recovery_r1", HERE / "resume-design-0.21.0-r1.py")
original = importlib.util.module_from_spec(spec)
spec.loader.exec_module(original)
PINS, MANIFESTS = original.PINS, original.MANIFESTS


def verify_bundle(bundle):
    original.no_links(bundle)
    manifest = json.loads((bundle / "validation.json").read_bytes())
    if (manifest.get("tag"), manifest.get("software_version"), manifest.get("management_version"),
            manifest.get("official_archive_sha256"), manifest.get("official_manifest_sha256")) != (
            REVISION, "0.21.0", "0.4.4", PINS, MANIFESTS):
        raise ValueError("Unexpected r2 recovery contract")
    expected = manifest["files_sha256"] | {"validation.json": original.digest(bundle / "validation.json")}
    actual = {}
    for path in bundle.rglob("*"):
        if path.is_symlink():
            raise ValueError("Linked recovery file")
        if path.is_file():
            actual[path.relative_to(bundle).as_posix()] = original.digest(path)
    if actual != expected:
        raise ValueError("R2 recovery file inventory differs")
    for name, checksum in PINS.items():
        if original.digest(bundle / "pinned" / name) != checksum:
            raise ValueError("Original official archive checksum differs")
    return manifest


def container_program(bundle, adapter, mode, database=None):
    if mode not in {"source", "image", "database", "migrate"}:
        raise ValueError("Unsupported official helper mode")
    manifest = json.loads((bundle / "validation.json").read_bytes())
    helper_bytes = (bundle / "notification-container.py").read_bytes()
    if hashlib.sha256(helper_bytes).hexdigest() != manifest["files_sha256"]["notification-container.py"]:
        raise ValueError("Official container helper checksum differs")
    helper = helper_bytes.decode("utf-8").split('\nif __name__ == "__main__":', 1)[0]
    code = helper + "\n" + adapter + "\ntry:\n"
    code += " contract=json.loads(" + repr(json.dumps(manifest["container"])) + ")\n"
    code += " install_schema_guard(globals(),contract)\n"
    code += " main(" + repr(mode) + ",contract," + repr(database) + ")\n"
    code += "except Exception:\n raise SystemExit('R2 container verification failed; private diagnostics withheld.') from None\n"
    return code.encode()


def adapted_installers(notification, visual, adapter):
    class Notification(notification.Installer):
        def container(self, mode, *, running=False, database=None, image=False):
            if running and mode not in {"source", "database"}:
                raise ValueError("Running API permits read-only verification only")
            if image and (mode != "image" or database is not None or running):
                raise ValueError("Offline image permits source verification only")
            code = container_program(self.bundle, adapter, mode, database)
            if image:
                return self.run(["docker", "run", "--rm", "--network", "none", "-i", "--entrypoint", "python",
                                 notification.IMAGE, "-"], data=code, timeout=600).decode().strip()
            arguments = ("exec", "-T", "api", "python", "-") if running else (
                "run", "--rm", "--no-deps", "-T", "--entrypoint", "python", "api", "-")
            return self.compose(*arguments, data=code, timeout=600).decode().strip()

    class Visual(visual.Installer):
        def verify_runtime(self):
            self.check = "read-only exact API 0.15.0 and complete schema 0043 compatibility verification"
            for mode, expected in (("source", "NEW"), ("database", visual.REVISION)):
                code = container_program(self.bundle, adapter, mode)
                actual = self.compose("exec", "-T", "api", "python", "-", data=code, timeout=120).decode().strip()
                if actual != expected:
                    raise ValueError("Installed API source or complete schema differs")

    return Notification, Visual


def install_official(notification, visual, notification_bundle, visual_bundle, adapter):
    Notification, Visual = adapted_installers(notification, visual, adapter)
    if original.needs_notification(visual, visual_bundle):
        print("Recovery r2: official 0.20.0 prerequisite with the exact legacy name profile...", flush=True)
        Notification(notification_bundle).apply()
    print("Recovery r2: official 0.21.0 visual-only lifecycle...", flush=True)
    Visual(visual_bundle).apply()


def main():
    if os.geteuid() != 0 or len(sys.argv) != 2:
        raise SystemExit("Run the verified r2 recovery installer as root")
    os.umask(0o077)
    for tool in ("docker", "systemctl"):
        if not shutil.which(tool):
            raise ValueError("Required installation tool is unavailable")
    bundle = Path(sys.argv[1]).resolve(strict=True)
    verify_bundle(bundle)
    adapter = (bundle / "design-schema-compatibility-r2.py").read_text(encoding="utf-8")
    with original.acquire_locks():
        releases = {name: original.materialize(bundle / "pinned" / name, target)
                    for name, target in original.TARGETS.items()}
        nb, vb = releases["notification-0.20.0.tgz"], releases["design-0.21.0.tgz"]
        notification = original.load_installer("r2_official_notification", nb, "upgrade-notification.py")
        visual = original.load_installer("r2_official_visual", vb, "upgrade-design.py")
        install_official(notification, visual, nb, vb, adapter)
        print("RECOVERY COMPLETE r2: PWA 0.21.0 / management web 0.4.4; complete API/schema verified.", flush=True)


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print("Recovery r2 stopped: " + type(error).__name__
              + "; preserve protected backups/logs. No automatic database restore or downgrade.", file=sys.stderr)
        raise SystemExit(1) from None
