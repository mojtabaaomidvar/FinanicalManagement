"""Select a proven rehearsal by its content, then reuse the checked r3 lifecycle."""
from __future__ import annotations

import importlib.util
import os
import re
import shutil
import sys
import traceback
from pathlib import Path

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
REVISION = "design-installer-v0.21.0-r4"
spec = importlib.util.spec_from_file_location("r4_unchanged_r3_runtime", HERE / "resume-design-0.21.0-r3.py")
runtime = importlib.util.module_from_spec(spec)
spec.loader.exec_module(runtime)


class ReportSelectionError(ValueError):
    """A bounded public reason; never includes report contents or private values."""

    def __init__(self, code):
        self.code = code
        super().__init__("The retained rehearsal does not prove the reviewed successful restore and cleanup")


def proves_success(report):
    migration = report.get("isolated_migration")
    return (
        report.get("schema") == "kh-ky032-r2-diagnostic-v1"
        and report.get("r2_bundle_manifest_sha256") == runtime.R2_MANIFEST
        and report.get("notification_manifest_sha256") == runtime.MANIFESTS["notification-0.20.0.tgz"]
        and report.get("result") == "migration_passed_on_restored_copy"
        and report.get("temporary_db_cleanup") == "ok"
        and report.get("temporary_override_cleanup") == "ok"
        and isinstance(migration, dict) and migration.get("ok") is True
        and migration == {"ok": True, "stage": "migrate", "value": "MIGRATED"}
        and report.get("live_baseline") == {
            "pwa": "0.19.0", "management": "0.4.3", "api_source": "BASELINE",
            "database_revision": "0042_meal_inventory_links"}
        and "failure" not in report and "temporary_database_for_cleanup" not in report
    )


def successful_report(backup):
    directory = runtime.protected_path(backup / "diagnostics", directory=True)
    # Filenames bound the scan and make equivalent successes deterministic; they
    # are never a substitute for the protected full content/contract checks.
    candidates = []
    for path in directory.glob("r2-rehearsal-*.json"):
        candidates.append(path)
        if len(candidates) > 128:
            raise ReportSelectionError("too_many_report_files")
    for path in sorted(candidates, key=lambda item: item.name, reverse=True):
        if not re.fullmatch(r"r2-rehearsal-[0-9]{8}T[0-9]{6}Z-[0-9a-f]{8}\.json", path.name):
            continue
        try:
            raw, report = runtime.private_json(path)
        except (OSError, ValueError):
            continue
        if proves_success(report):
            print("Recovery r4: protected successful rehearsal report selected and verified.", flush=True)
            return path, raw
    raise ReportSelectionError("no_valid_protected_success_report")


# The archived r3 implementation remains byte-for-byte unchanged. Its closure
# resolves this narrowly replaced selector and the new release identity only.
runtime.successful_report = successful_report
runtime.REVISION = REVISION


def failure_summary(error):
    frames = traceback.extract_tb(error.__traceback__)[-4:]
    locations = [re.sub(r"[^A-Za-z0-9_.-]", "_", Path(frame.filename).name)[:80]
                 + ":" + re.sub(r"[^A-Za-z0-9_]", "_", frame.name)[:60]
                 + ":" + str(frame.lineno) for frame in frames]
    result = "Recovery r4 stopped: " + type(error).__name__
    if isinstance(error, ReportSelectionError):
        result += "; reason=" + error.code
    if locations:
        result += "; at " + " > ".join(locations)
    return result + "; preserve protected backups/logs. No automatic database restore or downgrade."


def main():
    if os.geteuid() != 0 or len(sys.argv) != 2:
        raise SystemExit("Run the verified r4 installer as root in VNC")
    os.umask(0o077)
    for tool in ("docker", "systemctl"):
        if not shutil.which(tool):
            raise ValueError("Required installation tool is missing")
    bundle = Path(sys.argv[1]).resolve(strict=True)
    runtime.verify_bundle(bundle)
    adapter = (bundle / "design-schema-compatibility-r2.py").read_text(encoding="utf-8")
    original = runtime.original
    with original.acquire_locks():
        releases = {name: original.materialize(bundle / "pinned" / name, target)
                    for name, target in original.TARGETS.items()}
        nb, vb = releases["notification-0.20.0.tgz"], releases["design-0.21.0.tgz"]
        notification = original.load_installer("r4_official_notification", nb, "upgrade-notification.py")
        visual = original.load_installer("r4_official_visual", vb, "upgrade-design.py")
        runtime.install_official(notification, visual, nb, vb, adapter, original.digest(bundle / "validation.json"))
        print("RECOVERY COMPLETE r4: PWA 0.21.0 / management web 0.4.4; API/schema and protected identity verified.", flush=True)


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(failure_summary(error), file=sys.stderr)
        raise SystemExit(1) from None
