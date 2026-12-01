"""Run unchanged official installers under the same, safely resolved Linux locks."""
from __future__ import annotations

import contextlib
import hashlib
import importlib.util
import json
import os
import shutil
import stat
import sys
import tarfile
import tempfile
from pathlib import Path, PurePosixPath

sys.dont_write_bytecode = True
REVISION = "design-installer-v0.21.0-r1"
PINS = {
    "notification-0.20.0.tgz": "20b80c6fba1fd8f1f75f8a41752576914ffa95f7938bad9bf33f4771a3a4f284",
    "design-0.21.0.tgz": "fbc7a25bdfb003ca6085a11ff7a5fc5fa4678d19392bcc0d951a91066050bc2b",
}
MANIFESTS = {
    "notification-0.20.0.tgz": "c1805c61415e0e77e548cda0119ddbd1f5ee77e5e09e8359f891abeb24f7f7bc",
    "design-0.21.0.tgz": "1f52a4dc33af290fd94854f804d06028972acd9090798410b666d751932538c4",
}
TARGETS = {
    "notification-0.20.0.tgz": Path("/opt/khaneyar/releases/notification-0.20.0"),
    "design-0.21.0.tgz": Path("/opt/khaneyar-management/releases/design-0.21.0"),
}


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def no_links(path):
    if any(item.is_symlink() for item in (path, *path.parents)):
        raise ValueError("Unexpected linked path")


def checked_directory(path, *, sticky_lock=False):
    no_links(path)
    info = path.stat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != 0:
        raise ValueError("Lock parent must be a root-owned directory")
    if info.st_mode & 0o022 and not (sticky_lock and info.st_mode & stat.S_ISVTX):
        raise ValueError("Lock parent is writable without sticky protection")


def release_lock_path(root=Path("/")):
    """Accept only the observed standard alias; never change lock identity."""
    alias, canonical = root / "var/lock", root / "run/lock"
    if alias.is_symlink():
        if alias.readlink() != canonical:
            raise ValueError("Only the exact standard /var/lock -> /run/lock alias is supported")
        checked_directory(canonical, sticky_lock=True)
        for parent in (alias.parent, canonical.parent):
            checked_directory(parent)
        directory = canonical
    else:
        checked_directory(alias, sticky_lock=True)
        directory = alias
    return directory / "khaneyar-release.lock"


