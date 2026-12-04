"""Package and validate the bounded PWA-only candidate using existing helpers."""
from __future__ import annotations
import gzip
import hashlib
import importlib.util
import io
import json
import re
import shutil
import subprocess
import sys
import tarfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / ".local-test/postinstall-release"
VERSION, TAG, ARCHIVE = "0.21.2", "v0.21.2", "postinstall-0.21.2.tgz"
BASE = "4e2e4a2d84d27740268d88472633cfc7d87e826d"
PALETTE = "cbf6f55c297ed0a7a3810315d51ac3997979b011"
PALETTE_RELEASE = "a26e484f013f257a52e62f8385536589409bb4b1"
PALETTE_SHA = "2d4c73c08d8428a1fe5157c628633cd7ff9654f381ecdb078056ca7b548ceed2"
BASE_SHA = "1f52a4dc33af290fd94854f804d06028972acd9090798410b666d751932538c4"
EVIDENCE = ROOT / "docs/postinstall-0.21.2-validation.json"
ASSETS = (ARCHIVE, "validation.json", "install.sh", "khaneyar-0.21.2-test.html", "test-build.json", "verification.json", "SHA256SUMS")


def sha(value): return hashlib.sha256(value).hexdigest()
def load(path): return json.loads(path.read_bytes())
def module(name, path):
    spec = importlib.util.spec_from_file_location(name, ROOT / path)
    value = importlib.util.module_from_spec(spec); spec.loader.exec_module(value)
    return value


def sources():
    names = subprocess.check_output(["git", "ls-files", "--cached", "--others", "--exclude-standard", "-z", "--",
        "src", "index.html", "vite.config.ts", "package.json", "package-lock.json", "release-history.json", "backend/deploy",
        "scripts/package-postinstall-release.py", "scripts/test-postinstall-release.py", "scripts/publish-postinstall-release.py",
        "scripts/check-postinstall-navigation.mjs", "scripts/check-postinstall-save-insets.mjs", "scripts/check-postinstall-states.mjs",
        "scripts/build-design-preview.mjs", "docs/deployment-postinstall-0.21.2.md"], cwd=ROOT).decode().split("\0")
    return {n: sha((ROOT / n).read_bytes().replace(b"\r\n", b"\n")) for n in sorted(set(names) - {""}) if (ROOT / n).is_file()}


def bootstrap(checksum):
    helper = module("postinstall_bootstrap", "scripts/package-history-release.py")
    helper.TAG, helper.ARCHIVE = TAG, ARCHIVE
    return helper.bootstrap(checksum).decode().replace("history-0.15.1", "postinstall-0.21.2").replace(
        '"$release/upgrade-history.py"', '"$release/upgrade-postinstall.py"').encode()


