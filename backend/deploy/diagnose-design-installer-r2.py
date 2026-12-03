"""Reproduce the failed r2 migration rehearsal on a temporary restored database only."""
from __future__ import annotations

import contextlib
import hashlib
import importlib.util
import json
import os
import re
import shutil
import stat
import subprocess
import sys
import tarfile
import tempfile
import traceback
import uuid
from datetime import datetime, timezone
from pathlib import Path

sys.dont_write_bytecode = True

HERE = Path(__file__).resolve().parent
ROOT = Path("/opt/khaneyar")
DEPLOY = ROOT / "backend/deploy"
PWA = Path("/var/www/khaneyar")
MANAGEMENT_WEB = Path("/opt/khaneyar-management/web")
R2_BUNDLE = Path("/opt/khaneyar-management/releases/design-installer-0.21.0-r2")
NOTIFICATION_STATE = Path("/var/lib/khaneyar/releases/notification-0.20.0")
VISUAL_STATE = Path("/var/lib/khaneyar/releases/visual-0.19.0")
BACKUPS = Path("/var/backups/khaneyar/notification-0.20.0")
NOTIFICATION_MANIFEST_SHA256 = "c1805c61415e0e77e548cda0119ddbd1f5ee77e5e09e8359f891abeb24f7f7bc"
VISUAL_MANIFEST_SHA256 = "25ebb8aa8f75f88a12b784ce0e4769bd355a063d84e15dc73c0f017d215b0e0b"
API_IMAGE = "khaneyar-api:v0.20.0"
BASELINE_PWA = "0.19.0"
BASELINE_MANAGEMENT = "0.4.3"
BASELINE_REVISION = "0042_meal_inventory_links"
TARGET_REVISION = "0043_notification_openings"
REPORT_PREFIX = "R2-DIAGNOSTIC:"
MAX_DUMP_BYTES = 8 * 1024 * 1024 * 1024
MIN_FREE_BYTES = 1024 * 1024 * 1024

spec = importlib.util.spec_from_file_location("r2_diagnostic_recovery", HERE / "resume-design-0.21.0-r1.py")
if spec is None or spec.loader is None:
    raise RuntimeError("Pinned r2 lock helper is unavailable")
recovery = importlib.util.module_from_spec(spec)
spec.loader.exec_module(recovery)
spec_r2 = importlib.util.spec_from_file_location("r2_diagnostic_bundle_verifier", HERE / "resume-design-0.21.0-r2.py")
if spec_r2 is None or spec_r2.loader is None:
    raise RuntimeError("Pinned r2 bundle verifier is unavailable")
r2_verifier = importlib.util.module_from_spec(spec_r2)
spec_r2.loader.exec_module(r2_verifier)

SAFE_REASON_CODES = {
    "Installed 0042 database schema differs from the rehearsed baseline": "baseline_schema_mismatch",
    "Application database role is unrestricted": "application_role_privilege_mismatch",
    "Unexpected or partial notification schema": "partial_notification_schema",
    "Unexpected notification migration revision": "unexpected_database_revision",
    "Notification receipt table shape differs": "notification_table_shape_mismatch",
    "Notification receipt constraints are missing": "notification_constraints_missing",
    "Notification receipt uniqueness differs": "notification_unique_constraint_mismatch",
    "Notification receipt key bound differs": "notification_key_bound_mismatch",
    "Notification receipt ownership constraints differ": "notification_foreign_key_mismatch",
    "Notification receipt row security is not forced": "notification_rls_not_forced",
    "Notification receipt policy differs": "notification_policy_count_mismatch",
    "Notification receipt policy does not enforce member scope": "notification_policy_scope_mismatch",
    "Notification receipt indexes are missing": "notification_indexes_missing",
    "Notification receipt application grants differ": "notification_grants_mismatch",
    "Notification receipts are exposed to PUBLIC": "notification_public_grant_detected",
    "Installed 0043 database schema differs from the rehearsed target": "target_schema_mismatch",
    "Migration created unexpected notification receipts": "unexpected_rows_in_new_table",
    "Existing data or schema changed; migration rolled back": "existing_objects_changed_during_migration",
    "Notification migration lineage differs": "migration_lineage_mismatch",
    "Migration requires the checked release image": "api_image_source_mismatch",
}


class DiagnosticFailure(RuntimeError):
    def __init__(self, stage: str, reason: str, *, command_exit: int | None = None):
        super().__init__(reason)
        self.stage = stage
        self.reason = reason
        self.command_exit = command_exit


def sha256_bytes(value: bytes) -> str:
    return hashlib.sha256(value).hexdigest()


