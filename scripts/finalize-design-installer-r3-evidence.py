"""Bind observed r3 test results to the exact installer-only source files."""
import importlib.util
import json
import os
import tempfile
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("r3_evidence_package", ROOT / "scripts/package-design-installer-r3.py")
package = importlib.util.module_from_spec(spec)
spec.loader.exec_module(package)


def main():
    linux_path = package.OUTPUT / "linux-tests.json"
    postgres_path = Path(os.environ.get("LOCALAPPDATA", tempfile.gettempdir())) / "Temp/opencode/design-r3-postgres-report.json"
    linux = json.loads(linux_path.read_bytes())
    postgres = json.loads(postgres_path.read_bytes())
    if (not linux.get("passed") or linux.get("skipped") != 0 or linux.get("exit_code") != 0
            or not postgres.get("passed") or postgres.get("cleanup_exit_code") != 0
            or len(postgres.get("checks", [])) != 9):
        raise ValueError("Required r3 checks did not pass")
    for name, digest in linux["tested_source_sha256"].items():
        if package.sha((ROOT / name).read_bytes()) != digest:
            raise ValueError("Source changed after Linux testing: " + name)
    evidence = {
        "tag": package.TAG, "passed": True, "source_base_commit": package.BASE,
        "recorded_at": datetime.now(timezone.utc).isoformat(), "source_sha256": package.source_hashes(),
        "linux_tests": {"passed": True, "tests": linux["tests"], "skipped": 0,
                        "report_sha256": package.sha(linux_path.read_bytes()), "image_id": linux["image_id"],
                        "isolation": "No network, no Docker socket; read-only source/pinned archives; tmpfs only.",
                        "coverage": "Native locks, original lifecycle boundaries, r3 original preflight and journal recovery."},
        "postgres_tests": {"passed": True, "checks": postgres["checks"], "cleanup_exit_code": 0,
                           "report_sha256": package.sha(postgres_path.read_bytes()),
                           "isolation": "Fresh native loopback-only PostgreSQL cluster with synthetic data and a restricted application role.",
                           "coverage": "Actual pg_dump/pg_restore, r3-generated helper/guard prefix, exact full pins, migration/idempotency, inherited RLS/negative guards."},
        "unchanged_application": {"official_source": "4e2e4a2d84d27740268d88472633cfc7d87e826d",
                                  "preview_build": "KY032-v0.21.0-4e2e4a2d84d2", "frontend_or_copy_source_changed": False,
                                  "application_build_tests": "Inherited from the immutable official archives, not rerun for this installer-only change."},
        "limits": ["Docker/systemd installation transport is stubbed in preflight/flow tests; no production installation is claimed.",
                   "Native PostgreSQL tests invoke the generated guarded helper functions directly using a local engine instead of Compose transport.",
                   "Physical-phone/screen-reader acceptance is not inferred from earlier preview delivery or these checks."],
        "corrected_test_harness_failures": ["Closed SQLite fixture connections explicitly on Windows before temporary-directory cleanup.",
                                             "Expanded isolated Linux tmpfs capacity so the production disk-space guard is exercised normally."],
        "installed_on_server": False,
    }
    (ROOT / package.EVIDENCE).write_text(json.dumps(evidence, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    print(json.dumps({"evidence_written": package.EVIDENCE, "linux_tests": linux["tests"], "postgres_checks": 9,
                      "source_files": len(evidence["source_sha256"]), "installed_on_server": False}, indent=2))


if __name__ == "__main__":
    main()
