"""Run the generated diagnostic wrapper against a disposable native PostgreSQL cluster."""
from __future__ import annotations

import hashlib
import importlib.util
import json
import os
import socket
import subprocess
import sys
import tarfile
import tempfile
import uuid
from pathlib import Path

from sqlalchemy import create_engine, text
from sqlalchemy.engine import URL

ROOT = Path(__file__).resolve().parents[1]
BACKEND = ROOT / "backend"
PG = Path(os.environ["MANAGEMENT_TEST_PG_BIN"])
PINNED = ROOT.parents[2] / ".local-test/ky-032-installer-r1/source/.local-test/design-installer-r1/pinned"
BASELINE = "0042_meal_inventory_links"
TARGET = "0043_notification_openings"
BASELINE_SHA = "10e036dbdd520ef4c2fb09da68c72c7d6b80e252a1e96580787ff3db769616ab"
TARGET_SHA = "b13ffba6ed8a352e832c5113accd11e8429bdd54876990fea5d9be45d06451ef"
ARCHIVE_SHA = "20b80c6fba1fd8f1f75f8a41752576914ffa95f7938bad9bf33f4771a3a4f284"
MANIFEST_SHA = "c1805c61415e0e77e548cda0119ddbd1f5ee77e5e09e8359f891abeb24f7f7bc"
CREATE_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)


