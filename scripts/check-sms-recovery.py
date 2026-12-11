"""Bind offline Linux regressions and exact original archive checks to clean source."""
from __future__ import annotations

import hashlib
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / ".local-test/sms-recovery"
IMAGE = "ghcr.io/usestrix/strix-sandbox:1.3.0"


def module(name, filename):
    spec = importlib.util.spec_from_file_location(name, ROOT / filename)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


def digest(data):
    return hashlib.sha256(data).hexdigest()


def main():
    if len(sys.argv) != 2:
        raise ValueError("Pass the local unchanged published sms-0.28.0.tgz")
    if subprocess.check_output(["git", "status", "--porcelain"], cwd=ROOT).strip():
        raise ValueError("Commit the reviewed recovery before source-bound verification")
    commit = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT).decode().strip()
    pack = module("sms_recovery_check_package", "scripts/package-sms-recovery.py")
    subprocess.run(["git", "merge-base", "--is-ancestor", pack.BASE, commit], cwd=ROOT, check=True)
    if subprocess.check_output(["git", "diff", "--name-only", pack.BASE, "HEAD", "--", "src", "public",
            "android", "site", "backend/app", "backend/alembic", "backend/pyproject.toml", "package.json",
            "package-lock.json"], cwd=ROOT).strip():
        raise ValueError("Recovery must preserve application, platform, API, schema and dependency source")
    official = Path(sys.argv[1]).resolve(strict=True)
    if official.name != "sms-0.28.0.tgz" or digest(official.read_bytes()) != pack.ORIGINAL_SHA:
        raise ValueError("Exact published PWA 0.28.0 archive required")
    recovery = module("sms_recovery_check_helper", "backend/deploy/resume-sms-0.28.0-r1.py")
    recovery.locks.PINS, recovery.locks.MANIFESTS = recovery.PINS, recovery.MANIFESTS
    with tempfile.TemporaryDirectory(prefix="ky037-official-", dir=os.environ.get("TEMP")) as folder:
        target = Path(folder) / "official"
        recovery.locks.materialize(official, target)
        manifest = json.loads((target / "validation.json").read_bytes())
        if manifest.get("source_commit") != pack.BASE:
            raise ValueError("Original application source differs")
        unchanged = (ROOT / "backend/deploy/upgrade-sms-auto.py").read_bytes().replace(b"\r\n", b"\n")
        if (target / "upgrade-sms-auto.py").read_bytes() != unchanged:
            raise ValueError("The original installer must remain byte-identical")
        recovery.locks.materialize(official, target)
        (target / "upgrade-sms-auto.py").write_bytes(b"synthetic operator edit")
        try:
            recovery.locks.materialize(official, target)
        except ValueError:
            pass
        else:
            raise ValueError("Changed retained original files must fail closed")
    image = subprocess.check_output(["docker", "image", "inspect", "--format", "{{.Id}}", IMAGE]).decode().strip()
    program = r'''
import importlib.util,json,sys,unittest
sys.dont_write_bytecode=True
spec=importlib.util.spec_from_file_location('suite','scripts/test-sms-recovery.py')
suite=importlib.util.module_from_spec(spec);spec.loader.exec_module(suite)
result=unittest.TextTestRunner(verbosity=2).run(unittest.defaultTestLoader.loadTestsFromModule(suite))
print('RECOVERY_RESULT:'+json.dumps({'tests':result.testsRun,'failures':len(result.failures),'errors':len(result.errors),'skipped':len(result.skipped),'passed':result.wasSuccessful()}))
sys.exit(0 if result.wasSuccessful() else 1)
'''
    command = ["docker", "run", "--rm", "--user", "0:0", "--network", "none", "--read-only", "--tmpfs", "/tmp",
               "--mount", "type=bind,source=" + str(ROOT) + ",target=/workspace/repo/project/source,readonly",
               "--workdir", "/workspace/repo/project/source", "--entrypoint", "python", image, "-B", "-c", program]
    run = subprocess.run(command, capture_output=True, timeout=180, cwd=ROOT)
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "installer-linux.log").write_bytes(run.stdout + run.stderr)
    if run.returncode:
        raise RuntimeError("Linux recovery regression failed; see installer-linux.log")
    summary = next(line.split(":", 1)[1] for line in run.stdout.decode().splitlines() if line.startswith("RECOVERY_RESULT:"))
    tests = json.loads(summary)
    if not tests["passed"] or tests["tests"] < 21 or any(tests[key] for key in ("failures", "errors", "skipped")):
        raise ValueError("Complete passing Linux recovery suite required")
    sources = {name: digest((ROOT / "backend/deploy" / name).read_bytes().replace(b"\r\n", b"\n"))
               for name in ("resume-sms-0.28.0-r1.py", "resume-design-0.21.0-r1.py")}
    result = {"source_commit": commit, "passed": True, "linux": tests, "linux_image_id": image,
              "recovery_source_sha256": sources, "original_archive_sha256": pack.ORIGINAL_SHA,
              "original_manifest_sha256": pack.MANIFEST_SHA, "application_source_commit": pack.BASE,
              "original_archive_files_verified": len(manifest["files_sha256"]) + 1,
              "original_pwa_files_verified": len(manifest["pwa_sha256"]),
              "retained_original_change_rejected": True, "producer_receipt": "actual 0.27 lifecycle with disposable fixtures",
              "production_writes": 0, "receipt_edits": False, "database_migration_executed": False,
              "limits": "Synthetic Docker/systemd/HTTPS/identity doubles; no production receipt or private database read by this runner; physical APK feedback pending"}
    (OUT / "verification.json").write_text(json.dumps(result, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
