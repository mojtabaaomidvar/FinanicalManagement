"""Resume the reviewed failed attempt, retaining its evidence and exact release pins."""
from __future__ import annotations

import hashlib
import importlib.util
import json
import os
import re
import shutil
import stat
import sys
import tempfile
import uuid
from pathlib import Path

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
REVISION = "design-installer-v0.21.0-r3"
SOURCE_BASE = "0f52fe9b8812d8fcee28af0cce52c9b8a4715ab0"
R2_MANIFEST = "eee23fa2e027833d7b5da19a998b1d7c88c851fddd812a44256490b1017f360e"
OVERLAY_SHA = "ed38665fc72efa15fd06f01701ebee830993f6a4fde99c6195608fcf06e919ae"
OVERLAY = '''_s0=schema_snapshot
def schema_snapshot(c):
 s=_s0(c)
 for r in s["relations"]:
  n={"inventory_items":7,"otp_codes":3}.get(r["name"])
  v=r["columns"]
  if n and [a[-1] for a in v]==list(range(1,len(v)+1)):
   r["columns"]=[(*a[:-1],a[-1]+(a[-1]>=n)) for a in v]
 return s
'''
assert hashlib.sha256(OVERLAY.encode()).hexdigest() == OVERLAY_SHA
spec = importlib.util.spec_from_file_location("design_r3_r2", HERE / "resume-design-0.21.0-r2.py")
r2 = importlib.util.module_from_spec(spec)
spec.loader.exec_module(r2)
original = r2.original
PINS, MANIFESTS = original.PINS, original.MANIFESTS


def protected_path(path, *, directory=False):
    original.no_links(path)
    info = path.stat()
    correct_type = stat.S_ISDIR(info.st_mode) if directory else stat.S_ISREG(info.st_mode)
    if (not correct_type or not directory and info.st_nlink != 1
            or os.name == "posix" and (info.st_uid != 0 or info.st_mode & 0o077)):
        raise ValueError("Recovery evidence must be private, unlinked and root-owned")
    return path


def private_json(path):
    protected_path(path)
    if not 0 < path.stat().st_size <= 128 * 1024:
        raise ValueError("Recovery evidence size is invalid")
    data = path.read_bytes()
    value = json.loads(data)
    if not isinstance(value, dict):
        raise ValueError("Recovery evidence must be a JSON object")
    return data, value


def successful_report(backup):
    directory = protected_path(backup / "diagnostics", directory=True)
    # Tie this transition to the precise owner-observed successful rehearsal.
    matches = list(directory.glob("r2-rehearsal-20261203T102512Z-*.json"))
    if len(matches) != 1:
        raise ValueError("The reviewed successful rehearsal report is missing or ambiguous")
    path = matches[0]
    raw, report = private_json(path)
    if (report.get("schema") != "kh-ky032-r2-diagnostic-v1"
            or report.get("r2_bundle_manifest_sha256") != R2_MANIFEST
            or report.get("notification_manifest_sha256") != MANIFESTS["notification-0.20.0.tgz"]
            or report.get("result") != "migration_passed_on_restored_copy"
            or report.get("temporary_db_cleanup") != "ok"
            or report.get("temporary_override_cleanup") != "ok"
            or report.get("isolated_migration") != {"ok": True, "stage": "migrate", "value": "MIGRATED"}
            or report.get("live_baseline") != {"pwa": "0.19.0", "management": "0.4.3",
                                               "api_source": "BASELINE",
                                               "database_revision": "0042_meal_inventory_links"}
            or "failure" in report or "temporary_database_for_cleanup" in report):
        raise ValueError("The retained rehearsal does not prove the reviewed successful restore and cleanup")
    return path, raw


def failed_attempt(journal_path, backup_root, recovery_manifest):
    protected_path(journal_path.parent, directory=True)
    raw, journal = private_json(journal_path)
    own = "recovery_r3" in journal
    if (journal.get("manifest_sha256") != MANIFESTS["notification-0.20.0.tgz"]
            or journal.get("phase") not in ({"preflight", "failed-before-activation"} if own
                                            else {"failed-before-activation"})
            or journal.get("activated")):
        raise ValueError("Only the reviewed pre-activation failure may start a fresh attempt")
    backup = Path(journal.get("backup", ""))
    if backup.parent != backup_root or not backup.name.startswith("before-0.20.0-"):
        raise ValueError("Retained backup does not belong to the notification release")
    protected_path(backup_root, directory=True)
    protected_path(backup, directory=True)
    report_backup = backup
    if own:
        retained_provenance(journal, recovery_manifest)
        report_backup = Path(journal["recovery_r3"]["successful_report_path"]).parent.parent
        if report_backup.parent != backup_root or not report_backup.name.startswith("before-0.20.0-"):
            raise ValueError("Retained rehearsal is outside the protected release backups")
        protected_path(report_backup, directory=True)
    dump = protected_path(report_backup / "database-before.dump")
    if not 0 < dump.stat().st_size <= 8 * 1024 ** 3:
        raise ValueError("The protected original database backup is missing or out of bounds")
    report_path, report_raw = successful_report(report_backup)
    if own and hashlib.sha256(report_raw).hexdigest() != journal["recovery_r3"]["successful_report_sha256"]:
        raise ValueError("The original successful report changed")
    if shutil.disk_usage(backup_root).free < max(1024 ** 3, dump.stat().st_size * 5):
        raise ValueError("Insufficient disk space for a fresh backup and rehearsal")
    return raw, journal, report_path, report_raw


