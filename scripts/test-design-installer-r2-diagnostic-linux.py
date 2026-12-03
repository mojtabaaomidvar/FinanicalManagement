"""Run diagnostic checks in the exact pinned, offline Linux test image."""
from __future__ import annotations

import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
IMAGE = "sha256:f6906c3114e504fd1a218fcf028d7a0e46851118403a438b63956de6ea7c4331"
REPORT = Path(os.environ.get("LOCALAPPDATA", tempfile.gettempdir())) / "Temp/opencode/design-r2-diagnostic-linux-report.json"
SOURCES = (
    "backend/deploy/diagnose-design-installer-r2.py",
    "backend/deploy/resume-design-0.21.0-r1.py",
    "backend/deploy/resume-design-0.21.0-r2.py",
    "scripts/test-design-installer-r2-diagnostic.py",
)


def digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main() -> int:
    inspected = subprocess.run(["docker", "image", "inspect", IMAGE, "--format", "{{.Id}}"],
                               cwd=ROOT, capture_output=True, text=True, timeout=30, check=False)
    if inspected.returncode or inspected.stdout.strip() != IMAGE:
        raise SystemExit("Pinned Linux test image is unavailable or has a different immutable id")

    temp_root = Path(os.environ.get("LOCALAPPDATA", tempfile.gettempdir())) / "Temp/opencode"
    temp_root.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="design-r2-diagnostic-linux-", dir=temp_root) as temporary:
        stage = Path(temporary) / "source"
        stage.mkdir()
        for relative in SOURCES:
            destination = stage / relative
            destination.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(ROOT / relative, destination)
        command = [
            "docker", "run", "--rm", "--user", "0:0", "--network", "none", "--read-only",
            "--tmpfs", "/tmp:rw,nosuid,nodev,size=512m",
            "--volume", str(stage) + ":/workspace/source:ro",
            "--env", "PYTHONDONTWRITEBYTECODE=1",
            "--entrypoint", "python", IMAGE,
            "/workspace/source/scripts/test-design-installer-r2-diagnostic.py",
        ]
        completed = subprocess.run(command, cwd=ROOT, capture_output=True, text=True,
                                   timeout=300, check=False)

    summary = completed.stderr
    marker = "Ran "
    line = next((value for value in summary.splitlines() if value.startswith(marker) and " tests? in " not in value), "")
    try:
        count = int(line.split()[1])
    except (IndexError, ValueError):
        count = 0
    passed = completed.returncode == 0 and count == 12 and "\nOK\n" in summary
    report = {
        "passed": passed,
        "tests": count,
        "skipped": 0,
        "exit_code": completed.returncode,
        "image_id": IMAGE,
        "python": "3.13.14",
        "platform": "linux",
        "network_disabled": True,
        "source_bind_mount_read_only": True,
        "docker_socket_mounted": False,
        "tested_source_sha256": {name: digest(ROOT / name) for name in SOURCES},
    }
    REPORT.parent.mkdir(parents=True, exist_ok=True)
    REPORT.write_text(json.dumps(report, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    print(summary, end="")
    print(json.dumps(report, indent=2))
    return 0 if passed else 1


if __name__ == "__main__":
    raise SystemExit(main())
