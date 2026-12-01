"""Package only the recovery launcher and immutable official release archives."""
from __future__ import annotations

import gzip
import hashlib
import importlib.util
import io
import json
import re
import shutil
import subprocess
import tarfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / ".local-test/design-installer-r1"
ORIGINAL = ROOT.parents[2] / ".local-test/ky-032-release-candidate/source/.local-test/design-release"
TAG = "design-installer-v0.21.0-r1"
ARCHIVE = "design-installer-0.21.0-r1.tgz"
BASE = "4e2e4a2d84d27740268d88472633cfc7d87e826d"
SCOPE = ("backend/deploy/resume-design-0.21.0-r1.py", "scripts/test-design-installer-r1.py",
         "scripts/package-design-installer-r1.py", "scripts/publish-design-installer-r1.py",
         "docs/deployment-design-installer-0.21.0-r1.md")


def sha(value):
    return hashlib.sha256(value).hexdigest()


def load(path):
    return json.loads(path.read_bytes())


def module(name, relative):
    spec = importlib.util.spec_from_file_location(name, ROOT / relative)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


def source_hashes():
    return {name: sha((ROOT / name).read_bytes().replace(b"\r\n", b"\n")) for name in SCOPE}


def bootstrap(checksum):
    helper = module("repair_atomic_bootstrap", "scripts/package-history-compact-release.py")
    helper.TAG, helper.ARCHIVE = TAG, ARCHIVE
    value = helper.bootstrap(checksum).decode()
    return value.replace("history-0.16.1", "design-installer-0.21.0-r1").replace(
        "upgrade-history-compact.py", "resume-design-0.21.0-r1.py").encode()


