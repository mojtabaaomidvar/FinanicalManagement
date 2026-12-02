"""Re-run and bind r2 release evidence to the reviewed source files."""
from __future__ import annotations

import hashlib
import importlib.util
import json
import os
import re
import subprocess
import sys
from datetime import UTC, datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
R1_OUTPUT = ROOT.parents[2] / ".local-test/ky-032-installer-r1/source/.local-test/design-installer-r1"
OUTPUT = ROOT / ".local-test/design-installer-r2"
BASE = "0186384b9f1e09fd25082414bfdcf9151f50b5db"
PG_REPORT = Path(os.environ.get("LOCALAPPDATA", Path.home() / "AppData/Local")) / "Temp/opencode/design-r2-postgres-report.json"


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def import_file(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def execute(name: str, relative: str, expected: int) -> dict:
    result = subprocess.run([sys.executable, relative], cwd=ROOT, text=True, capture_output=True,
                            timeout=180, check=False)
    text = result.stdout + result.stderr
    log = OUTPUT / (name + ".log")
    log.write_text(text, encoding="utf-8")
    match = re.search(r"Ran (\d+) tests? in ", text)
    count = int(match.group(1)) if match else None
    passed = result.returncode == 0 and count == expected and "OK" in text and "FAILED" not in text
    report = {"passed": passed, "exit_code": result.returncode, "tests": count,
              "expected_tests": expected, "log": log.name, "log_sha256": sha(log.read_bytes())}
    (OUTPUT / (name + ".json")).write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    if not passed:
        raise RuntimeError(name + " did not pass its expected test count")
    return report


def main():
    git = lambda *args: subprocess.check_output(["git", *args], cwd=ROOT, text=True).strip()
    if git("rev-parse", "HEAD") != BASE:
        raise ValueError("Prepare evidence against the clean, documented r1 source parent")
    package = import_file("r2_evidence_package", ROOT / "scripts/package-design-installer-r2.py")
    OUTPUT.mkdir(parents=True, exist_ok=True)

    unit = execute("unit-tests", "scripts/test-design-installer-r2.py", 7)
    flow = execute("flow-tests", "scripts/test-design-installer-r2-flow.py", 9)
    postgres = json.loads(PG_REPORT.read_bytes())
    if (not postgres.get("passed") or postgres.get("cleanup_exit_code") != 0
            or postgres.get("disposable_cluster_only") is not True):
        raise ValueError("Disposable PostgreSQL verification is missing or incomplete")
    linux_path = OUTPUT / "linux-tests.json"
    linux = json.loads(linux_path.read_bytes())
    if (not linux.get("passed") or linux.get("tests") != 27 or linux.get("skipped") != 0
            or linux.get("exit_code") != 0 or not linux.get("network_disabled")
            or not linux.get("no_docker_socket")):
        raise ValueError("Actual isolated Linux lock/flow verification is missing or incomplete")

    build = json.loads((R1_OUTPUT / "test-build.json").read_bytes())
    preview_hashes = {}
    for name, item in build["files"].items():
        data = (R1_OUTPUT / name).read_bytes()
        if len(data) != item["bytes"] or sha(data) != item["sha256"]:
            raise ValueError("Previously delivered desktop/mobile test artifact changed")
        preview_hashes[name] = item["sha256"]
    source_hashes = {name: sha((ROOT / name).read_bytes().replace(b"\r\n", b"\n"))
                     for name in package.SOURCE_HASH_SCOPE}
    if git("diff", "--name-only", BASE, "HEAD"):
        raise ValueError("Evidence must be generated before committing this exact r2 scope")
    report = {
        "tag": "design-installer-v0.21.0-r2",
        "source_base_commit": BASE,
        "validated_at": datetime.now(UTC).isoformat(),
        "source_sha256": source_hashes,
        "checks": {
            "adversarial_adapter": unit,
            "installer_flow": flow,
            "postgres_0042_to_0043": {"passed": True, "report_sha256": sha(PG_REPORT.read_bytes()),
                                      "checks": postgres["checks"], "disposable_cluster_only": True,
                                      "cleanup_exit_code": postgres["cleanup_exit_code"]},
            "actual_linux": {"passed": True, "report_sha256": sha(linux_path.read_bytes()),
                             "tests": linux["tests"], "skipped": linux["skipped"],
                             "python": linux["python"], "image_id": linux["image_id"]},
            "unchanged_owner_test_artifacts": {"passed": True, "build_id": build["build_id"],
                                                "source_commit": build["source_commit"],
                                                "files_sha256": preview_hashes},
        },
        "unit_tests": {"passed": unit["passed"], "tests": unit["tests"]},
        "flow_tests": {"passed": flow["passed"], "tests": flow["tests"]},
        "postgres_tests": {"passed": True, "report_sha256": sha(PG_REPORT.read_bytes()),
                            "checks": postgres["checks"]},
        "linux_tests": {"passed": True, "report_sha256": sha(linux_path.read_bytes()), "tests": linux["tests"],
                         "skipped": linux["skipped"], "python": linux["python"],
                         "image_id": linux["image_id"]},
        "installed_on_server": False,
        "phone_preview_access_confirmed": False,
        "limits": [
            "This is an installer-only revision; the application, management web and official release archives are unchanged.",
            "The preview files were previously delivered and their bytes were rechecked; a new handoff is required before VNC commands.",
            "A real mobile-device check is not inferred from browser or automated tests.",
        ],
        "passed": True,
    }
    destination = ROOT / "docs/design-installer-r2-validation.json"
    destination.write_text(json.dumps(report, ensure_ascii=False, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    print(json.dumps({"passed": True, "validation": str(destination),
                      "source_sha256_count": len(source_hashes), "postgres_checks": len(postgres["checks"]),
                      "linux_tests": linux["tests"], "skipped": linux["skipped"],
                      "preview_files": len(preview_hashes)}, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