def sha256_file(path: Path) -> str:
    return sha256_bytes(path.read_bytes())


def _safe_identifier(value: object) -> str | None:
    if not isinstance(value, str) or len(value) > 63:
        return None
    if not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_$]*", value):
        return None
    return value


def _safe_class(value: object) -> str | None:
    name = type(value).__name__ if not isinstance(value, type) else value.__name__
    return name if re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]{0,79}", name) else None


def exception_report(error: BaseException, *, stage: str) -> dict:
    """Summarize errors without messages, SQL, parameters, environment values or locals."""
    result = {
        "stage": stage,
        "error_class": _safe_class(error) or "UnknownError",
        "reason_code": None,
        "sqlstate": None,
        "database_object": {},
        "exception_chain": [],
        "frames": [],
    }
    try:
        exact_message = str(error)
    except Exception:
        exact_message = ""
    result["reason_code"] = SAFE_REASON_CODES.get(exact_message)

    current: BaseException | None = error
    seen: set[int] = set()
    for _ in range(8):
        if current is None or id(current) in seen:
            break
        seen.add(id(current))
        class_name = _safe_class(current)
        if class_name and class_name not in result["exception_chain"]:
            result["exception_chain"].append(class_name)
        if result["reason_code"] is None:
            try:
                result["reason_code"] = SAFE_REASON_CODES.get(str(current))
            except Exception:
                pass
        state = getattr(current, "sqlstate", None) or getattr(current, "pgcode", None)
        if result["sqlstate"] is None and isinstance(state, str) and re.fullmatch(r"[0-9A-Z]{5}", state):
            result["sqlstate"] = state
        diagnostic = getattr(current, "diag", None)
        if diagnostic is None:
            diagnostic = getattr(getattr(current, "orig", None), "diag", None)
        for key in ("schema_name", "table_name", "column_name", "constraint_name"):
            if key in result["database_object"]:
                continue
            identifier = _safe_identifier(getattr(diagnostic, key, None)) if diagnostic else None
            if identifier:
                result["database_object"][key] = identifier
        nested = getattr(current, "orig", None)
        if not isinstance(nested, BaseException):
            nested = current.__cause__ or current.__context__
        current = nested if isinstance(nested, BaseException) else None

    frames = traceback.extract_tb(error.__traceback__) if error.__traceback__ else []
    result["frames"] = [
        {"file": re.sub(r"[^A-Za-z0-9_.-]", "_", Path(frame.filename).name)[:100],
         "function": re.sub(r"[^A-Za-z0-9_<>=.-]", "_", frame.name)[:100], "line": int(frame.lineno)}
        for frame in frames[-12:]
    ]
    return result


