"""Run actual POSIX locks and installer-flow suites in a pinned, offline Linux image."""
from __future__ import annotations

import contextlib
import hashlib
import importlib.util
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
IMAGE = "sha256:f6906c3114e504fd1a218fcf028d7a0e46851118403a438b63956de6ea7c4331"
OUTPUT = ROOT / ".local-test/design-installer-r2"
TEST_FILES = (
    "scripts/test-design-installer-r1.py",
    "scripts/test-design-installer-r2-flow.py",
)
SOURCE_FILES = (
    "backend/deploy/resume-design-0.21.0-r1.py",
    "backend/deploy/resume-design-0.21.0-r2.py",
    "backend/deploy/design-schema-compatibility-r2.py",
    *TEST_FILES,
)


def digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def import_file(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def inner_run() -> int:
    source = Path("/workspace/source")
    image_stage = Path(tempfile.mkdtemp(prefix="design-r2-linux-") )
    try:
        project = image_stage / "source"
        project.mkdir()
        shutil.copytree(source / "backend/deploy", project / "backend/deploy")
        for relative in TEST_FILES:
            target = project / relative
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(source / relative, target)
        pinned = Path("/workspace/r1/pinned")
        staged_pins = project / ".local-test/design-installer-r1/pinned"
        staged_pins.mkdir(parents=True)
        for name in ("notification-0.20.0.tgz", "design-0.21.0.tgz"):
            shutil.copyfile(pinned / name, staged_pins / name)
        os.environ["DESIGN_R1_PINNED"] = str(pinned)

        suite = unittest.TestSuite()
        for index, relative in enumerate(TEST_FILES):
            module = import_file("r2_linux_tests_" + str(index), project / relative)
            suite.addTests(unittest.defaultTestLoader.loadTestsFromModule(module))
        result_stream = io.StringIO()
        with contextlib.redirect_stdout(sys.stderr):
            result = unittest.TextTestRunner(stream=result_stream, verbosity=2).run(suite)
        print(result_stream.getvalue(), file=sys.stderr, end="")
        report = {
            "passed": result.wasSuccessful() and not result.skipped,
            "tests": result.testsRun,
            "skipped": len(result.skipped),
            "failures": len(result.failures),
            "errors": len(result.errors),
            "python": sys.version.split()[0],
            "platform": sys.platform,
            "network_disabled": True,
            "project_bind_mount_read_only": True,
            "no_docker_socket": True,
            "tested_source_sha256": {name: digest(source / name) for name in SOURCE_FILES},
            "suites": [Path(relative).name for relative in TEST_FILES],
        }
        print(json.dumps(report, sort_keys=True))
        return 0 if report["passed"] else 1
    finally:
        shutil.rmtree(image_stage)


def host_run() -> int:
    if not (ROOT / "backend/deploy/resume-design-0.21.0-r2.py").is_file():
        raise SystemExit("Run from the reviewed r2 worktree")
    inspected = subprocess.run(
        ["docker", "image", "inspect", IMAGE, "--format", "{{.Id}}"],
        cwd=ROOT, text=True, capture_output=True, timeout=30, check=True,
    ).stdout.strip()
    if inspected != IMAGE:
        raise SystemExit("Pinned Linux test image id differs")
    pinned = ROOT.parents[2] / ".local-test/ky-032-installer-r1/source/.local-test/design-installer-r1/pinned"
    for name, expected in (
        ("notification-0.20.0.tgz", "20b80c6fba1fd8f1f75f8a41752576914ffa95f7938bad9bf33f4771a3a4f284"),
        ("design-0.21.0.tgz", "fbc7a25bdfb003ca6085a11ff7a5fc5fa4678d19392bcc0d951a91066050bc2b"),
    ):
        if digest(pinned / name) != expected:
            raise SystemExit("Pinned original release archive differs")
    temp_root = Path(os.environ.get("LOCALAPPDATA", tempfile.gettempdir())) / "Temp/opencode"
    temp_root.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="design-r2-linux-input-", dir=temp_root) as temporary:
        stage = Path(temporary) / "source"
        stage.mkdir()
        shutil.copytree(ROOT / "backend/deploy", stage / "backend/deploy")
        for relative in (*TEST_FILES, "scripts/test-design-installer-r2-linux.py"):
            target = stage / relative
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(ROOT / relative, target)
        command = [
            "docker", "run", "--rm", "--user", "0:0", "--network", "none", "--read-only",
            "--tmpfs", "/tmp:rw,nosuid,nodev,size=512m",
            "--volume", str(stage) + ":/workspace/source:ro",
            "--volume", str(pinned) + ":/workspace/r1/pinned:ro",
            "--env", "R2_LINUX_TEST_INNER=1",
            "--entrypoint", "python", IMAGE,
            "/workspace/source/scripts/test-design-installer-r2-linux.py",
        ]
        completed = subprocess.run(command, cwd=ROOT, text=True, capture_output=True, timeout=600, check=False)
    OUTPUT.mkdir(parents=True, exist_ok=True)
    (OUTPUT / "linux-tests.log").write_text(
        "STDOUT\n" + completed.stdout + "\nSTDERR\n" + completed.stderr, encoding="utf-8")
    try:
        report = json.loads(completed.stdout.strip().splitlines()[-1])
    except (IndexError, json.JSONDecodeError):
        report = {"passed": False, "exit_code": completed.returncode, "output_parse_failed": True}
    report.update({"image_id": IMAGE, "exit_code": completed.returncode,
                   "environment": "Disposable Linux container; no network, no Docker socket, read-only source/pin mounts; temporary worktree and actual Linux flock tests."})
    (OUTPUT / "linux-tests.json").write_text(json.dumps(report, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    print(json.dumps(report, indent=2))
    return 0 if completed.returncode == 0 and report.get("passed") else 1


if __name__ == "__main__":
    if os.environ.get("R2_LINUX_TEST_INNER") == "1":
        raise SystemExit(inner_run())
    raise SystemExit(host_run())