def record_evidence():
    app = load(OUTPUT / "frontend-tests.json")
    if not app.get("success") or app.get("numFailedTests") or app.get("numFailedTestSuites"):
        raise ValueError("Frontend tests incomplete")
    checks = load(OUTPUT / "check-results.json")
    if any(v.get("exit_code") != 0 for v in checks.values()): raise ValueError("Required release checks incomplete")
    browsers = {n: load(ROOT / ".local-test/postinstall/spotlight" / n) for n in ("navigation-result.json", "save-and-insets.json", "states-result.json")}
    for value in browsers.values():
        if value.get("passed") is not True or any(value.get(k) for k in ("errors", "consoleErrors", "externalRequests")):
            raise ValueError("Postinstall browser check incomplete")
    matrix = load(ROOT / ".local-test/design-system/preview/palette-result.json")
    built = load(ROOT / ".local-test/quick-add-built/result.json")
    for value in (matrix, built):
        if any(value.get(k) for k in ("errors", "consoleErrors", "externalRequests")): raise ValueError("Integrated browser check failed")
    if len(matrix["checks"]) != 10 or len(built["checks"]) != 4: raise ValueError("Integrated browser groups missing")
    collect = module("postinstall_collect_evidence", "scripts/package-history-release.py").collect_tree
    data = {"passed": True, "source_sha256": sources(), "frontend_passed": app["numPassedTests"], "checks": checks,
        "browser_groups": {n: len(v["checks"]) for n, v in browsers.items()}, "palette_groups": 10, "production_groups": 4,
        "artifacts_sha256": {n: sha(v) for n, v in collect(ROOT / "dist", "pwa/").items()},
        "limits": ["Actual authenticated server failure cause unknown; bounded UI/recovery improvement only.",
                   "Physical phone and human screen reader unobserved; exact owner test handoff is separate.",
                   "Installer real temporary files/journals/locks; Docker/systemd/HTTPS doubles, no production writes."],
        "corrected_checks": ["Initial test double identity lambda had wrong signature; corrected test-only."]}
    data["corrected_checks"] += ["First Linux runner was not root; root-owned lock check correctly refused it. Rerun same pinned offline image as user0 passes all15.",
        "Optional cross-product history check initially lacked local management build. Exact existing0.4.4 fixture copied to isolated test folder; all7groups pass; production management is unchanged.",
        "Initial packaging correctly rejected a build missing explicit public API origin. Rebuilt with pinned public API/support/PWA origins and repeated4 real-bundle/PWA groups successfully; invalid build was never packaged or published.",
        "Continuation observed final0.21.1 already public/live. Replaced provisional cbf6f55 baseline inventory with pinned published a26e484 manifest2d4c73c0 and required its completed receipt. Fresh16Linux/14Windows+2skip tests pass; application/build unchanged."]
    EVIDENCE.write_text(json.dumps(data, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    print("Source-bound postinstall evidence recorded")


def main():
    if sys.argv[1:] == ["--record-evidence"]: return record_evidence()
    if sys.argv[1:]: raise ValueError("Unsupported arguments")
    git = lambda *args: subprocess.check_output(["git", *args], cwd=ROOT)
    if git("status", "--porcelain").strip(): raise ValueError("Commit checked release source before packaging")
    commit = git("rev-parse", "HEAD").decode().strip()
    subprocess.run(["git", "merge-base", "--is-ancestor", PALETTE, commit], cwd=ROOT, check=True)
    if git("diff", "--name-only", BASE, "HEAD", "--", "backend/app", "backend/alembic", "backend/pyproject.toml", "backend/ai_gateway",
           "src/domain", "src/application", "src/infrastructure", "src/app", "src/sw.ts", "src/features/management", "management-version.json", "android", "site").strip():
        raise ValueError("Protected contracts changed")
    old, new = json.loads(git("show", BASE + ":package-lock.json")), load(ROOT / "package-lock.json")
    for value in (old, new): value.pop("version"); value["packages"][""].pop("version")
    if old != new: raise ValueError("Dependencies changed")
    evidence = load(EVIDENCE)
    if not evidence["passed"] or evidence["source_sha256"] != sources(): raise ValueError("Source changed since checks")
    baseline_bytes = (OUTPUT / "baseline-validation.json").read_bytes()
    if sha(baseline_bytes) != BASE_SHA: raise ValueError("Pinned design manifest differs")
    baseline = json.loads(baseline_bytes)
    collect = module("postinstall_collect_final", "scripts/package-history-release.py").collect_tree
    files = collect(ROOT / "dist", "pwa/")
    if {n: sha(v) for n, v in files.items()} != evidence["artifacts_sha256"]: raise ValueError("Build changed since checks")
    if (load(ROOT / "package.json")["version"], json.loads(files["pwa/version.json"])["version"]) != (VERSION, VERSION): raise ValueError("Version differs")
    for n, checksum in baseline["pwa_sha256"].items():
        if n.startswith("meal-library/") and sha(files["pwa/" + n]) != checksum: raise ValueError("Unrelated recipe corpus changed")
    javascript = b"\n".join(v for n, v in files.items() if n.endswith(".js"))
    if b"https://api.khaanehyar.ir" not in javascript or any(v in javascript for v in (b"__COPY_PREVIEW__", b"data-copy-sources", b"localhost:5701")):
        raise ValueError("Production/fixture separation differs")
    palette_bytes = (OUTPUT / "palette-published-validation.json").read_bytes()
    if sha(palette_bytes) != PALETTE_SHA: raise ValueError("Published palette manifest differs")
    published_palette = json.loads(palette_bytes)
    if (published_palette.get("tag"), published_palette.get("source_commit")) != ("v0.21.1", PALETTE_RELEASE):
        raise ValueError("Published palette source differs")
    for key in ("baseline_pwa_sha256", "baseline_web_sha256", "management_source_sha256", "container"):
        expected = baseline["pwa_sha256" if key == "baseline_pwa_sha256" else "web_sha256" if key == "baseline_web_sha256" else key]
        if published_palette.get(key) != expected: raise ValueError("Published palette protected contract differs")
    palette_evidence = json.loads(git("show", PALETTE_RELEASE + ":docs/palette-0.21.1-validation.json"))
    palette_inventory = {n[4:]: v for n, v in palette_evidence["artifacts_sha256"].items() if n.startswith("pwa/")}
    if not palette_inventory or palette_inventory != published_palette["pwa_sha256"]:
        raise ValueError("Published palette inventory differs from its committed evidence")
    helpers = module("postinstall_palette_helpers", "scripts/package-palette-release.py").HELPERS + ("upgrade-postinstall.py",)
    for n in helpers: files[n] = (ROOT / "backend/deploy" / n).read_bytes().replace(b"\r\n", b"\n")
    files["verification.json"], files["release-notes.md"] = EVIDENCE.read_bytes(), (ROOT / "docs/deployment-postinstall-0.21.2.md").read_bytes()
    manifest = {"tag": TAG, "source_commit": commit, "software_version": VERSION, "management_version": "0.4.4",
        "baseline_tag": "v0.21.0", "baseline_commit": BASE, "baseline_manifest_sha256": BASE_SHA,
        "api_source_contract": "0.15.0", "database_revision": "0043_notification_openings", "database_migration_required": False,
        "deployment_scope": "pwa-only", "files_sha256": {n: sha(v) for n, v in files.items()}, "pwa_sha256": {n[4:]: sha(v) for n, v in files.items() if n.startswith("pwa/")},
        "baseline_pwa_sha256": baseline["pwa_sha256"], "baseline_web_sha256": baseline["web_sha256"],
        "management_source_sha256": baseline["management_source_sha256"], "container": baseline["container"],
        "palette_manifest_sha256": PALETTE_SHA,
        "allowed_baselines": {"0.21.0": {"commit": BASE, "pwa_sha256": baseline["pwa_sha256"]}, "0.21.1": {"commit": PALETTE_RELEASE, "pwa_sha256": palette_inventory}},
        "dependencies_unchanged": True, "api_source_unchanged": True, "contains_credentials": False, "contains_real_data": False, "installed_on_server": False}
    metadata = (json.dumps(manifest, indent=2, sort_keys=True) + "\n").encode(); files["validation.json"] = metadata
    preview = load(ROOT / ".local-test/postinstall/spotlight/build.json"); preview_bytes = Path(preview["path"]).read_bytes()
    if preview["baseline"] != commit or sha(preview_bytes) != preview["sha256"]: raise ValueError("Exact committed preview required")
    for n in ("navigation-result.json", "save-and-insets.json", "states-result.json"):
        if load(ROOT / ".local-test/postinstall/spotlight" / n)["buildId"] != preview["buildId"]: raise ValueError("Preview check source differs")
    private = module("postinstall_private_scan", "scripts/package-management-analytics.py").secret_values()
    for n, v in (files | {ASSETS[3]: preview_bytes}).items():
        if n.endswith(".py"): compile(v, n, "exec")
        if any(secret in v for secret in private) or re.search(rb"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{40,}", v): raise ValueError("Private material in release")
    content = io.BytesIO()
    with gzip.GzipFile(fileobj=content, mode="wb", mtime=0) as compressed, tarfile.open(fileobj=compressed, mode="w") as archive:
        for n, v in sorted(files.items()):
            item = tarfile.TarInfo(n); item.size, item.mode, item.mtime = len(v), 0o644, 0; archive.addfile(item, io.BytesIO(v))
    packed = content.getvalue()
    assets = {ARCHIVE: packed, "validation.json": metadata, "install.sh": bootstrap(sha(packed)), ASSETS[3]: preview_bytes,
              "test-build.json": (json.dumps(preview | {"source_commit": commit, "version": VERSION}, indent=2) + "\n").encode(), "verification.json": EVIDENCE.read_bytes()}
    assets["SHA256SUMS"] = "".join(sha(v) + "  " + n + "\n" for n, v in assets.items()).encode()
    if (OUTPUT / "published.json").exists() and any((OUTPUT / n).read_bytes() != v for n, v in assets.items()): raise ValueError("Published assets immutable")
    for n, v in assets.items(): (OUTPUT / n).write_bytes(v)
    bash = str(Path(shutil.which("git")).resolve().parent.parent / "bin/bash.exe")
    subprocess.run([bash, "-n", str(OUTPUT / "install.sh")], check=True)
    commands = ["curl -4fL --proto '=https' --proto-redir '=https' https://github.com/mojtabaaomidvar/FinanicalManagement/releases/download/" + TAG + "/install.sh -o /root/ky0212.sh",
                "echo '" + sha(assets["install.sh"]) + "  /root/ky0212.sh' | sha256sum -c - && bash /root/ky0212.sh"]
    if any(len(v) > 400 for v in commands): raise ValueError("VNC command too long")
    (OUTPUT / "install-commands.txt").write_text("\n\n".join(commands) + "\n", encoding="utf-8")
    print(json.dumps({"tag": TAG, "source_commit": commit, "pwa_files": len(manifest["pwa_sha256"]), "archive_sha256": sha(packed),
                      "installer_sha256": sha(assets["install.sh"]), "command_lengths": list(map(len, commands)), "private_scan": "passed"}, indent=2))


if __name__ == "__main__": main()