@contextlib.contextmanager
def acquire_locks(root=Path("/")):
    import fcntl

    paths = (release_lock_path(root), root / "opt/khaneyar-management/.web-upgrade.lock",
             root / "var/backups/khaneyar/management/.operation.lock")
    with contextlib.ExitStack() as stack:
        for path in paths:
            no_links(path)
            for parent in path.parents:
                checked_directory(parent, sticky_lock=parent in (root / "run/lock", root / "var/lock"))
                if parent == root:
                    break
            descriptor = os.open(path, os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW | os.O_CLOEXEC, 0o600)
            stream = stack.enter_context(os.fdopen(descriptor, "r+b"))
            info = os.fstat(stream.fileno())
            if (not stat.S_ISREG(info.st_mode) or info.st_uid != 0 or info.st_nlink != 1
                    or info.st_mode & 0o022):
                raise ValueError("Unexpected lock file type, ownership, permissions or hard link")
            fcntl.flock(stream.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
            current = path.stat(follow_symlinks=False)
            if (info.st_dev, info.st_ino) != (current.st_dev, current.st_ino):
                raise ValueError("Lock identity changed while acquiring")
        yield


def verify_repair_bundle(bundle):
    no_links(bundle)
    manifest = json.loads((bundle / "validation.json").read_bytes())
    if (manifest.get("tag"), manifest.get("software_version"), manifest.get("management_version"),
            manifest.get("official_archive_sha256")) != (REVISION, "0.21.0", "0.4.4", PINS):
        raise ValueError("Unexpected recovery contract")
    expected = manifest["files_sha256"] | {"validation.json": digest(bundle / "validation.json")}
    actual = {}
    for path in bundle.rglob("*"):
        if path.is_symlink():
            raise ValueError("Linked recovery package file")
        if path.is_file():
            actual[path.relative_to(bundle).as_posix()] = digest(path)
    if actual != expected:
        raise ValueError("Recovery package file inventory differs")
    for name, checksum in PINS.items():
        if digest(bundle / "pinned" / name) != checksum:
            raise ValueError("Original public archive checksum differs")


def archive_members(source):
    items = source.getmembers()
    if len(items) > 2000 or sum(item.size for item in items) > 64 * 1024 * 1024:
        raise ValueError("Unexpected official archive size")
    names = set()
    for item in items:
        path = PurePosixPath(item.name)
        if (not item.isfile() or path.is_absolute() or ".." in path.parts or "\\" in item.name
                or ":" in item.name or item.name in names or path.as_posix() != item.name):
            raise ValueError("Unsafe official archive member")
        names.add(item.name)
    return items


def materialize(archive, target):
    no_links(target)
    if digest(archive) != PINS[archive.name]:
        raise ValueError("Pinned official archive changed")
    with tarfile.open(archive, "r:gz") as source:
        items = archive_members(source)
        metadata = source.extractfile("validation.json").read()
        if hashlib.sha256(metadata).hexdigest() != MANIFESTS[archive.name]:
            raise ValueError("Original official manifest differs")
        manifest = json.loads(metadata)
        expected = manifest["files_sha256"] | {"validation.json": MANIFESTS[archive.name]}
        if {item.name for item in items} != set(expected):
            raise ValueError("Official archive inventory differs")
        for item in items:
            if hashlib.sha256(source.extractfile(item).read()).hexdigest() != expected[item.name]:
                raise ValueError("Official archive member checksum differs")
        if target.exists():
            actual = {}
            for path in target.rglob("*"):
                if path.is_symlink():
                    raise ValueError("Linked retained official release")
                if path.is_file():
                    actual[path.relative_to(target).as_posix()] = digest(path)
            if actual != expected:
                raise ValueError("Retained official release differs; preserved for review")
            return target
        target.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        with tempfile.TemporaryDirectory(prefix=".recovery-extract-", dir=target.parent) as temporary:
            stage = Path(temporary) / "files"
            stage.mkdir(mode=0o700)
            for item in items:
                path = stage / item.name
                path.parent.mkdir(parents=True, exist_ok=True)
                with path.open("xb") as stream:
                    stream.write(source.extractfile(item).read())
                path.chmod(0o644)
            stage.rename(target)
    return target


def load_installer(name, bundle, filename):
    spec = importlib.util.spec_from_file_location(name, bundle / filename)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def needs_notification(visual, visual_bundle):
    for path in (visual.common.PWA, visual.common.PWA / "version.json", visual.PREVIOUS_STATE,
                 visual.PREVIOUS_STATE / "journal.json", visual.common.STATE, visual.common.STATE / "journal.json"):
        no_links(path)
    version_file = visual.common.PWA / "version.json"
    own_journal = visual.common.STATE / "journal.json"
    if not version_file.is_file() and own_journal.is_file():
        retained = json.loads(own_journal.read_bytes())
        if (retained.get("phase"), retained.get("manifest_sha256")) == (
                "activating", digest(visual_bundle / "validation.json")):
            return False
    version = json.loads(version_file.read_bytes()).get("version")
    if version not in {"0.19.0", "0.20.0", "0.21.0"}:
        raise ValueError("Unsupported installed version; no downgrade or replacement attempted")
    previous = visual.PREVIOUS_STATE / "journal.json"
    completed = previous.is_file() and json.loads(previous.read_bytes()).get("phase") == "completed"
    return version == "0.19.0" or version == "0.20.0" and not completed


def install_official(notification, visual, notification_bundle, visual_bundle):
    if needs_notification(visual, visual_bundle):
        print("Recovery: running the unchanged official 0.20.0 prerequisite under the canonical locks...", flush=True)
        notification.Installer(notification_bundle).apply()
    print("Recovery: running the unchanged official 0.21.0 visual installer...", flush=True)
    visual.Installer(visual_bundle).apply()


def main():
    if os.geteuid() != 0 or len(sys.argv) != 2:
        raise SystemExit("Run the verified recovery installer as root in VNC")
    os.umask(0o077)
    for tool in ("docker", "systemctl"):
        if not shutil.which(tool):
            raise ValueError("A required installation tool is unavailable")
    bundle = Path(sys.argv[1]).resolve(strict=True)
    verify_repair_bundle(bundle)
    with acquire_locks():
        originals = {name: materialize(bundle / "pinned" / name, target) for name, target in TARGETS.items()}
        notification = load_installer("recovery_original_notification", originals["notification-0.20.0.tgz"], "upgrade-notification.py")
        visual = load_installer("recovery_original_visual", originals["design-0.21.0.tgz"], "upgrade-design.py")
        install_official(notification, visual, originals["notification-0.20.0.tgz"], originals["design-0.21.0.tgz"])
        print("RECOVERY COMPLETE: original PWA 0.21.0 / management web 0.4.4 installed and checked.", flush=True)


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print("Recovery stopped: " + type(error).__name__ + "; no automatic database restore or downgrade. Preserve the original protected logs.", file=sys.stderr)
        raise SystemExit(1) from None