def main():
    git = lambda *args: subprocess.check_output(["git", *args], cwd=ROOT)
    if git("status", "--porcelain").strip():
        raise ValueError("Use clean committed repair source")
    commit = git("rev-parse", "HEAD").decode().strip()
    subprocess.run(["git", "merge-base", "--is-ancestor", BASE, commit], cwd=ROOT, check=True)
    changed = git("diff", "--name-only", BASE, "HEAD").decode().splitlines()
    allowed = set(SCOPE) | {"docs/design-installer-r1-validation.json"}
    if set(changed) != allowed:
        raise ValueError("Only the declared repair launcher, tests, tools and evidence may change")
    repair = module("repair_pins", "backend/deploy/resume-design-0.21.0-r1.py")
    evidence = load(ROOT / "docs/design-installer-r1-validation.json")
    if not evidence.get("passed") or evidence.get("source_sha256") != source_hashes():
        raise ValueError("Repair verification evidence is incomplete or stale")
    native = load(OUTPUT / "linux-tests.json")
    if not native.get("passed") or [(r["tests"], r["skipped"]) for r in native["results"]] != [(18, 0), (12, 0)]:
        raise ValueError("Actual Linux lock and lifecycle checks are incomplete")
    if sha((OUTPUT / "linux-tests.json").read_bytes()) != evidence["linux_test_report_sha256"]:
        raise ValueError("Recorded Linux evidence differs")
    original_published = load(ORIGINAL / "published.json")
    if not original_published.get("public_download_verified") or original_published["source_commit"] != BASE:
        raise ValueError("Original design release was not independently verified")
    files = {"resume-design-0.21.0-r1.py": (ROOT / SCOPE[0]).read_bytes().replace(b"\r\n", b"\n"),
             "verification.json": (ROOT / "docs/design-installer-r1-validation.json").read_bytes(),
             "release-notes.md": (ROOT / "docs/deployment-design-installer-0.21.0-r1.md").read_bytes()}
    for name, checksum in repair.PINS.items():
        data = (OUTPUT / "pinned" / name).read_bytes()
        if sha(data) != checksum:
            raise ValueError("Immutable original archive differs")
        files["pinned/" + name] = data
    preview = load(ORIGINAL / "test-build.json")
    if preview["source_commit"] != BASE or preview["build_id"] != "KY032-v0.21.0-4e2e4a2d84d2":
        raise ValueError("Original approved preview source differs")
    previews = {}
    for name, meta in preview["files"].items():
        data = (ORIGINAL / name).read_bytes()
        if sha(data) != meta["sha256"] or len(data) != meta["bytes"]:
            raise ValueError("Unchanged owner test artifact differs")
        previews[name] = data
    original_manifest = load(ORIGINAL / "validation.json")
    manifest = {"tag": TAG, "source_commit": commit, "release_role": "installer-only-revision",
        "software_version": "0.21.0", "management_version": "0.4.4", "official_source_commit": BASE,
        "api_source_contract": "0.15.0", "database_revision": "0043_notification_openings",
        "official_archive_sha256": repair.PINS, "official_manifest_sha256": repair.MANIFESTS,
        "pwa_sha256": original_manifest["pwa_sha256"], "web_sha256": original_manifest["web_sha256"],
        "files_sha256": {name: sha(data) for name, data in files.items()},
        "runtime_bytes_unchanged": True, "approved_preview_build": preview["build_id"],
        "contains_credentials": False, "contains_real_data": False, "installed_on_server": False,
        "lock_fix": "Only /var/lock -> /run/lock is recognized; same inode and flock, root-owned regular lock files, no unknown links."}
    metadata = (json.dumps(manifest, indent=2, sort_keys=True) + "\n").encode()
    files["validation.json"] = metadata
    private = module("repair_private_scan", "scripts/package-management-analytics.py").secret_values()
    for name, data in (files | previews).items():
        if name.endswith(".py"):
            compile(data, name, "exec")
        if any(value in data for value in private) or re.search(
                rb"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{40,}", data):
            raise ValueError("Private material detected")
    content = io.BytesIO()
    with gzip.GzipFile(fileobj=content, mode="wb", mtime=0) as compressed, tarfile.open(fileobj=compressed, mode="w") as archive:
        for name, data in sorted(files.items()):
            item = tarfile.TarInfo(name)
            item.size, item.mode, item.mtime = len(data), 0o644, 0
            archive.addfile(item, io.BytesIO(data))
    data = content.getvalue()
    assets = {ARCHIVE: data, "validation.json": metadata, "install.sh": bootstrap(sha(data)), **previews,
              "test-build.json": (ORIGINAL / "test-build.json").read_bytes(), "verification.json": files["verification.json"]}
    assets["SHA256SUMS"] = "".join(sha(value) + "  " + name + "\n" for name, value in assets.items()).encode()
    if (OUTPUT / "published.json").exists() and any((OUTPUT / name).read_bytes() != value for name, value in assets.items()):
        raise ValueError("Published revision bytes are immutable")
    for name, value in assets.items():
        (OUTPUT / name).write_bytes(value)
    bash = str(Path(shutil.which("git")).resolve().parent.parent / "bin/bash.exe")
    subprocess.run([bash, "-n", str(OUTPUT / "install.sh")], check=True)
    commands = ["curl -4fL --proto '=https' --proto-redir '=https' https://github.com/mojtabaaomidvar/FinanicalManagement/releases/download/" + TAG + "/install.sh -o /root/ky021r1.sh",
                "echo '" + sha(assets["install.sh"]) + "  /root/ky021r1.sh' | sha256sum -c - && bash /root/ky021r1.sh"]
    if any(len(command) > 400 for command in commands):
        raise ValueError("VNC command exceeds limit")
    (OUTPUT / "install-commands.txt").write_text("\n\n".join(commands) + "\n", encoding="utf-8")
    print(json.dumps({"tag": TAG, "source_commit": commit, "files": len(files), "archive_sha256": sha(data),
        "archive_bytes": len(data), "installer_sha256": sha(assets["install.sh"]), "command_lengths": list(map(len, commands)),
        "unchanged_preview_build": preview["build_id"], "private_scan": "passed"}, indent=2))


if __name__ == "__main__":
    main()