def diagnostic_program(helper_bytes: bytes, adapter: str, contract: dict, mode: str,
                       database: str | None = None) -> bytes:
    if mode not in {"source", "database", "migrate"}:
        raise ValueError("Unsupported diagnostic mode")
    helper = helper_bytes.decode("utf-8").split('\nif __name__ == "__main__":', 1)[0]
    code = helper + "\n" + adapter + "\n"
    code += "import json as _diag_seed_json\n"
    code += "_diag_contract=_diag_seed_json.loads(" + repr(json.dumps(contract, sort_keys=True)) + ")\n"
    code += "_diag_mode=" + repr(mode) + "\n_diag_database=" + repr(database) + "\n"
    code += r'''
import contextlib as _diag_contextlib
import io as _diag_io
import json as _diag_json
import re as _diag_re
import traceback as _diag_traceback

_DIAG_SAFE_REASONS = ''' + repr(SAFE_REASON_CODES) + r'''
def _diag_ident(value):
    return value if isinstance(value, str) and len(value) <= 63 and _diag_re.fullmatch(r"[A-Za-z_][A-Za-z0-9_$]*", value) else None
def _diag_class(value):
    name = type(value).__name__
    return name if _diag_re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]{0,79}", name) else "UnknownError"
def _diag_report(error, stage):
    result = {"stage":stage,"error_class":_diag_class(error),"reason_code":None,"sqlstate":None,"database_object":{},"exception_chain":[],"frames":[]}
    try:
        result["reason_code"] = _DIAG_SAFE_REASONS.get(str(error))
    except Exception:
        pass
    current=error
    seen=set()
    for _ in range(8):
        if current is None or id(current) in seen: break
        seen.add(id(current))
        name=_diag_class(current)
        if name not in result["exception_chain"]: result["exception_chain"].append(name)
        if result["reason_code"] is None:
            try: result["reason_code"]=_DIAG_SAFE_REASONS.get(str(current))
            except Exception: pass
        state=getattr(current,"sqlstate",None) or getattr(current,"pgcode",None)
        if result["sqlstate"] is None and isinstance(state,str) and _diag_re.fullmatch(r"[0-9A-Z]{5}",state): result["sqlstate"]=state
        diag=getattr(current,"diag",None)
        if diag is None: diag=getattr(getattr(current,"orig",None),"diag",None)
        for key in ("schema_name","table_name","column_name","constraint_name"):
            if key not in result["database_object"] and diag is not None:
                value=_diag_ident(getattr(diag,key,None))
                if value: result["database_object"][key]=value
        nested=getattr(current,"orig",None)
        if not isinstance(nested,BaseException): nested=current.__cause__ or current.__context__
        current=nested if isinstance(nested,BaseException) else None
    frames=_diag_traceback.extract_tb(error.__traceback__) if error.__traceback__ else []
    result["frames"]=[{"file":_diag_re.sub(r"[^A-Za-z0-9_.-]","_",frame.filename.split("/")[-1].split("\\")[-1])[:100],"function":frame.name[:100],"line":int(frame.lineno)} for frame in frames[-12:]]
    return result

_diag_buffer=_diag_io.StringIO()
try:
    install_schema_guard(globals(), _diag_contract)
    with _diag_contextlib.redirect_stdout(_diag_buffer):
        main(_diag_mode, _diag_contract, _diag_database)
    value=_diag_buffer.getvalue().strip()
    if value not in {"BASELINE","NEW","0042_meal_inventory_links","0043_notification_openings","MIGRATED","ALREADY"}:
        raise RuntimeError("Unexpected verifier result")
    print("R2-DIAGNOSTIC:"+_diag_json.dumps({"ok":True,"stage":_diag_mode,"value":value},sort_keys=True,separators=(",",":")))
except Exception as _diag_error:
    print("R2-DIAGNOSTIC:"+_diag_json.dumps({"ok":False,**_diag_report(_diag_error,_diag_mode)},sort_keys=True,separators=(",",":")))
    raise SystemExit(10)
'''
    return code.encode("utf-8")


def parse_diagnostic_output(stdout: bytes) -> dict:
    marker = REPORT_PREFIX.encode("ascii")
    reports = []
    for line in stdout.splitlines():
        if line.startswith(marker):
            try:
                reports.append(json.loads(line[len(marker):]))
            except json.JSONDecodeError:
                raise DiagnosticFailure("container", "diagnostic_report_invalid") from None
    if len(reports) != 1:
        raise DiagnosticFailure("container", "diagnostic_report_missing_or_ambiguous")
    report = reports[0]
    if not isinstance(report, dict) or type(report.get("ok")) is not bool:
        raise DiagnosticFailure("container", "diagnostic_report_invalid")
    if report["ok"]:
        if (set(report) != {"ok", "stage", "value"}
                or report.get("stage") not in {"source", "database", "migrate"}
                or report.get("value") not in {"BASELINE", "NEW", BASELINE_REVISION, TARGET_REVISION,
                                                "MIGRATED", "ALREADY"}):
            raise DiagnosticFailure("container", "diagnostic_report_invalid")
        return report
    if (set(report) != {"ok", "stage", "error_class", "reason_code", "sqlstate",
                        "database_object", "exception_chain", "frames"}
            or report.get("stage") not in {"source", "database", "migrate"}
            or not isinstance(report.get("database_object"), dict)
            or set(report["database_object"]) - {"schema_name", "table_name", "column_name", "constraint_name"}
            or not isinstance(report.get("exception_chain"), list)
            or not isinstance(report.get("frames"), list)):
        raise DiagnosticFailure("container", "diagnostic_report_invalid")
    for name in (report.get("error_class"), *report["exception_chain"]):
        if not isinstance(name, str) or not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]{0,79}", name):
            raise DiagnosticFailure("container", "diagnostic_report_invalid")
    if report.get("reason_code") is not None and report["reason_code"] not in set(SAFE_REASON_CODES.values()):
        raise DiagnosticFailure("container", "diagnostic_report_invalid")
    if report.get("sqlstate") is not None and not re.fullmatch(r"[0-9A-Z]{5}", str(report["sqlstate"])):
        raise DiagnosticFailure("container", "diagnostic_report_invalid")
    for value in report["database_object"].values():
        if _safe_identifier(value) is None:
            raise DiagnosticFailure("container", "diagnostic_report_invalid")
    if len(report["frames"]) > 12:
        raise DiagnosticFailure("container", "diagnostic_report_invalid")
    for frame in report["frames"]:
        if (not isinstance(frame, dict) or set(frame) != {"file", "function", "line"}
                or not isinstance(frame["file"], str) or not re.fullmatch(r"[A-Za-z0-9_.-]{1,100}", frame["file"])
                or not isinstance(frame["function"], str)
                or not re.fullmatch(r"[A-Za-z0-9_<>=.-]{1,100}", frame["function"])
                or not isinstance(frame["line"], int) or frame["line"] < 0):
            raise DiagnosticFailure("container", "diagnostic_report_invalid")
    return report


