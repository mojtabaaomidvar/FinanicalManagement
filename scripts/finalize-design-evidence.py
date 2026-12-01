"""Record completed checks only; this command does not execute tests."""
from __future__ import annotations

import importlib.util
import json
import re
from datetime import UTC, datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / ".local-test/design-release"
spec = importlib.util.spec_from_file_location("design_package_evidence", ROOT / "scripts/package-design-release.py")
package = importlib.util.module_from_spec(spec)
spec.loader.exec_module(package)


def load(path):
    return json.loads(path.read_bytes())


def report(relative, count, fields):
    value = load(ROOT / relative)
    assert len(value["checks"]) == count
    assert all(not value.get(field) for field in fields)
    return {"passed": True, "groups": count, "evidence": relative, "evidence_sha256": package.sha((ROOT / relative).read_bytes())}


def main():
    inherited = load(OUTPUT / "recovered-tests.json")
    assert inherited["frontend"]["assertions"] == 1040 and inherited["copy_tests"]["assertions"] == 147
    raw = (OUTPUT / "installer-final.log").read_bytes()
    installer = raw.decode("utf-16" if raw.startswith((b"\xff\xfe", b"\xfe\xff")) else "utf-8-sig")
    assert "Ran 12 tests" in installer and re.search(r"\bOK\b", installer) and "FAILED" not in installer
    pwa, management = load(ROOT / "dist/version.json"), load(ROOT / ".local-test/management-web/version.json")
    assert pwa["version"] == "0.21.0" and management["version"] == "0.4.4"
    helper = package.module("design_evidence_trees", "scripts/package-history-compact-release.py")
    files = helper.collect_tree(ROOT / "dist", "pwa/") | helper.collect_tree(ROOT / ".local-test/management-web", "web/")
    evidence = {"passed": True, "validated_at": datetime.now(UTC).isoformat(), "pwa_version": "0.21.0", "management_version": "0.4.4",
        "baseline_commit": package.BASELINE_COMMIT, "api_source_contract": "0.15.0", "database_revision": "0043_notification_openings",
        "source_sha256": package.source_hashes(), "production_artifacts_sha256": {name: package.sha(data) for name, data in files.items()},
        "inherited_checks": inherited,
        "checks": {
            "build": {"passed": True, "identity": pwa, "tool_evidence": "sh_23113fca5001kRsslgjUqz3AoA", "typescript": True},
            "management_build": {"passed": True, "identity": management, "tool_evidence": "sh_23113fca5001kRsslgjUqz3AoA"},
            "copy_coverage": {"passed": True, "editable_texts": 6406, "unregistered": 0, "tool_evidence": "sh_23113fca5001kRsslgjUqz3AoA"},
            "release_history": {"passed": True, "assertions": 19, "command": "npx vitest run src/domain/release-history/release-history.test.ts src/features/release-history/update-notice.test.ts"},
            "installer": {"passed": True, "assertions": 12, "log_sha256": package.sha(raw), "scope": "Real temporary files/journals/SQLite identity and archive extraction; Docker/systemd/HTTP are explicit doubles; no VPS execution."},
            "design_browser": report(".local-test/design-system/modules/release-candidate/result.json", 8, ["errors", "consoleErrors", "externalRequests"]),
            "management_browser": report(".local-test/management-browser/2026-12-01T10-10-56-332Z/results.json", 22, ["pageErrors", "consoleErrors", "externalRequests"]),
            "production_bundle": report(".local-test/quick-add-built/result.json", 4, ["errors", "externalRequests", "productionWrites", "manualWrites"])},
        "source_protection": "API/migrations/finance/application/domain/infrastructure unchanged from official 0.20.0; lock changes only release version fields; management changes CSS only.",
        "api_and_migration_evidence": "No new API/migration code. The immutable v0.20.0 verification.json supplies the prerequisite's separate real PostgreSQL/RLS and migration evidence; no new PostgreSQL run is claimed.",
        "visual_review": ["hub-360-light", "transactions-1440-dark", "management-dashboard-360", "management-release-history-1440"],
        "resolved_attempts": ["First lifecycle test run passed behavioral assertions but cleanup failed because the new test fixture did not close its fictional SQLite connection on Windows. The fixture now closes it explicitly; all 12 final tests pass.",
            "Resume handling explicitly supports interruption between the two web renames when the live version.json is temporarily absent."],
        "limits": ["Real phone access and human screen-reader acceptance pending.", "Publication is separate from owner VNC execution and installed verification.",
            "The earlier main-checkout npm version mistake belongs to the stopped preparation session and is preserved; that checkout is not used for release."],
        "installed_on_server": False}
    (ROOT / "docs/design-0.21.0-validation.json").write_text(json.dumps(evidence, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    print(json.dumps({"recorded": True, "source_files": len(evidence["source_sha256"]), "production_files": len(files), "checks": list(evidence["checks"])}))


if __name__ == "__main__":
    main()
