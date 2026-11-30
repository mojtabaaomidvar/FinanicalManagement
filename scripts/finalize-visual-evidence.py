"""Write release evidence only from completed checks and current build outputs."""
from __future__ import annotations

import datetime
import hashlib
import json
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / ".local-test/visual-release"


def load(path):
    return json.loads(path.read_bytes())


def main():
    names = ("frontend", "copy", "build", "management-build", "visual", "quick", "navigation", "finance", "wallet", "wallet-access", "history", "built", "installer", "portable")
    checks = {name: load(OUTPUT / (name + "-result.json")) for name in names}
    if any(value["exit_code"] for value in checks.values()):
        raise ValueError("A release check failed")
    for value in checks.values():
        value["command"] = [part.replace(str(ROOT), "$SOURCE") for part in value["command"]]
    unit = load(OUTPUT / "frontend-tests.json")
    if not unit["success"] or unit["numFailedTests"]:
        raise ValueError("Unit tests incomplete")
    browser_files = {"visual": "visual-experience/result.json", "quick_add": "quick-add-browser/result.json",
                     "navigation": "navigation-shell/results.json", "finance": "finance-integrity/results.json",
                      "wallet": "wallet-integrity/result.json", "wallet_access": "wallet-access-browser/results.json", "history": "history-browser/result.json",
                     "built": "quick-add-built/result.json", "portable": "visual-release/portable-check.json"}
    browsers = {name: load(ROOT / ".local-test" / path) for name, path in browser_files.items()}
    for name, report in browsers.items():
        if any(report.get(key) for key in ("errors", "externalRequests", "productionWrites", "manualWrites", "failure")):
            raise ValueError("Browser verification incomplete: " + name)
    baseline = load(OUTPUT / "baseline-check.json")
    if not baseline["passed"]:
        raise ValueError("Baseline verification incomplete")
    changed = subprocess.check_output(["git", "diff", "--name-only", "2272538dcd296f74a089aa7193b8e966596924cb", "--", "src", "package.json", "package-lock.json", "release-history.json"], cwd=ROOT, text=True).splitlines()
    source_hashes = {path: hashlib.sha256((ROOT / path).read_bytes()).hexdigest() for path in changed}
    copy_log = (OUTPUT / "copy.log").read_text(encoding="utf-8", errors="replace")
    build_log = (OUTPUT / "build.log").read_text(encoding="utf-8", errors="replace")
    installer_log = (OUTPUT / "installer.log").read_text(encoding="utf-8", errors="replace")
    evidence = {"requests": ["KY-002", "KY-025"], "version": "0.19.0", "date": "2026-11-30", "passed": True,
                "recorded_at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
                "source_binding": "The immutable release validation.json binds this report to the exact committed source and packaged hashes.",
                "source_files_sha256": source_hashes, "baseline": baseline, "pwa_build": load(ROOT / "dist/version.json"),
                "management_build_verification_only": load(ROOT / ".local-test/management-web/version.json"),
                "frontend_passed": unit["numPassedTests"], "frontend_files": len(unit["testResults"]),
                "copy_tests_passed": int(re.search(r"(?:#|ℹ) pass (\d+)", copy_log)[1]),
                "installer_tests": int(re.search(r"Ran (\d+) tests", installer_log)[1]),
                "browser_checks": {name: {"checks": len(report["checks"]), "screenshots": len(report.get("screenshots", []))} for name, report in browsers.items()},
                "commands": checks, "no_production_or_manual_financial_writes": True,
                "deployment_scope": "pwa-only", "database_migration_required": False,
                "warnings": ["Vite reports a production chunk above 500 kB."] if "500 kB" in build_log else [],
                "limits": ["Real owner phone interaction and hardware screen-reader acceptance pending.",
                           "Installer Docker/systemd and identity probes are explicit doubles in disposable lifecycle tests.",
                           "Management remains 0.4.3; its separately baked-in history is not updated by this PWA-only package.",
                           "Publication and local verification do not prove VPS installation."],
                "resolved_prepublication_attempts": ["A shell launch with a one-second timeout was stopped before validation; rerun with an appropriate bound.",
                    "Transient GitHub DNS failure resolved via the existing IPv4 curl path.",
                    "An initial health probe used /health instead of the existing /healthz; corrected without modifying the server.",
                    "Initial installer fixture updated its on-disk manifest but not the loaded instance; the test fixture was corrected.",
                    "Initial standalone HTML builder used a replacement string that expanded JavaScript dollar sequences; changed to replacement callbacks before distribution.",
                     "The historical-response browser test raced context disposal; route handlers now drain before closing the context, and the complete financial check passed on continuation.",
                     "Old wallet test expectations were updated to the already released complete card number, the shared accessible sheet close control, the full accessible calendar date, and existing fixture income rows; application behavior was not changed for these expectations. Both wallet suites were rerun.",
                     "The rapid currency-click test observed a hidden retained page intermittently; its pending-state assertion now scopes to the active page, matching its existing interaction and other assertions.",
                     "A fresh GitHub baseline-manifest download timed out; the retained exact manifest was checked against its pinned published SHA-256, then all 338 live PWA/management files were freshly downloaded and verified."],
                "publication": "not_yet_published_at_evidence_creation", "installation": "not_performed"}
    target = ROOT / "docs/visual-0.19.0-validation.json"
    target.write_text(json.dumps(evidence, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(json.dumps({key: evidence[key] for key in ("passed", "frontend_passed", "copy_tests_passed", "installer_tests", "browser_checks")}, indent=2))


if __name__ == "__main__":
    main()
