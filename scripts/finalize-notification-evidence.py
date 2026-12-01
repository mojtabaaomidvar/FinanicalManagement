"""Record completed checks with source fingerprints; this command does not run tests."""
from __future__ import annotations

import hashlib
import json
import subprocess
from datetime import UTC, datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / ".local-test/notification-release"
SCOPE = ("src", "backend/app", "backend/alembic", "backend/deploy/notification-container.py",
         "backend/deploy/upgrade-notification.py", "backend/management_tests/test_notification_upgrade.py",
         "scripts/test-notification-release-migration.py", "scripts/package-notification-release.py",
         "scripts/copy-workbench", "vite.config.ts", "package.json", "package-lock.json", "release-history.json")


def source_hashes():
    paths = subprocess.check_output(["git", "ls-files", "--cached", "--others", "--exclude-standard", "-z", "--", *SCOPE],
                                    cwd=ROOT).decode().split("\0")
    return {name: hashlib.sha256((ROOT / name).read_bytes().replace(b"\r\n", b"\n")).hexdigest()
            for name in sorted(set(paths) - {""})}


def read_log(name: str) -> str:
    """Read PowerShell redirected logs without assuming its console encoding."""
    data = (OUTPUT / name).read_bytes()
    if data.startswith((b"\xff\xfe", b"\xfe\xff")):
        return data.decode("utf-16")
    if b"\x00" in data[:256]:
        return data.decode("utf-16-le")
    return data.decode("utf-8-sig")


def main():
    old = json.loads((ROOT / "docs/notification-0.20.0-validation.json").read_bytes())
    migration = json.loads((OUTPUT / "migration-test.json").read_bytes())
    assert migration["passed"] and migration["cleanup_exit_code"] == 0
    installer_log = read_log("installer-final.log")
    assert "9 passed" in installer_log and "FAILED" not in installer_log
    built_log = read_log("built-final.log")
    assert built_log.count("PASS ") == 4
    production_log = read_log("production-build-final.log")
    assert "6371 editable UI texts" in production_log and "files generated" in production_log
    now = datetime.now(UTC).isoformat()
    old.update({"validated_at": now, "source_commit": subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT).decode().strip(),
                "source_sha256": source_hashes(), "baseline_schema_sha256": migration["baseline_schema_sha256"],
                "target_schema_sha256": migration["target_schema_sha256"],
                "release_migration": migration,
                "installer": {"lifecycle_tests_passed": 9, "exit_code": 0,
                              "environment": "Disposable files/SQLite with explicit Docker, systemd and HTTP doubles",
                              "python_compile": True, "bash_syntax": "packager validates before publication",
                              "vnc_command_limit": 400, "publication": "not_published", "installation": "not_performed"},
                "production_build": {"version": "0.20.0", "api_origin": "https://api.khaanehyar.ir",
                                     "support_host": "supp.khaanehyar.ir", "app_origin": "https://pwa.khaanehyar.ir",
                                     "bundle_checks_passed": 4, "build": json.loads((ROOT / "dist/version.json").read_bytes())},
                "resolved_attempts": ["Packaging refused the earlier build without the public API origin; corrected build and four bundle checks pass.",
                                      "Added missing baseline_pwa_version to installer manifest; isolated lifecycle checks now cover preflight.",
                                      "Removed test-only probe table from reference schema; canonical family records verify preservation; corrected migration rehearsal passes.",
                                      "Release preview checker initially ran before its HTML existed; after generation all five checks passed.",
                                      "Earlier installer.passed only represented compilation; nine actual lifecycle checks now pass with explicit service/network doubles."]})
    checks = json.loads((OUTPUT / "check-results.json").read_bytes())
    checks["release_migration"] = {"passed": True, "exit_code": 0,
                                   "baseline_schema_sha256": migration["baseline_schema_sha256"],
                                   "target_schema_sha256": migration["target_schema_sha256"]}
    checks["release_installer"] = {"passed": True, "exit_code": 0, "tests": 9, "explicit_service_doubles": True}
    checks["build"].update({"environment": old["production_build"], "verified_at": now})
    checks["release_installer"]["log_sha256"] = hashlib.sha256((OUTPUT / "installer-final.log").read_bytes()).hexdigest()
    (ROOT / "docs/notification-0.20.0-validation.json").write_text(json.dumps(old, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    (OUTPUT / "check-results.json").write_text(json.dumps(checks, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    print(json.dumps({"recorded": True, "files_fingerprinted": len(old["source_sha256"]),
                      "source_commit_before_evidence_commit": old["source_commit"], "installer_tests": 9}))


if __name__ == "__main__":
    main()
