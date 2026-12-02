"""Exercise exact and legacy-named 0042→0043 paths on a disposable local cluster."""
from __future__ import annotations

import importlib.util
import json
import os
import socket
import subprocess
import sys
import tempfile
from pathlib import Path

from sqlalchemy import create_engine, text
from sqlalchemy.engine import URL

ROOT = Path(__file__).resolve().parents[1]
PG = Path(os.environ["MANAGEMENT_TEST_PG_BIN"])
BASELINE = "0042_meal_inventory_links"
REVISION = "0043_notification_openings"
BASELINE_SHA = "10e036dbdd520ef4c2fb09da68c72c7d6b80e252a1e96580787ff3db769616ab"
TARGET_SHA = "b13ffba6ed8a352e832c5113accd11e8429bdd54876990fea5d9be45d06451ef"
flag = getattr(subprocess, "CREATE_NO_WINDOW", 0)


def module(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


helper = module("r2_notification_helper", ROOT / "backend/deploy/notification-container.py")
compat = module("r2_schema_compat", ROOT / "backend/deploy/design-schema-compatibility-r2.py")


def run(args, **kwargs):
    return subprocess.run(args, check=True, timeout=180, creationflags=flag, **kwargs)


report = {"passed": False, "disposable_cluster_only": True, "cleanup_exit_code": None, "checks": []}
scratch_root = Path(os.environ.get("LOCALAPPDATA", tempfile.gettempdir())) / "Temp/opencode"
scratch_root.mkdir(parents=True, exist_ok=True)
with tempfile.TemporaryDirectory(prefix="design-r2-schema-test-", dir=scratch_root) as temporary:
    scratch = Path(temporary)
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
    started = False
    try:
        run([str(PG / "initdb.exe"), "-D", str(scratch / "data"), "-U", "postgres",
             "--auth=trust", "--encoding=UTF8", "--locale=C"], stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
        run([str(PG / "pg_ctl.exe"), "-D", str(scratch / "data"), "-l", str(scratch / "postgres.log"),
             "-o", f"-h 127.0.0.1 -p {port} -c timezone=UTC", "-w", "-t", "30", "start"],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        started = True

        os.environ.update({"APP_ENV": "test", "DEBUG": "false", "PYTHONUTF8": "1",
                           "FILE_SIGNING_SECRET": "r2-disposable-signing-secret",
                           "DOCUMENT_ENCRYPTION_KEY": "MDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDA=",
                           "RATE_LIMIT_SALT": "r2-disposable-rate-limit-salt",
                           "STORAGE_DIR": str(scratch / "uploads"),
                           "POSTGRES_USER": "postgres", "POSTGRES_PASSWORD": ""})
        backend = ROOT / "backend"
        sys.path.insert(0, str(backend))
        from alembic import command
        from alembic.config import Config

        admin_url = URL.create("postgresql+psycopg", username="postgres", host="127.0.0.1",
                               port=port, database="postgres")
        system = create_engine(admin_url, isolation_level="AUTOCOMMIT", hide_parameters=True)
        try:
            with system.connect() as connection:
                connection.exec_driver_sql(
                    "CREATE ROLE notification_app LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB")
                connection.exec_driver_sql("CREATE DATABASE r2_canonical OWNER postgres")
        finally:
            system.dispose()

        db_url = URL.create("postgresql+psycopg", username="postgres", host="127.0.0.1",
                            port=port, database="r2_canonical")
        cfg = Config(str(backend / "alembic.ini"))
        cfg.set_main_option("script_location", str(backend / "alembic"))
        cfg.attributes["migration_url"] = db_url.render_as_string(hide_password=False)
        command.upgrade(cfg, BASELINE)

        admin = create_engine(db_url, hide_parameters=True)
        try:
            with admin.begin() as connection:
                connection.exec_driver_sql("GRANT USAGE,CREATE ON SCHEMA public TO notification_app")
                connection.exec_driver_sql("GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO notification_app")
                connection.exec_driver_sql("GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO notification_app")
                family_a, family_b = "11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"
                member_a, member_b = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
                connection.execute(text("INSERT INTO families(id,name,code) VALUES (:id,'A','A')"), {"id": family_a})
                connection.execute(text("INSERT INTO families(id,name,code) VALUES (:id,'B','B')"), {"id": family_b})
                connection.execute(text("INSERT INTO members(id,family_id,name) VALUES (:id,:family,'A')"),
                                   {"id": member_a, "family": family_a})
                connection.execute(text("INSERT INTO members(id,family_id,name) VALUES (:id,:family,'B')"),
                                   {"id": member_b, "family": family_a})

            # PostgreSQL forbids cloning a template database while any session,
            # including an idle SQLAlchemy pool connection, remains attached.
            admin.dispose()
            with system.connect() as connection:
                connection.exec_driver_sql("CREATE DATABASE r2_legacy OWNER postgres TEMPLATE r2_canonical")

            with admin.connect() as connection:
                connection.exec_driver_sql("SET TRANSACTION READ ONLY")
                self_digest = helper.schema_digest(connection)
                assert self_digest == BASELINE_SHA, self_digest
                assert compat.compatible_snapshot_digest(helper.schema_snapshot(connection)) == BASELINE_SHA
                report["checks"].append("exact canonical baseline retains original raw digest")

            legacy_url = db_url.set(database="r2_legacy")
            legacy = create_engine(legacy_url, hide_parameters=True)
            try:
                with legacy.begin() as connection:
                    for table, groups in compat.ALIASES.items():
                        for old, canonical in groups["constraints"].items():
                            connection.exec_driver_sql(
                                f'ALTER TABLE public."{table}" RENAME CONSTRAINT "{canonical}" TO "{old}"')
                with legacy.connect() as connection:
                    connection.exec_driver_sql("SET TRANSACTION READ ONLY")
                    raw = helper.schema_snapshot(connection)
                    assert helper.schema_digest(connection) != BASELINE_SHA
                    assert compat.compatible_snapshot_digest(raw) == BASELINE_SHA
                    report["checks"].append("all 25 exact aliases normalize to the unchanged full baseline digest")
            finally:
                legacy.dispose()

            with system.connect() as connection:
                connection.exec_driver_sql("CREATE DATABASE r2_bad_definition OWNER postgres TEMPLATE r2_legacy")
                connection.exec_driver_sql("CREATE DATABASE r2_unknown_name OWNER postgres TEMPLATE r2_legacy")

            bad_url = db_url.set(database="r2_bad_definition")
            bad = create_engine(bad_url, hide_parameters=True)
            try:
                with bad.begin() as connection:
                    connection.exec_driver_sql(
                        'ALTER TABLE public.support_ai_counters DROP CONSTRAINT support_ai_input_requests_valid')
                    connection.exec_driver_sql(
                        'ALTER TABLE public.support_ai_counters ADD CONSTRAINT support_ai_input_requests_valid '
                        'CHECK (input_token_requests >= 0)')
                with bad.connect() as connection:
                    connection.exec_driver_sql("SET TRANSACTION READ ONLY")
                    try:
                        compat.compatible_snapshot_digest(helper.schema_snapshot(connection))
                    except ValueError:
                        report["checks"].append("changed CHECK semantics rejected after name canonicalization")
                    else:
                        raise AssertionError("Changed CHECK semantics were accepted")
            finally:
                bad.dispose()

            unknown_url = db_url.set(database="r2_unknown_name")
            unknown = create_engine(unknown_url, hide_parameters=True)
            try:
                with unknown.begin() as connection:
                    connection.exec_driver_sql(
                        'ALTER TABLE public.support_ai_counters RENAME CONSTRAINT support_ai_input_requests_valid '
                        'TO support_ai_unapproved_name')
                with unknown.connect() as connection:
                    connection.exec_driver_sql("SET TRANSACTION READ ONLY")
                    try:
                        compat.compatible_snapshot_digest(helper.schema_snapshot(connection))
                    except ValueError:
                        report["checks"].append("unknown constraint alias rejected")
                    else:
                        raise AssertionError("Unknown name was accepted")
            finally:
                unknown.dispose()

            target_pin = {"baseline_schema_sha256": BASELINE_SHA, "target_schema_sha256": TARGET_SHA}
            official_digest = helper.schema_digest
            helper.schema_digest = lambda connection: compat.compatible_snapshot_digest(
                helper.schema_snapshot(connection))
            try:
                assert helper.migrate(legacy, "notification_app", backend, target_pin) == "MIGRATED"
                assert helper.migrate(legacy, "notification_app", backend, target_pin) == "ALREADY"
                with legacy.connect() as connection:
                    revision = connection.scalar(text("SELECT version_num FROM alembic_version"))
                    target_digest = helper.schema_digest(connection)
                    assert revision == REVISION, revision
                    assert target_digest == TARGET_SHA, target_digest
                    relation = connection.scalar(text("SELECT to_regclass('public.notification_openings')"))
                    assert relation == "notification_openings"
                report["checks"].append("official 0043 migrate/idempotency and exact target digest under the allowlisted profile")
            finally:
                helper.schema_digest = official_digest

            app_url = URL.create("postgresql+psycopg", username="notification_app", host="127.0.0.1",
                                 port=port, database="r2_legacy")
            app = create_engine(app_url, hide_parameters=True)
            try:
                with app.begin() as connection:
                    connection.execute(text("SELECT set_config('app.family_id',:v,true)"), {"v": family_a})
                    connection.execute(text("SELECT set_config('app.notification_member_id',:v,true)"), {"v": member_a})
                    connection.execute(text("INSERT INTO notification_openings(family_id,member_id,key) "
                                            "VALUES (:f,:m,'r2:probe:1')"), {"f": family_a, "m": member_a})
                with app.connect() as connection:
                    with connection.begin():
                        connection.execute(text("SELECT set_config('app.family_id',:v,true)"), {"v": family_a})
                        connection.execute(text("SELECT set_config('app.notification_member_id',:v,true)"), {"v": member_a})
                        assert connection.scalar(text("SELECT count(*) FROM notification_openings")) == 1
                        connection.execute(text("SELECT set_config('app.notification_member_id',:v,true)"), {"v": member_b})
                        assert connection.scalar(text("SELECT count(*) FROM notification_openings")) == 0
                        connection.execute(text("SELECT set_config('app.family_id',:v,true)"), {"v": family_b})
                        assert connection.scalar(text("SELECT count(*) FROM notification_openings")) == 0
                report["checks"].append("restricted application role and member/family RLS remain effective")
            finally:
                app.dispose()

            with admin.connect() as connection:
                assert connection.scalar(text("SELECT version_num FROM alembic_version")) == BASELINE
                assert helper.schema_digest(connection) == BASELINE_SHA
            report["checks"].append("canonical baseline DB remains at 0042 with exact original digest")
            report["passed"] = True
        finally:
            admin.dispose()
    finally:
        if started:
            stopped = subprocess.run([str(PG / "pg_ctl.exe"), "-D", str(scratch / "data"), "-m", "fast",
                                      "-w", "-t", "30", "stop"], stdout=subprocess.DEVNULL,
                                     stderr=subprocess.PIPE, timeout=45, creationflags=flag, check=False)
            report["cleanup_exit_code"] = stopped.returncode
            if stopped.returncode:
                raise RuntimeError("Disposable PostgreSQL failed to stop; preserve diagnostics")

output = Path(os.environ.get("LOCALAPPDATA", tempfile.gettempdir())) / "Temp/opencode/design-r2-postgres-report.json"
output.parent.mkdir(parents=True, exist_ok=True)
output.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
print(json.dumps(report, indent=2))
if not report["passed"] or report["cleanup_exit_code"] != 0:
    raise SystemExit(1)
