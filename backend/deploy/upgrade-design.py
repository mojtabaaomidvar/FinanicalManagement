"""Install the visual release using the published notification prerequisite and web lifecycle."""
from __future__ import annotations

import contextlib
import importlib.util
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("design_web_lifecycle", HERE / "upgrade-history.py")
history = importlib.util.module_from_spec(spec)
spec.loader.exec_module(history)
common = history.common
VERSION = history.PWA_VERSION = "0.21.0"
MANAGEMENT_VERSION = history.MANAGEMENT_VERSION = "0.4.4"
REVISION = "0043_notification_openings"
BASELINE_COMMIT = "da6b8b6d2b12294992a7b5182182484dc9f4b0db"
BASELINE_MANIFEST = "c1805c61415e0e77e548cda0119ddbd1f5ee77e5e09e8359f891abeb24f7f7bc"
PREREQUISITE_SHA = "47e7112f5bdab61472ea1f6ccea48b664894f3ddd9f0a1fdc324c9084fa3538d"
PREVIOUS_STATE = Path("/var/lib/khaneyar/releases/notification-0.20.0")
IDENTITY_STATE = Path("/var/lib/khaneyar-management")
common.STATE = Path("/var/lib/khaneyar/releases/design-" + VERSION)
common.BACKUPS = Path("/var/backups/khaneyar/design-" + VERSION)


class Installer(history.Installer):
    def paths(self, kind):
        live = self.locations()[kind]
        return live, live.with_name(live.name + ".design021-next"), live.with_name(live.name + ".design021-before")

    def verify_runtime(self):
        self.check = "read-only API 0.15.0 source and schema 0043 verification"
        helper = (self.bundle / "notification-container.py").read_text(encoding="utf-8")
        helper = helper.split('\nif __name__ == "__main__":', 1)[0]
        for mode, expected in (("source", "NEW"), ("database", REVISION)):
            code = helper + "\ntry:\n main(" + repr(mode) + ",json.loads(" + repr(json.dumps(
                self.manifest["container"])) + "))\nexcept Exception:\n raise SystemExit('Design runtime verification failed; private diagnostics withheld.') from None\n"
            result = self.compose("exec", "-T", "api", "python", "-", data=code.encode(), timeout=120).decode().strip()
            if result != expected:
                raise ValueError("Installed API source/schema differs; no design migration is permitted")

    def preflight(self):
        self.check = "exact design release contract and complete incoming hashes"
        m = self.manifest
        if (m.get("tag"), m.get("software_version"), m.get("management_version"),
                m.get("baseline_tag"), m.get("baseline_commit"), m.get("baseline_manifest_sha256"),
                m.get("database_revision"), m.get("database_migration_required"), m.get("deployment_scope")) != (
                "v" + VERSION, VERSION, MANAGEMENT_VERSION, "v0.20.0", BASELINE_COMMIT, BASELINE_MANIFEST,
                REVISION, False, "pwa-and-management-web-only"):
            raise ValueError("Unexpected design release contract")
        manifest_hash = common.digest(self.bundle / "validation.json")
        common.verify_tree(self.bundle, m["files_sha256"] | {"validation.json": manifest_hash})
        for path in (common.BASE, common.DEPLOY, common.CONFIG, common.PWA, common.STATE, common.BACKUPS,
                     common.BASE / "source", common.BASE / "web", common.DEPLOY / ".env",
                     common.DEPLOY / "docker-compose.release.json", common.DEPLOY / "management/runtime.json",
                     PREVIOUS_STATE, PREVIOUS_STATE / "journal.json"):
            if any(item.is_symlink() for item in (path, *path.parents)):
                raise ValueError("Linked installation path")
        self.cfg = json.loads(common.CONFIG.read_text())
        self.state_dir = Path(self.cfg.get("state_dir", ""))
        if (self.cfg.get("mode"), self.cfg.get("origin"), self.cfg.get("web_root"), self.state_dir) != (
                "production", "https://supp.khaanehyar.ir", str(common.BASE / "web"), IDENTITY_STATE):
            raise ValueError("Unexpected management configuration")
        if any(item.is_symlink() for item in (self.state_dir, *self.state_dir.parents)):
            raise ValueError("Linked private identity path")
        previous = json.loads((PREVIOUS_STATE / "journal.json").read_text())
        if (previous.get("phase"), previous.get("manifest_sha256"), previous.get("pwa_sha256")) != (
                "completed", BASELINE_MANIFEST, m["baseline_pwa_sha256"]):
            raise ValueError("A completed exact 0.20.0 prerequisite is required")
        self.verify_runtime()
        self.system("is-active")
        common.verify_tree(common.BASE / "source", m["management_source_sha256"], cache=True)
        common.STATE.mkdir(parents=True, exist_ok=True, mode=0o700)
        journal = common.STATE / "journal.json"
        if journal.is_symlink():
            raise ValueError("Linked retained journal")
        if journal.exists():
            self.journal = json.loads(journal.read_text())
            self.backup = Path(self.journal.get("backup", ""))
            if (self.journal.get("manifest_sha256") != manifest_hash
                    or self.journal.get("phase") not in {"preparing", "prepared", "activating", "completed"}
                    or self.backup.parent != common.BACKUPS or not self.backup.is_dir() or self.backup.is_symlink()):
                raise ValueError("Unexpected retained installation journal")
            if self.protected() != self.journal["protected"]:
                raise ValueError("Private settings or management identity changed")
            return
        common.verify_tree(common.PWA, m["baseline_pwa_sha256"])
        actual = common.tree(common.BASE / "web")
        if (any(actual.get(name) != digest for name, digest in m["baseline_web_sha256"].items())
                or any(not name.startswith("assets/") for name in actual.keys() - m["baseline_web_sha256"].keys())):
            raise ValueError("Installed management differs from 0.4.3")
        if actual != previous.get("management_web_sha256"):
            raise ValueError("Management inventory differs from completed prerequisite")
        for kind in self.locations():
            for path in self.paths(kind)[1:]:
                if path.exists() or path.is_symlink():
                    raise ValueError("Existing stage or previous tree preserved for review")
        incoming = m["web_sha256"].copy()
        for name, digest in actual.items():
            if name.startswith("assets/"):
                if name in incoming and incoming[name] != digest:
                    raise ValueError("Conflicting retained management asset")
                incoming[name] = digest
        common.BACKUPS.mkdir(parents=True, exist_ok=True, mode=0o700)
        self.backup = Path(tempfile.mkdtemp(prefix="before-", dir=common.BACKUPS))
        self.save(manifest_sha256=manifest_hash, backup=str(self.backup), protected=self.protected(),
                  old_pwa=m["baseline_pwa_sha256"], old_web=actual,
                  new_pwa=m["pwa_sha256"], new_web=incoming, phase="preparing")

    def apply(self):
        self.preflight()
        self.log = (self.backup / "install.log").open("ab", buffering=0)
        try:
            if self.journal["phase"] in {"preparing", "prepared"}:
                self.check = "protected backups and web staging"
                self.stage()
                if self.protected() != self.journal["protected"]:
                    raise ValueError("Protected state changed while staging")
                self.save(phase="activating")
            self.check = "resumable PWA and management web activation"
            for kind in self.locations():
                self.swap(kind)
            self.check = "public versions, hashes, API/schema and protected identity"
            self.probe()
            self.save(phase="completed")
            print("UPGRADE COMPLETE: KhanehYar PWA " + VERSION + "; management web " + MANAGEMENT_VERSION
                  + "; API source 0.15.0 / " + REVISION + " preserved.", flush=True)
            print("Protected backup/log: " + str(self.backup), flush=True)
        except BaseException:
            self.log.write(("STOPPED: " + self.check + "\n").encode())
            print("Stopped during: " + self.check + ". Backups retained; rerun this same verified installer."
                  " No database restore or downgrade attempted.", flush=True)
            print("Protected backup/log: " + str(self.backup), flush=True)
            raise
        finally:
            self.log.close()


