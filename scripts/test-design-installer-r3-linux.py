"""Run r3 transition tests and inherited native lock/flow tests in offline Linux."""
import importlib.util
import json
import os
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("r3_linux_shared_runner", ROOT / "scripts/test-design-installer-r2-linux.py")
shared = importlib.util.module_from_spec(spec)
spec.loader.exec_module(shared)
shared.TEST_FILES += ("scripts/test-design-installer-r3.py",)
shared.SOURCE_FILES += ("backend/deploy/resume-design-0.21.0-r3.py", "scripts/test-design-installer-r3.py")
OUTPUT = ROOT / ".local-test/design-installer-r3"


def main():
    if os.environ.get("R3_LINUX_INNER") == "1":
        return shared.inner_run()
    pinned = ROOT.parents[2] / ".local-test/ky-032-installer-r1/source/.local-test/design-installer-r1/pinned"
    args = ["docker", "run", "--rm", "--user", "0:0", "--network", "none", "--read-only",
            "--tmpfs", "/tmp:rw,nosuid,nodev,size=2g", "--volume", str(ROOT) + ":/workspace/source:ro",
            "--volume", str(pinned) + ":/workspace/r1/pinned:ro", "--env", "R3_LINUX_INNER=1",
            "--env", "PYTHONDONTWRITEBYTECODE=1", "--entrypoint", "python", shared.IMAGE,
            "/workspace/source/scripts/test-design-installer-r3-linux.py"]
    result = subprocess.run(args, capture_output=True, timeout=120, check=False)
    OUTPUT.mkdir(parents=True, exist_ok=True)
    (OUTPUT / "linux-tests.log").write_bytes(result.stdout + b"\nSTDERR\n" + result.stderr)
    try:
        report = json.loads(result.stdout.decode().strip().splitlines()[-1])
    except (ValueError, IndexError):
        print(result.stderr.decode("utf-8", "replace")[-10000:])
        return 1
    report.update({"image_id": shared.IMAGE, "exit_code": result.returncode})
    (OUTPUT / "linux-tests.json").write_text(json.dumps(report, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    print(json.dumps(report, indent=2))
    if result.returncode:
        print(result.stderr.decode("utf-8", "replace")[-18000:])
    return 0 if result.returncode == 0 and report.get("passed") else 1


if __name__ == "__main__":
    raise SystemExit(main())
