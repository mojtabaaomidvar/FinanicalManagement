"""Run report selection and inherited native lock/preflight suites in offline Linux."""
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
OUTPUT = ROOT / ".local-test/design-installer-r4"
SUITES = ("scripts/test-design-installer-r1.py", "scripts/test-design-installer-r2-flow.py",
          "scripts/test-design-installer-r4.py")
SOURCES = ("backend/deploy/resume-design-0.21.0-r1.py", "backend/deploy/resume-design-0.21.0-r2.py",
           "backend/deploy/resume-design-0.21.0-r3.py", "backend/deploy/resume-design-0.21.0-r4.py",
           "backend/deploy/design-schema-compatibility-r2.py", "scripts/test-design-installer-r3.py", *SUITES)


def inner():
    with tempfile.TemporaryDirectory(prefix="r4-linux-") as temporary:
        source = Path("/workspace/source")
        project = Path(temporary) / "source"
        shutil.copytree(source / "backend/deploy", project / "backend/deploy")
        shutil.copytree(source / "scripts", project / "scripts")
        pins = project / ".local-test/design-installer-r1/pinned"
        shutil.copytree(Path("/workspace/pinned"), pins)
        os.environ["DESIGN_R1_PINNED"] = str(pins)
        suite = unittest.TestSuite()
        for number, relative in enumerate(SUITES):
            spec = importlib.util.spec_from_file_location("r4_linux_suite_" + str(number), project / relative)
            module = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(module)
            suite.addTests(unittest.defaultTestLoader.loadTestsFromModule(module))
        stream = io.StringIO()
        with contextlib.redirect_stdout(sys.stderr):
            result = unittest.TextTestRunner(stream=stream, verbosity=2).run(suite)
        print(stream.getvalue(), file=sys.stderr)
        report = {"passed": result.wasSuccessful() and not result.skipped, "tests": result.testsRun,
                  "skipped": len(result.skipped), "errors": len(result.errors), "failures": len(result.failures),
                  "network_disabled": True, "no_docker_socket": True, "read_only_source": True,
                  "source_sha256": {name: hashlib.sha256((source / name).read_bytes()).hexdigest() for name in SOURCES}}
        print(json.dumps(report, sort_keys=True))
        return 0 if report["passed"] else 1


def main():
    if os.environ.get("R4_LINUX_INNER") == "1":
        return inner()
    pins = ROOT.parents[2] / ".local-test/ky-032-installer-r1/source/.local-test/design-installer-r1/pinned"
    args = ["docker", "run", "--rm", "--user", "0:0", "--network", "none", "--read-only",
            "--tmpfs", "/tmp:rw,nosuid,nodev,size=2g", "--volume", str(ROOT) + ":/workspace/source:ro",
            "--volume", str(pins) + ":/workspace/pinned:ro", "--env", "R4_LINUX_INNER=1",
            "--env", "PYTHONDONTWRITEBYTECODE=1", "--entrypoint", "python", IMAGE,
            "/workspace/source/scripts/test-design-installer-r4-linux.py"]
    result = subprocess.run(args, capture_output=True, timeout=120, check=False)
    OUTPUT.mkdir(parents=True, exist_ok=True)
    (OUTPUT / "linux-tests.log").write_bytes(result.stdout + b"\nSTDERR\n" + result.stderr)
    try:
        report = json.loads(result.stdout.decode().strip().splitlines()[-1])
    except (ValueError, IndexError):
        print(result.stderr.decode("utf-8", "replace")[-12000:])
        return 1
    report |= {"image_id": IMAGE, "exit_code": result.returncode}
    (OUTPUT / "linux-tests.json").write_text(json.dumps(report, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    print(json.dumps(report, indent=2))
    if result.returncode:
        print(result.stderr.decode("utf-8", "replace")[-16000:])
    return 0 if result.returncode == 0 and report.get("passed") else 1


if __name__ == "__main__":
    raise SystemExit(main())