def prerequisite(bundle):
    """The original signed-by-hash release handles its own locks, backup and migration."""
    common.verify_tree(bundle, json.loads((bundle / "validation.json").read_bytes())["files_sha256"]
                       | {"validation.json": common.digest(bundle / "validation.json")})
    script = bundle / "prerequisite/install-notification.sh"
    if common.digest(script) != PREREQUISITE_SHA:
        raise ValueError("Published prerequisite installer bytes differ")
    for path in (common.PWA, common.PWA / "version.json", PREVIOUS_STATE, PREVIOUS_STATE / "journal.json",
                 common.STATE, common.STATE / "journal.json"):
        if any(item.is_symlink() for item in (path, *path.parents)):
            raise ValueError("Linked prerequisite path")
    # A crash between the two atomic renames temporarily leaves no live tree.
    # Only this exact release's activating journal can enter the resume path.
    own_journal = common.STATE / "journal.json"
    if not (common.PWA / "version.json").is_file() and own_journal.is_file():
        retained = json.loads(own_journal.read_bytes())
        if (retained.get("phase"), retained.get("manifest_sha256")) == (
                "activating", common.digest(bundle / "validation.json")):
            return
    version = json.loads((common.PWA / "version.json").read_bytes()).get("version")
    if version not in {"0.19.0", "0.20.0", VERSION}:
        raise ValueError("Unsupported installed PWA; existing installation preserved")
    previous = PREVIOUS_STATE / "journal.json"
    completed = previous.is_file() and json.loads(previous.read_bytes()).get("phase") == "completed"
    if version == "0.19.0" or version == "0.20.0" and not completed:
        print("Installing the exact published 0.20.0 prerequisite before the visual-only step...", flush=True)
        subprocess.run(["bash", str(script)], check=True)


def main():
    import fcntl

    if os.geteuid() != 0 or len(sys.argv) != 2:
        raise SystemExit("Run as root in VNC: python3 upgrade-design.py EXTRACTED_BUNDLE")
    os.umask(0o077)
    for name in ("docker", "systemctl", "bash"):
        if not shutil.which(name):
            raise ValueError("Required tool missing: " + name)
    bundle = Path(sys.argv[1]).resolve(strict=True)
    prerequisite(bundle)
    with contextlib.ExitStack() as stack:
        for path in (Path("/var/lock/khaneyar-release.lock"), common.BASE / ".web-upgrade.lock",
                     Path("/var/backups/khaneyar/management/.operation.lock")):
            if any(item.is_symlink() for item in (path, *path.parents)):
                raise ValueError("Linked installation lock")
            stream = stack.enter_context(path.open("a"))
            fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
        Installer(bundle).apply()


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print("Design upgrade stopped: " + type(error).__name__ + "; protected state retained; inspect the log.", file=sys.stderr)
        raise SystemExit(1) from None