def durable_file(path, data):
    descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_NOFOLLOW", 0), 0o600)
    with os.fdopen(descriptor, "wb") as stream:
        stream.write(data)
        stream.flush()
        os.fsync(stream.fileno())


def sync_directory(path):
    if os.name == "posix":
        descriptor = os.open(path, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(descriptor)
        finally:
            os.close(descriptor)


def transition(installer, notification, canonical_state, old_raw, old_journal, report_path, report_raw,
               recovery_manifest):
    """Commit a new attempt only after original fresh-install preflight has passed."""
    common = notification.common
    journal_path = canonical_state / "journal.json"
    if installer.backup == Path(old_journal["backup"]):
        raise ValueError("A fresh protected backup is required")
    evidence = installer.backup / "r3-transition"
    evidence.mkdir(mode=0o700)
    durable_file(evidence / "previous-journal.json", old_raw)
    durable_file(evidence / "successful-rehearsal.json", report_raw)
    provenance = {
        "tag": REVISION, "recovery_manifest_sha256": recovery_manifest,
        "previous_backup": old_journal["backup"],
        "previous_journal_sha256": hashlib.sha256(old_raw).hexdigest(),
        "successful_report_path": str(report_path),
        "successful_report_sha256": hashlib.sha256(report_raw).hexdigest(),
        "staging_suffix": installer.staging_suffix,
    }
    durable_file(evidence / "transition.json", json.dumps(provenance, sort_keys=True).encode())
    sync_directory(evidence)
    sync_directory(installer.backup)
    current_raw, _ = private_json(journal_path)
    if current_raw != old_raw:
        raise ValueError("The original journal changed during the reviewed transition")
    installer.journal["recovery_r3"] = provenance
    common.atomic(journal_path, json.dumps(installer.journal, sort_keys=True).encode())
    sync_directory(canonical_state)


def retained_provenance(journal, recovery_manifest):
    value = journal.get("recovery_r3", {})
    suffix = value.get("staging_suffix", "")
    if (value.get("tag") != REVISION or value.get("recovery_manifest_sha256") != recovery_manifest
            or not re.fullmatch(r"\.notify020-r3-[0-9a-f]{16}", suffix)):
        raise ValueError("Retained attempt does not belong to this exact r3 release")
    backup = Path(journal.get("backup", ""))
    protected_path(backup, directory=True)
    protected_path(backup / "r3-transition", directory=True)
    archived, _ = private_json(backup / "r3-transition/transition.json")
    if json.loads(archived) != value:
        raise ValueError("Retained transition provenance changed")
    for filename, key in (("previous-journal.json", "previous_journal_sha256"),
                          ("successful-rehearsal.json", "successful_report_sha256")):
        raw, _ = private_json(backup / "r3-transition" / filename)
        if hashlib.sha256(raw).hexdigest() != value.get(key):
            raise ValueError("Archived recovery evidence changed")
    return suffix


def container_program(bundle, adapter, mode, database=None):
    if database is not None:
        if mode not in {"database", "migrate"} or not re.fullmatch(
                r"khaneyar_notification_restore_(?:[0-9a-f]{16}|[0-9a-f]{32})", database):
            raise ValueError("Ordinal compatibility is restricted to explicit temporary restore databases")
        adapter += "\n" + OVERLAY
    return r2.container_program(bundle, adapter, mode, database)


def adapted_installers(notification, visual, adapter, recovery_manifest):
    _, Visual = r2.adapted_installers(notification, visual, adapter)

    class Notification(notification.Installer):
        def container(self, mode, *, running=False, database=None, image=False):
            if running and (mode not in {"source", "database"} or database is not None or image):
                raise ValueError("Running API supports read-only live verification only")
            if image and (mode != "image" or database is not None):
                raise ValueError("Offline image supports source verification only")
            code = container_program(self.bundle, adapter, mode, database)
            if image:
                return self.run(["docker", "run", "--rm", "--network", "none", "-i", "--entrypoint", "python",
                                 notification.IMAGE, "-"], data=code, timeout=600).decode().strip()
            args = ("exec", "-T", "api", "python", "-") if running else (
                "run", "--rm", "--no-deps", "--pull", "never", "-T", "--entrypoint", "python", "api", "-")
            return self.compose(*args, data=code, timeout=600).decode().strip()

        def preflight(self):
            common = notification.common
            canonical_state = common.STATE
            journal_path = canonical_state / "journal.json"
            _, retained = private_json(journal_path)
            if retained.get("phase") in {"activated", "completed"}:
                if Path(retained.get("backup", "")).parent != common.BACKUPS:
                    raise ValueError("Retained attempt backup is outside the protected release")
                self.staging_suffix = retained_provenance(retained, recovery_manifest)
                return super().preflight()
            old_raw, old, report_path, report_raw = failed_attempt(journal_path, common.BACKUPS, recovery_manifest)
            self.staging_suffix = ".notify020-r3-" + uuid.uuid4().hex[:16]
            attempts = canonical_state / "r3-attempts"
            if attempts.exists():
                protected_path(attempts, directory=True)
            else:
                attempts.mkdir(mode=0o700)
            pending = Path(tempfile.mkdtemp(prefix="preflight-", dir=attempts))
            # The original preflight sees a genuinely new, private attempt state.
            # It performs every original live baseline and hash check. The failed
            # canonical journal remains in place until exact evidence is archived.
            common.STATE = pending
            try:
                super().preflight()
            finally:
                common.STATE = canonical_state
            transition(self, notification, canonical_state, old_raw, old, report_path, report_raw,
                       recovery_manifest)
            print("Recovery r3: prior failed journal and successful rehearsal archived; fresh attempt checked.", flush=True)

    return Notification, Visual


def verify_bundle(bundle):
    original.no_links(bundle)
    manifest = json.loads((bundle / "validation.json").read_bytes())
    if (manifest.get("tag"), manifest.get("software_version"), manifest.get("management_version"),
            manifest.get("official_archive_sha256"), manifest.get("official_manifest_sha256")) != (
            REVISION, "0.21.0", "0.4.4", PINS, MANIFESTS):
        raise ValueError("Unexpected r3 release contract")
    expected = manifest["files_sha256"] | {"validation.json": original.digest(bundle / "validation.json")}
    actual = {}
    for path in bundle.rglob("*"):
        if path.is_symlink():
            raise ValueError("Linked recovery bundle file")
        if path.is_file():
            actual[path.relative_to(bundle).as_posix()] = original.digest(path)
    if expected != actual:
        raise ValueError("R3 bundle inventory differs")
    for name, pin in PINS.items():
        if original.digest(bundle / "pinned" / name) != pin:
            raise ValueError("Original official archive changed")
    return manifest


def install_official(notification, visual, nb, vb, adapter, recovery_manifest):
    Notification, Visual = adapted_installers(notification, visual, adapter, recovery_manifest)
    if original.needs_notification(visual, vb):
        Notification(nb).apply()
    Visual(vb).apply()


def main():
    if os.geteuid() != 0 or len(sys.argv) != 2:
        raise SystemExit("Run the verified r3 installer as root in VNC")
    os.umask(0o077)
    for tool in ("docker", "systemctl"):
        if not shutil.which(tool):
            raise ValueError("Required installation tool is missing")
    bundle = Path(sys.argv[1]).resolve(strict=True)
    verify_bundle(bundle)
    adapter = (bundle / "design-schema-compatibility-r2.py").read_text(encoding="utf-8")
    with original.acquire_locks():
        releases = {name: original.materialize(bundle / "pinned" / name, target)
                    for name, target in original.TARGETS.items()}
        nb, vb = releases["notification-0.20.0.tgz"], releases["design-0.21.0.tgz"]
        notification = original.load_installer("r3_official_notification", nb, "upgrade-notification.py")
        visual = original.load_installer("r3_official_visual", vb, "upgrade-design.py")
        install_official(notification, visual, nb, vb, adapter, original.digest(bundle / "validation.json"))
        print("RECOVERY COMPLETE r3: PWA 0.21.0 / management web 0.4.4; API/schema and protected identity verified.", flush=True)


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print("Recovery r3 stopped: " + type(error).__name__
              + "; preserve protected backups/logs. No automatic database restore or downgrade.", file=sys.stderr)
        raise SystemExit(1) from None