def validate_journal(journal_path: Path, backup_root: Path, expected_manifest_sha: str) -> tuple[dict, Path]:
    for path in (journal_path, *journal_path.parents, backup_root, *backup_root.parents):
        if path.is_symlink():
            raise DiagnosticFailure("preflight", "linked_install_state")
    if not journal_path.is_file():
        raise DiagnosticFailure("preflight", "notification_journal_missing")
    try:
        journal = json.loads(journal_path.read_bytes())
    except (OSError, json.JSONDecodeError):
        raise DiagnosticFailure("preflight", "notification_journal_invalid") from None
    if journal.get("phase") != "failed-before-activation" or journal.get("activated"):
        raise DiagnosticFailure("preflight", "journal_not_failed_before_activation")
    if journal.get("manifest_sha256") != expected_manifest_sha:
        raise DiagnosticFailure("preflight", "notification_journal_manifest_mismatch")
    if os.name == "posix" and (journal_path.stat().st_uid != 0 or journal_path.stat().st_mode & 0o077):
        raise DiagnosticFailure("preflight", "notification_journal_permissions_mismatch")
    backup = Path(journal.get("backup", ""))
    if backup.parent != backup_root or not backup.name.startswith("before-0.20.0-"):
        raise DiagnosticFailure("preflight", "unexpected_backup_location")
    for path in (backup_root, backup, backup / "database-before.dump"):
        if path.is_symlink():
            raise DiagnosticFailure("preflight", "linked_protected_backup")
    dump = backup / "database-before.dump"
    if not dump.is_file() or dump.stat().st_size <= 0 or dump.stat().st_size > MAX_DUMP_BYTES:
        raise DiagnosticFailure("preflight", "protected_database_dump_missing_or_out_of_bounds")
    backup_info, dump_info = backup.stat(), dump.stat()
    if (not stat.S_ISDIR(backup_info.st_mode) or not stat.S_ISREG(dump_info.st_mode)
            or os.name == "posix" and (backup_info.st_uid != 0 or backup_info.st_mode & 0o077
                                        or dump_info.st_uid != 0 or dump_info.st_nlink != 1
                                        or dump_info.st_mode & 0o077)):
        raise DiagnosticFailure("preflight", "protected_backup_permissions_mismatch")
    free = shutil.disk_usage("/").free
    if free < max(MIN_FREE_BYTES, dump.stat().st_size * 5):
        raise DiagnosticFailure("preflight", "insufficient_free_disk_for_temporary_restore")
    return journal, backup


def resolve_compose_files(config: dict, deploy: Path = DEPLOY) -> list[Path]:
    environment = config.get("services", {}).get("api", {}).get("environment", {})
    configured = environment.get("COMPOSE_FILE", "")
    if configured and not isinstance(configured, str):
        raise DiagnosticFailure("preflight", "unsupported_compose_file_contract")
    if configured:
        names = configured.split(":")
    else:
        names = ["docker-compose.yml"]
        if (deploy / "docker-compose.override.yml").is_file():
            names.append("docker-compose.override.yml")
    if not names or any(not name for name in names):
        raise DiagnosticFailure("preflight", "unsupported_compose_file_contract")
    resolved = []
    base = deploy.resolve(strict=True)
    for name in names:
        candidate = Path(name)
        if not candidate.is_absolute():
            candidate = deploy / candidate
        if candidate.is_symlink():
            raise DiagnosticFailure("preflight", "linked_compose_file")
        candidate = candidate.resolve(strict=True)
        if not candidate.is_relative_to(base) or not candidate.is_file():
            raise DiagnosticFailure("preflight", "compose_file_outside_deployment_root")
        if candidate not in resolved:
            resolved.append(candidate)
    if not resolved:
        raise DiagnosticFailure("preflight", "compose_file_list_empty")
    return resolved


