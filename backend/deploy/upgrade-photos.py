"""Install0.35.0 using the existing journal and exact canonical Linux locks."""
from __future__ import annotations
import importlib.util
import contextlib
import json
import os
from pathlib import Path
import stat
import sys

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("savings_installer_base", HERE / "upgrade-assistant-evolution.py")
previous = importlib.util.module_from_spec(spec)
spec.loader.exec_module(previous)
base, common = previous.base, previous.common
base.VERSION, base.API_CONTRACT, base.MANAGEMENT_VERSION = "0.35.0", "0.19.0", "0.4.4"
base.BASELINE_VERSION = "0.33.0"
base.BASELINE_COMMIT = "a88a412875a388d33ab7666e1d462a2d06a5d60d"
base.BASELINE_MANIFEST_SHA256 = "93df184502015370e2e84b8162cdaa0eb2fa6a863e9e022f9fd540f4906a98ca"
base.BASELINE_REVISION, base.REVISION = "0045_family_savings", "0047_meal_images"
base.IMAGE = "khaneyar-api:v0.35.0"
base.PREVIOUS_STATE = Path("/var/lib/khaneyar/releases/weekly-0.33.0")
common.STATE, common.BACKUPS = Path("/var/lib/khaneyar/releases/photos-0.35.0"), Path("/var/backups/khaneyar/photos-0.35.0")
common.IMAGE, base.home.REVISION = base.IMAGE, base.REVISION


class Installer(previous.Installer):
    software_version, baseline_revision, baseline_pwa_version = "0.35.0", base.BASELINE_REVISION, "0.33.0"
    release_label, staging_suffix = "Meal photos", ".photos0350"

    def preflight(self):
        icon = Path('/var/lib/khaneyar/releases/icon-0.34.0')
        if icon.exists() or icon.is_symlink():
            base.PREVIOUS_STATE = icon
            base.BASELINE_VERSION = self.baseline_pwa_version = '0.34.0'
            base.BASELINE_COMMIT = 'ed621e0456500fa36207aa31502c0c6106b1637f'
            base.BASELINE_MANIFEST_SHA256 = '5a26e233d9f3ff2798805371c578bf827679892dfeb3ac10780c97812fcb6028'
            self.manifest.update(baseline_tag='v0.34.0',baseline_pwa_version=base.BASELINE_VERSION,
                                 baseline_commit=base.BASELINE_COMMIT,baseline_manifest_sha256=base.BASELINE_MANIFEST_SHA256,
                                 baseline_pwa_sha256=self.manifest['icon_pwa_sha256'])
        super().preflight()

    def container(self, mode, *, running=False, database=None, image=False):
        if running and mode not in {"source", "database", "gateway"}:
            raise ValueError("Live verification must be read-only")
        if mode == "gateway":
            helper = 'assistant-release-container.py'
        else:
            helper = 'photos-container.py'
        code = (self.bundle / "notification-container.py").read_text(encoding="utf-8").split('\nif __name__ == "__main__":', 1)[0]
        helper = (self.bundle / helper).read_text(encoding="utf-8").replace("from __future__ import annotations\n", "")
        contract = self.manifest['container'].copy()
        if mode == 'gateway' and not self.journal.get('activated'):
            contract['pyproject_sha256'] = contract['baseline_pyproject_sha256']
        code += "\n" + helper + "\ntry:\n main(" + repr(mode) + ",json.loads(" + repr(json.dumps(contract)) + ")," + repr(database) + ")\n"
        code += "except Exception:\n raise SystemExit('Photo release probe failed; private diagnostics withheld.') from None\n"
        if image:
            return self.run(["docker", "run", "--rm", "--network", "none", "-i", "--entrypoint", "python", base.IMAGE, "-"], data=code.encode(), timeout=600).decode().strip()
        args = ("exec", "-T", "api", "python", "-") if running else ("run", "--rm", "--no-deps", "-T", "--entrypoint", "python", "api", "-")
        return self.compose(*args, data=code.encode(), timeout=600).decode().strip()

    def prepare_compose(self):
        gateway_before = self.config().get("services", {}).get("ai-gateway")
        super().prepare_compose()
        if self.config().get("services", {}).get("ai-gateway") != gateway_before:
            raise ValueError("Existing AI gateway configuration changed")


def checked_lock(path, aliases=None):
    aliases = {Path("/var/lock"): Path("/run/lock")} if aliases is None else aliases
    for item in (path, *path.parents):
        if item.is_symlink():
            target = aliases.get(item)
            if (target is None or item.resolve(strict=True) != target or item.lstat().st_uid != 0
                    or target.is_symlink() or target.stat().st_uid != 0):
                raise ValueError("Unexpected linked installation lock")
    resolved = path.resolve(strict=True)
    info = resolved.stat()
    if not stat.S_ISREG(info.st_mode) or info.st_uid != 0 or stat.S_IMODE(info.st_mode) & 0o022:
        raise ValueError("Existing root-owned installation lock required")
    return resolved


def main():
    import fcntl
    if os.geteuid() != 0 or len(sys.argv) != 2:
        raise SystemExit("Run as root in VNC: python3 upgrade-photos.py EXTRACTED_BUNDLE")
    os.umask(0o077)
    paths = (Path("/var/lock/khaneyar-release.lock"), common.BASE / ".web-upgrade.lock",
             Path("/var/backups/khaneyar/management/.operation.lock"))
    with contextlib.ExitStack() as stack:
        for path in paths:
            resolved = checked_lock(path)
            before = resolved.stat()
            descriptor = os.open(resolved, os.O_WRONLY | os.O_APPEND | os.O_NOFOLLOW)
            stream = stack.enter_context(os.fdopen(descriptor, "a"))
            actual = os.fstat(stream.fileno())
            if (actual.st_dev, actual.st_ino) != (before.st_dev, before.st_ino):
                raise ValueError("Installation lock changed while opening")
            fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
        Installer(Path(sys.argv[1]).resolve(strict=True)).apply()


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print("Photo upgrade stopped: " + type(error).__name__ + "; inspect protected log.", flush=True)
        raise SystemExit(1) from None