def load(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    if spec is None or spec.loader is None:
        raise RuntimeError("Required test module is unavailable")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


diagnostic = load("r2_diagnostic_postgres_under_test", ROOT / "backend/deploy/diagnose-design-installer-r2.py")
compat = load("r2_diagnostic_postgres_compat", ROOT / "backend/deploy/design-schema-compatibility-r2.py")


def run(args: list[str], *, timeout: int = 180, **kwargs):
    return subprocess.run(args, check=True, timeout=timeout, creationflags=CREATE_NO_WINDOW, **kwargs)


def main() -> int:
    archive_path = PINNED / "notification-0.20.0.tgz"
    if hashlib.sha256(archive_path.read_bytes()).hexdigest() != ARCHIVE_SHA:
        raise SystemExit("Official notification archive pin differs")
    with tarfile.open(archive_path, "r:gz") as archive:
        metadata_bytes = archive.extractfile("validation.json").read()
        helper_bytes = archive.extractfile("notification-container.py").read()
    if hashlib.sha256(metadata_bytes).hexdigest() != MANIFEST_SHA:
        raise SystemExit("Official notification manifest pin differs")
    official = json.loads(metadata_bytes)
    contract = official["container"]
    if (contract["baseline_schema_sha256"], contract["target_schema_sha256"]) != (BASELINE_SHA, TARGET_SHA):
        raise SystemExit("Pinned schema contract differs")

    report = {"passed": False, "disposable_cluster_only": True, "cleanup_exit_code": None, "checks": []}
    scratch_root = Path(os.environ.get("LOCALAPPDATA", tempfile.gettempdir())) / "Temp/opencode"
    scratch_root.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="design-r2-diagnostic-postgres-", dir=scratch_root) as temporary:
        scratch = Path(temporary)
        with socket.socket() as listener:
            listener.bind(("127.0.0.1", 0))
            port = listener.getsockname()[1]
        started = False
        temporary_database = "khaneyar_notification_restore_" + uuid.uuid4().hex
        system = None
        try:
            run([str(PG / "initdb.exe"), "-D", str(scratch / "data"), "-U", "postgres",
                 "--auth=trust", "--encoding=UTF8", "--locale=C"],
                stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
            run([str(PG / "pg_ctl.exe"), "-D", str(scratch / "data"), "-l", str(scratch / "postgres.log"),
                 "-o", f"-h 127.0.0.1 -p {port} -c timezone=UTC", "-w", "-t", "30", "start"],
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            started = True
            os.environ.update({
                "APP_ENV": "test", "DEBUG": "false", "PYTHONUTF8": "1",
                "FILE_SIGNING_SECRET": "r2-diagnostic-disposable-signing-secret",
                "DOCUMENT_ENCRYPTION_KEY": "MDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDA=",
                "RATE_LIMIT_SALT": "r2-diagnostic-disposable-rate-limit-salt",
                "STORAGE_DIR": str(scratch / "uploads"),
                "POSTGRES_USER": "postgres", "POSTGRES_PASSWORD": "",
            })
            sys.path.insert(0, str(BACKEND))
            from alembic import command
            from alembic.config import Config

            admin_url = URL.create("postgresql+psycopg", username="postgres", host="127.0.0.1",
                                   port=port, database="postgres")
            system = create_engine(admin_url, isolation_level="AUTOCOMMIT", hide_parameters=True)
            with system.connect() as connection:
                connection.exec_driver_sql(
                    "CREATE ROLE notification_app LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB")
                connection.exec_driver_sql("CREATE DATABASE r2_diag_baseline OWNER postgres")

            baseline_url = URL.create("postgresql+psycopg", username="postgres", host="127.0.0.1",
                                      port=port, database="r2_diag_baseline")
            config = Config(str(BACKEND / "alembic.ini"))
            config.set_main_option("script_location", str(BACKEND / "alembic"))
            config.attributes["migration_url"] = baseline_url.render_as_string(hide_password=False)
            command.upgrade(config, BASELINE)
            baseline_engine = create_engine(baseline_url, hide_parameters=True)
            try:
                with baseline_engine.begin() as connection:
                    connection.exec_driver_sql("GRANT USAGE,CREATE ON SCHEMA public TO notification_app")
                    connection.exec_driver_sql(
                        "GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO notification_app")
                    connection.exec_driver_sql(
                        "GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO notification_app")
                with baseline_engine.connect() as connection:
                    helper_module = load("r2_diagnostic_official_helper", ROOT / "backend/deploy/notification-container.py")
                    connection.exec_driver_sql("SET TRANSACTION READ ONLY")
                    raw_digest = helper_module.schema_digest(connection)
                    compatible_digest = compat.compatible_snapshot_digest(helper_module.schema_snapshot(connection))
                    assert raw_digest == BASELINE_SHA, raw_digest
                    assert compatible_digest == BASELINE_SHA, compatible_digest
            finally:
                baseline_engine.dispose()
            report["checks"].append("canonical untouched 0042 baseline matches exact pinned schema digest")

            with system.connect() as connection:
                connection.exec_driver_sql(
                    f'CREATE DATABASE "{temporary_database}" OWNER postgres TEMPLATE r2_diag_baseline')

            adapter = (ROOT / "backend/deploy/design-schema-compatibility-r2.py").read_text(encoding="utf-8")
            test_url = URL.create("postgresql+psycopg", username="postgres", host="127.0.0.1",
                                  port=port, database=temporary_database).render_as_string(hide_password=False)
            adapter += f'''\ndef source_state(contract, root=None):\n    return "NEW"\ndef database_engine(database=None):\n    from sqlalchemy import create_engine\n    from sqlalchemy.engine import make_url\n    if not isinstance(database, str) or not database.startswith("khaneyar_notification_restore_"):\n        raise ValueError("Unexpected disposable diagnostic database")\n    url = make_url({test_url!r}).set(database=database)\n    return create_engine(url, hide_parameters=True), "notification_app"\n'''
            program = diagnostic.diagnostic_program(helper_bytes, adapter, contract, "migrate", temporary_database)
            first = subprocess.run([sys.executable, "-"], cwd=BACKEND, input=program,
                                   capture_output=True, timeout=300, check=False, creationflags=CREATE_NO_WINDOW)
            first_report = diagnostic.parse_diagnostic_output(first.stdout)
            if first.returncode != 0 or first_report != {"ok": True, "stage": "migrate", "value": "MIGRATED"}:
                raise AssertionError("Generated diagnostic wrapper failed isolated migration")
            report["checks"].append("generated scrubbed wrapper runs the exact guarded 0043 migration on the restored copy")

            repeat_program = diagnostic.diagnostic_program(helper_bytes, adapter, contract, "migrate", temporary_database)
            repeat = subprocess.run([sys.executable, "-"], cwd=BACKEND, input=repeat_program,
                                    capture_output=True, timeout=300, check=False, creationflags=CREATE_NO_WINDOW)
            repeat_report = diagnostic.parse_diagnostic_output(repeat.stdout)
            if repeat.returncode != 0 or repeat_report != {"ok": True, "stage": "migrate", "value": "ALREADY"}:
                raise AssertionError("Generated diagnostic wrapper is not idempotent")
            report["checks"].append("generated wrapper confirms idempotency and returns only the allowlisted status")

            migrated = create_engine(URL.create("postgresql+psycopg", username="postgres", host="127.0.0.1",
                                                port=port, database=temporary_database), hide_parameters=True)
            try:
                with migrated.connect() as connection:
                    revision = connection.scalar(text("SELECT version_num FROM alembic_version"))
                    target_digest = helper_module.schema_digest(connection)
                assert revision == TARGET, revision
                assert target_digest == TARGET_SHA, target_digest
            finally:
                migrated.dispose()
            report["checks"].append("temporary restored copy reaches the exact pinned target digest")

            with baseline_engine.connect() as connection:
                assert connection.scalar(text("SELECT version_num FROM alembic_version")) == BASELINE
                assert helper_module.schema_digest(connection) == BASELINE_SHA
            report["checks"].append("original canonical baseline database remains unchanged at 0042")
            report["passed"] = True
        finally:
            if system is not None:
                try:
                    with system.connect() as connection:
                        connection.exec_driver_sql(f'DROP DATABASE IF EXISTS "{temporary_database}" WITH (FORCE)')
                        connection.exec_driver_sql('DROP DATABASE IF EXISTS r2_diag_baseline WITH (FORCE)')
                finally:
                    system.dispose()
            if started:
                stopped = subprocess.run([str(PG / "pg_ctl.exe"), "-D", str(scratch / "data"), "-m", "fast",
                                          "-w", "-t", "30", "stop"], stdout=subprocess.DEVNULL,
                                         stderr=subprocess.PIPE, timeout=45, creationflags=CREATE_NO_WINDOW, check=False)
                report["cleanup_exit_code"] = stopped.returncode
                if stopped.returncode:
                    raise RuntimeError("Disposable PostgreSQL failed to stop")

    output = Path(os.environ.get("LOCALAPPDATA", tempfile.gettempdir())) / "Temp/opencode/design-r2-diagnostic-postgres-report.json"
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, indent=2))
    return 0 if report["passed"] and report["cleanup_exit_code"] == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