def make_compose_override(directory: Path, image: str = API_IMAGE) -> Path:
    override = directory / "diagnostic-image.override.json"
    data = json.dumps({"services": {"api": {"image": image}}}, separators=(",", ":")).encode()
    descriptor = os.open(override, os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_NOFOLLOW", 0), 0o600)
    with os.fdopen(descriptor, "wb") as stream:
        stream.write(data)
        stream.flush()
        os.fsync(stream.fileno())
    return override


def compose_prefix(files: list[Path], override: Path | None = None, deploy: Path = DEPLOY) -> list[str]:
    args = ["docker", "compose", "--project-directory", str(deploy)]
    for path in [*files, *([override] if override else [])]:
        args.extend(("-f", str(path)))
    return args


def compose_probe_command(prefix: list[str], *, running: bool) -> list[str]:
    if running:
        return [*prefix, "exec", "-T", "api", "python", "-"]
    return [*prefix, "run", "--rm", "--no-deps", "--pull", "never", "-T",
            "--entrypoint", "python", "api", "-"]


def run_command(args: list[str], *, cwd: Path = DEPLOY, data: bytes | None = None,
                stdin=None, timeout: int = 300, output=None,
                check: bool = True) -> subprocess.CompletedProcess:
    completed = subprocess.run(args, cwd=cwd, input=data, stdin=stdin,
                               stdout=output if output is not None else subprocess.PIPE,
                               stderr=subprocess.PIPE, timeout=timeout, check=False)
    if check and completed.returncode:
        tool = Path(args[0]).name
        stage = "docker_command" if tool.lower().startswith("docker") else "system_command"
        raise DiagnosticFailure(stage, "command_failed", command_exit=completed.returncode)
    return completed


def _read_json(path: Path, reason: str) -> dict:
    for item in (path, *path.parents):
        if item.is_symlink():
            raise DiagnosticFailure("preflight", "linked_install_state")
    try:
        return json.loads(path.read_bytes())
    except (OSError, json.JSONDecodeError):
        raise DiagnosticFailure("preflight", reason) from None


def _safe_live_baseline(helper_bytes: bytes, adapter: str, manifest: dict,
                        files: list[Path]) -> dict:
    prefix = compose_prefix(files)
    source_program = diagnostic_program(helper_bytes, adapter, manifest["container"], "source")
    database_program = diagnostic_program(helper_bytes, adapter, manifest["container"], "database")
    source_result = run_command(compose_probe_command(prefix, running=True), data=source_program,
                                timeout=120).stdout
    database_result = run_command(compose_probe_command(prefix, running=True), data=database_program,
                                  timeout=180).stdout
    source = parse_diagnostic_output(source_result)
    database = parse_diagnostic_output(database_result)
    if source != {"ok": True, "stage": "source", "value": "BASELINE"}:
        raise DiagnosticFailure("live_read_only_preflight", "installed_api_source_not_supported")
    if database != {"ok": True, "stage": "database", "value": BASELINE_REVISION}:
        raise DiagnosticFailure("live_read_only_preflight", "installed_database_not_exact_baseline")
    return {"api_source": "BASELINE", "database_revision": BASELINE_REVISION}


def load_pinned_helper(bundle: Path, manifest: dict) -> tuple[bytes, dict]:
    notification_name = "notification-0.20.0.tgz"
    archive_path = bundle / "pinned" / notification_name
    expected_archive = recovery.PINS[notification_name]
    if sha256_file(archive_path) != expected_archive:
        raise DiagnosticFailure("preflight", "official_notification_archive_hash_mismatch")
    try:
        with tarfile.open(archive_path, "r:gz") as archive:
            members = recovery.archive_members(archive)
            content = {}
            for member in members:
                stream = archive.extractfile(member)
                if stream is None:
                    raise DiagnosticFailure("preflight", "official_notification_archive_unreadable")
                content[member.name] = stream.read()
    except (OSError, tarfile.TarError, ValueError):
        raise DiagnosticFailure("preflight", "official_notification_archive_invalid") from None
    metadata = content.get("validation.json")
    expected_manifest = recovery.MANIFESTS[notification_name]
    if metadata is None or sha256_bytes(metadata) != expected_manifest:
        raise DiagnosticFailure("preflight", "official_notification_manifest_hash_mismatch")
    official = json.loads(metadata)
    expected_files = official.get("files_sha256", {}) | {"validation.json": expected_manifest}
    if set(content) != set(expected_files):
        raise DiagnosticFailure("preflight", "official_notification_archive_inventory_mismatch")
    if any(sha256_bytes(content[name]) != checksum for name, checksum in expected_files.items()):
        raise DiagnosticFailure("preflight", "official_notification_archive_member_hash_mismatch")
    helper = content.get("notification-container.py")
    if helper is None:
        raise DiagnosticFailure("preflight", "official_container_helper_missing")
    if official.get("container") != manifest.get("container"):
        raise DiagnosticFailure("preflight", "official_api_contract_mismatch")
    return helper, official


def _save_report(report: dict, backup: Path) -> Path:
    directory = backup / "diagnostics"
    for item in (backup, directory):
        if item.is_symlink():
            raise DiagnosticFailure("report", "linked_diagnostic_report_path")
    directory.mkdir(mode=0o700, exist_ok=True)
    directory.chmod(0o700)
    name = "r2-rehearsal-" + datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ") + "-" + uuid.uuid4().hex[:8] + ".json"
    path = directory / name
    encoded = (json.dumps(report, indent=2, sort_keys=True) + "\n").encode("utf-8")
    descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    with os.fdopen(descriptor, "wb") as stream:
        stream.write(encoded)
        stream.flush()
        os.fsync(stream.fileno())
    return path


def _create_database(prefix: list[str], database: str, runner: Callable = run_command) -> None:
    command = [*prefix, "exec", "-T", "db", "sh", "-c",
               'exec createdb -U "$POSTGRES_USER" -T template0 "$1"', "_", database]
    runner(command, timeout=120)


def _restore_database(prefix: list[str], database: str, dump: Path, runner: Callable = run_command) -> None:
    command = [*prefix, "exec", "-T", "db", "sh", "-c",
               'exec pg_restore --exit-on-error --single-transaction -U "$POSTGRES_USER" -d "$1"',
               "_", database]
    with dump.open("rb") as stream:
        runner(command, stdin=stream, timeout=1800)


def _drop_database(prefix: list[str], database: str, runner: Callable = run_command) -> bool:
    ordinary = [*prefix, "exec", "-T", "db", "sh", "-c",
                'exec dropdb --if-exists -U "$POSTGRES_USER" "$1"', "_", database]
    try:
        runner(ordinary, timeout=120)
        return True
    except (DiagnosticFailure, OSError, subprocess.TimeoutExpired):
        forced = [*prefix, "exec", "-T", "db", "sh", "-c",
                  'exec dropdb --force -U "$POSTGRES_USER" "$1"', "_", database]
        try:
            runner(forced, timeout=120)
            return True
        except (DiagnosticFailure, OSError, subprocess.TimeoutExpired):
            return False


def run_isolated_rehearsal(prefix: list[str], dump: Path, helper: bytes, adapter: str,
                           contract: dict, runner: Callable = run_command) -> dict:
    """Replay the exact migration against a disposable restore; always drop its DB."""
    database = "khaneyar_notification_restore_" + uuid.uuid4().hex
    if not re.fullmatch(r"khaneyar_notification_restore_[0-9a-f]{32}", database):
        raise DiagnosticFailure("preflight", "temporary_database_name_invalid")
    result = {"result": "not_run", "temporary_db_cleanup": "pending"}
    created = False
    try:
        # Set this before issuing createdb so even a client-side error after server-side
        # creation enters the DROP-if-exists cleanup path.
        created = True
        _create_database(prefix, database, runner)
        _restore_database(prefix, database, dump, runner)

        baseline_program = diagnostic_program(helper, adapter, contract, "database", database)
        baseline_completed = runner(compose_probe_command(prefix, running=False), cwd=DEPLOY,
                                    data=baseline_program, timeout=300)
        baseline_report = parse_diagnostic_output(baseline_completed.stdout)
        if (baseline_completed.returncode != 0
                or baseline_report != {"ok": True, "stage": "database", "value": BASELINE_REVISION}):
            result["result"] = "restored_backup_baseline_mismatch"
            result["isolated_database_probe"] = baseline_report
        else:
            migration_program = diagnostic_program(helper, adapter, contract, "migrate", database)
            completed = runner(compose_probe_command(prefix, running=False), cwd=DEPLOY,
                               data=migration_program, timeout=900, check=False)
            migration_report = parse_diagnostic_output(completed.stdout)
            expected_exit = 0 if migration_report.get("ok") else 10
            if completed.returncode != expected_exit:
                raise DiagnosticFailure("migration", "container_exit_did_not_match_report",
                                        command_exit=completed.returncode)
            result["isolated_migration"] = migration_report
            result["result"] = ("migration_passed_on_restored_copy" if migration_report.get("ok")
                                else "reproduced_failure")
    except DiagnosticFailure as error:
        result["result"] = "temporary_rehearsal_command_failed"
        result["failure"] = {"stage": error.stage, "reason_code": error.reason,
                             "command_exit": error.command_exit}
    except (OSError, subprocess.TimeoutExpired) as error:
        result["result"] = "temporary_rehearsal_command_failed"
        result["failure"] = exception_report(error, stage="temporary_rehearsal")
    except Exception as error:
        result["result"] = "temporary_rehearsal_command_failed"
        result["failure"] = exception_report(error, stage="temporary_rehearsal")
    finally:
        if created:
            result["temporary_db_cleanup"] = "ok" if _drop_database(prefix, database, runner) else "failed"
            if result["temporary_db_cleanup"] != "ok":
                result["temporary_database_for_cleanup"] = database
    return result


def _verify_r2_bundle(bundle: Path) -> dict:
    try:
        manifest = r2_verifier.verify_bundle(bundle)
    except Exception:
        raise DiagnosticFailure("preflight", "installed_r2_bundle_verification_failed") from None
    if manifest.get("tag") != "design-installer-v0.21.0-r2":
        raise DiagnosticFailure("preflight", "unexpected_r2_bundle_tag")
    if manifest.get("software_version") != "0.21.0" or manifest.get("management_version") != "0.4.4":
        raise DiagnosticFailure("preflight", "unexpected_r2_bundle_versions")
    return manifest


def _check_active_services() -> None:
    for service in ("docker.service", "khaneyar-management.service", "nginx.service"):
        try:
            run_command(["systemctl", "is-active", service], timeout=20)
        except (DiagnosticFailure, OSError, subprocess.TimeoutExpired):
            raise DiagnosticFailure("preflight", "required_service_not_active") from None


def run_diagnostic(*, bundle: Path = R2_BUNDLE) -> dict:
    """Run the historical migration rehearsal only on a disposable restored copy."""
    if os.geteuid() != 0:
        raise DiagnosticFailure("preflight", "root_required")
    for command in ("docker", "systemctl", "python3", "sha256sum"):
        if not shutil.which(command):
            raise DiagnosticFailure("preflight", "required_tool_missing")

    # The same canonical release locks protect the live baseline while all database
    # writes below target a unique temporary database.
    with recovery.acquire_locks():
        _check_active_services()
        manifest = _verify_r2_bundle(bundle)
        adapter_path = bundle / "design-schema-compatibility-r2.py"
        adapter = adapter_path.read_text(encoding="utf-8")
        helper_bytes, notification_manifest = load_pinned_helper(bundle, manifest)

        notif_journal_path = NOTIFICATION_STATE / "journal.json"
        _, backup = validate_journal(notif_journal_path, BACKUPS, NOTIFICATION_MANIFEST_SHA256)
        journal = _read_json(notif_journal_path, "notification_journal_invalid")
        dump = backup / "database-before.dump"
        if journal.get("backup") != str(backup):
            raise DiagnosticFailure("preflight", "backup_journal_path_mismatch")

        pwa_version = _read_json(PWA / "version.json", "pwa_version_file_invalid").get("version")
        management_version = _read_json(MANAGEMENT_WEB / "version.json", "management_version_file_invalid").get("version")
        if (pwa_version, management_version) != (BASELINE_PWA, BASELINE_MANAGEMENT):
            raise DiagnosticFailure("preflight", "installed_web_versions_not_expected_baseline")
        visual_journal = _read_json(VISUAL_STATE / "journal.json", "visual_baseline_journal_missing")
        if (visual_journal.get("phase"), visual_journal.get("manifest_sha256")) != (
                "completed", VISUAL_MANIFEST_SHA256):
            raise DiagnosticFailure("preflight", "visual_baseline_journal_not_exact")
        if (VISUAL_STATE.parent / "design-0.21.0" / "journal.json").exists():
            raise DiagnosticFailure("preflight", "design_release_journal_exists")

        config_result = run_command(["docker", "compose", "config", "--format", "json"],
                                    cwd=DEPLOY, timeout=120)
        try:
            config = json.loads(config_result.stdout)
        except (TypeError, json.JSONDecodeError):
            raise DiagnosticFailure("preflight", "compose_config_unreadable") from None
        compose_files = resolve_compose_files(config, DEPLOY)
        compose_root = compose_prefix(compose_files, deploy=DEPLOY)

        for service in ("db", "api"):
            result = run_command([*compose_root, "ps", "-q", service], cwd=DEPLOY, timeout=60)
            if not result.stdout.strip():
                raise DiagnosticFailure("preflight", "required_compose_container_not_running")
        try:
            image_id = run_command(["docker", "image", "inspect", API_IMAGE, "--format", "{{.Id}}"],
                                   cwd=DEPLOY, timeout=60).stdout.decode("utf-8", "replace").strip()
        except (DiagnosticFailure, OSError, subprocess.TimeoutExpired):
            raise DiagnosticFailure("preflight", "verified_api_image_missing") from None
        if not re.fullmatch(r"sha256:[0-9a-f]{64}", image_id):
            raise DiagnosticFailure("preflight", "verified_api_image_identity_invalid")

        # Inspect only a read-only baseline before restoring any data.
        live_result = _safe_live_baseline(helper_bytes, adapter, manifest, compose_files)
        report = {
            "schema": "kh-ky032-r2-diagnostic-v1",
            "started_at": datetime.now(timezone.utc).isoformat(),
            "r2_bundle_manifest_sha256": sha256_file(bundle / "validation.json"),
            "notification_manifest_sha256": NOTIFICATION_MANIFEST_SHA256,
            "live_baseline": {"pwa": pwa_version, "management": management_version, **live_result},
            "temporary_db_cleanup": "pending",
            "result": "not_run",
        }
        temporary_directory: tempfile.TemporaryDirectory | None = None
        try:
            temporary_directory = tempfile.TemporaryDirectory(prefix="khaneyar-r2-diag-", dir="/var/tmp")
            override = make_compose_override(Path(temporary_directory.name), API_IMAGE)
            compose_run_prefix = compose_prefix(compose_files, override, DEPLOY)
            image_program = diagnostic_program(helper_bytes, adapter, manifest["container"], "source")
            image_result = run_command(compose_probe_command(compose_run_prefix, running=False), cwd=DEPLOY,
                                        data=image_program, timeout=300).stdout
            image_report = parse_diagnostic_output(image_result)
            if image_report != {"ok": True, "stage": "source", "value": "NEW"}:
                report["result"] = "api_image_source_mismatch"
                report["isolated_image_probe"] = image_report
                raise DiagnosticFailure("image_probe", "verified_api_image_source_mismatch")
            report.update(run_isolated_rehearsal(compose_run_prefix, dump, helper_bytes, adapter,
                                                 manifest["container"]))
        except DiagnosticFailure as error:
            if report.get("result") == "not_run":
                report["result"] = "diagnostic_command_failed"
                report["failure"] = {"stage": error.stage, "reason_code": error.reason,
                                     "command_exit": error.command_exit}
        except (OSError, subprocess.TimeoutExpired) as error:
            report["result"] = "diagnostic_command_failed"
            report["failure"] = exception_report(error, stage="host_command")
        except Exception as error:
            report["result"] = "diagnostic_command_failed"
            report["failure"] = exception_report(error, stage="diagnostic_runtime")
        finally:
            report["temporary_override_cleanup"] = "ok"
            if temporary_directory is not None:
                try:
                    temporary_directory.cleanup()
                except OSError:
                    report["temporary_override_cleanup"] = "failed"

        report_path = _save_report(report, backup)
        report["report_path"] = str(report_path)
        print("R2 DIAGNOSTIC " + str(report.get("result")))
        print("R2 DIAGNOSTIC live baseline: PWA " + pwa_version + ", management " + management_version
              + ", API " + live_result["api_source"] + ", DB " + live_result["database_revision"])
        if "isolated_migration" in report:
            result = report["isolated_migration"]
            if result.get("ok"):
                print("R2 DIAGNOSTIC temporary restore migration: " + result.get("value", "unknown"))
            else:
                obj = result.get("database_object", {})
                extra = " ".join(key + "=" + value for key, value in sorted(obj.items()))
                print("R2 DIAGNOSTIC temporary restore error: class=" + result.get("error_class", "UnknownError")
                      + " sqlstate=" + str(result.get("sqlstate") or "none")
                      + " reason=" + str(result.get("reason_code") or "unclassified")
                      + (" " + extra if extra else ""))
        if report.get("temporary_db_cleanup") == "ok":
            print("R2 DIAGNOSTIC temporary database removed")
        elif report.get("temporary_db_cleanup") == "failed":
            print("R2 DIAGNOSTIC CLEANUP REQUIRED for temporary database "
                  + report.get("temporary_database_for_cleanup", "unknown"))
        print("R2 DIAGNOSTIC protected report: " + str(report_path))
        return report


def main() -> int:
    if os.geteuid() != 0 or len(sys.argv) != 1:
        raise SystemExit("Run the diagnostic-only package from the root VNC console without arguments")
    os.umask(0o077)
    try:
        report = run_diagnostic()
    except DiagnosticFailure as error:
        print("R2 DIAGNOSTIC STOPPED: " + error.reason)
        return 2
    return 0 if report.get("result") == "migration_passed_on_restored_copy" or report.get("result") == "reproduced_failure" else 1


if __name__ == "__main__":
    raise SystemExit(main())
