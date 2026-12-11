"""Package a distinct installer correction around the unchanged published SMS archive."""
from __future__ import annotations

import gzip
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import re
import subprocess
import sys
import tarfile

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / ".local-test/sms-recovery"
TAG = "sms-installer-v0.28.0-r1"
ARCHIVE = "sms-recovery-0.28.0-r1.tgz"
ORIGINAL_SHA = "6cfe53a57494459b7eb0f1801e63b0aaaa4916c3c611ba1aaeeda2ed25adf691"
MANIFEST_SHA = "3729d0dc5b2701b4183f25a29cbfff9be59943756a01ccd500607a9de5c60ffb"
BASE = "1aa1d6b3eaaabdeb3447f49073039e3eeb56bb7a"


def sha(data):
    return hashlib.sha256(data).hexdigest()


def module(name, filename):
    spec = importlib.util.spec_from_file_location(name, ROOT / filename)
    result = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(result)
    return result


def bootstrap(checksum):
    helper = module("sms_recovery_bootstrap", "scripts/package-history-release.py")
    helper.TAG, helper.ARCHIVE = TAG, ARCHIVE
    return helper.bootstrap(checksum).replace(b"history-0.15.1", b"sms-recovery-0.28.0-r1").replace(
        b"upgrade-history.py", b"resume-sms-0.28.0-r1.py")


def package(official, commit):
    raw = official.read_bytes()
    if sha(raw) != ORIGINAL_SHA:
        raise ValueError("The immutable published 0.28.0 archive differs")
    with tarfile.open(fileobj=io.BytesIO(raw), mode="r:gz") as archive:
        metadata = archive.extractfile("validation.json").read()
    if sha(metadata) != MANIFEST_SHA or json.loads(metadata).get("source_commit") != BASE:
        raise ValueError("The immutable published 0.28.0 manifest differs")
    checks = json.loads((OUT / "verification.json").read_bytes())
    if checks.get("passed") is not True or checks.get("source_commit") != commit:
        raise ValueError("Passing source-bound recovery verification required")
    files = {name: (ROOT / "backend/deploy" / name).read_bytes().replace(b"\r\n", b"\n")
             for name in ("resume-sms-0.28.0-r1.py", "resume-design-0.21.0-r1.py")}
    if checks.get("recovery_source_sha256") != {name: sha(data) for name, data in files.items()}:
        raise ValueError("Tested recovery helpers differ")
    for name, data in files.items():
        compile(data, name, "exec")
    files |= {"pinned/sms-0.28.0.tgz": raw, "verification.json": (OUT / "verification.json").read_bytes()}
    manifest = {"tag": TAG, "source_commit": commit, "software_version": "0.28.0", "management_version": "0.4.4",
        "official_archive_sha256": {"sms-0.28.0.tgz": ORIGINAL_SHA}, "official_manifest_sha256": MANIFEST_SHA,
        "files_sha256": {name: sha(data) for name, data in files.items()}, "database_migration_required": False,
        "deployment_scope": "installer-recovery-only; original-pwa-0.28.0", "receipt_edits": False,
        "contains_credentials": False, "contains_real_data": False, "installed_on_server": False}
    metadata = (json.dumps(manifest, indent=2, sort_keys=True) + "\n").encode()
    files["validation.json"] = metadata
    for name, data in files.items():
        if re.search(rb"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{40,}", data):
            raise ValueError("Private material in recovery package")
    stream = io.BytesIO()
    with gzip.GzipFile(fileobj=stream, mode="wb", mtime=0) as compressed, tarfile.open(fileobj=compressed, mode="w") as archive:
        for name, data in sorted(files.items()):
            entry = tarfile.TarInfo(name)
            entry.size, entry.mode, entry.mtime = len(data), 0o644, 0
            archive.addfile(entry, io.BytesIO(data))
    packed = stream.getvalue()
    assets = {ARCHIVE: packed, "validation.json": metadata, "verification.json": files["verification.json"],
              "install.sh": bootstrap(sha(packed))}
    assets["SHA256SUMS"] = "".join(sha(data) + "  " + name + "\n" for name, data in assets.items()).encode()
    for name, data in assets.items():
        path = OUT / name
        if path.exists() and path.read_bytes() != data:
            raise ValueError("Existing recovery output differs; preserved")
        path.write_bytes(data)
    commands = [
        "curl -4fL --proto '=https' --proto-redir '=https' https://github.com/mojtabaaomidvar/FinanicalManagement/releases/download/"
        + TAG + "/install.sh -o /root/sms-028-r1.sh",
        "echo '" + sha(assets["install.sh"]) + "  /root/sms-028-r1.sh' | sha256sum -c - && bash /root/sms-028-r1.sh",
    ]
    if any(len(command) > 400 for command in commands):
        raise ValueError("Complete VNC command exceeds 400 characters")
    (OUT / "install-commands.txt").write_text("\n\n".join(commands) + "\n", encoding="utf-8")
    print(json.dumps({"tag": TAG, "source_commit": commit, "asset_sha256": {n: sha(d) for n, d in assets.items()},
                      "vnc_command_lengths": list(map(len, commands)),
                      "published": False, "production_installation": False}, indent=2))


def main():
    if len(sys.argv) != 2:
        raise ValueError("Pass the local immutable published sms-0.28.0.tgz")
    if subprocess.check_output(["git", "status", "--porcelain"], cwd=ROOT).strip():
        raise ValueError("Clean committed recovery source required")
    commit = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT).decode().strip()
    subprocess.run(["git", "merge-base", "--is-ancestor", BASE, commit], cwd=ROOT, check=True)
    if subprocess.check_output(["git", "diff", "--name-only", BASE, "HEAD", "--", "src", "public", "android", "site",
            "backend/app", "backend/alembic", "backend/pyproject.toml", "package.json", "package-lock.json"], cwd=ROOT).strip():
        raise ValueError("Recovery cannot change application, platform, API or dependency source")
    package(Path(sys.argv[1]), commit)


if __name__ == "__main__":
    main()
