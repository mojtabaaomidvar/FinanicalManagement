"""Exercise the packaged 0042→0043 migration against a fresh disposable PostgreSQL cluster."""
from __future__ import annotations

import importlib.util
import json
import os
import socket
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BACKEND = ROOT / "backend"
binary_value = os.environ.get("MANAGEMENT_TEST_PG_BIN", "")
binary = Path(binary_value)
if not binary_value or not (binary / "initdb.exe").is_file():
    raise SystemExit("Set MANAGEMENT_TEST_PG_BIN to isolated PostgreSQL binaries; no existing database is used.")

scratch = Path(os.environ.get("LOCALAPPDATA", tempfile.gettempdir())) / "Temp/opencode"
scratch.mkdir(parents=True, exist_ok=True)
flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)


def run(args, **kwargs):
    return subprocess.run(args, check=True, timeout=180, creationflags=flags, **kwargs)


with tempfile.TemporaryDirectory(prefix="notification-release-test-", dir=scratch) as temporary:
    cluster = Path(temporary)
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
    started = False
    result = {"passed": False, "checks": [], "cleanup_exit_code": None}
    try:
        run([str(binary / "initdb.exe"), "-D", str(cluster / "data"), "-U", "postgres",
             "--auth=trust", "--encoding=UTF8", "--locale=C"],
            stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
        run([str(binary / "pg_ctl.exe"), "-D", str(cluster / "data"), "-l", str(cluster / "postgres.log"),
             "-o", f"-h 127.0.0.1 -p {port} -c timezone=UTC", "-w", "-t", "30", "start"],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        started = True

        sys.path.insert(0, str(BACKEND))
        os.environ.update({
            "APP_ENV": "test", "DEBUG": "false", "PYTHONUTF8": "1",
            "FILE_SIGNING_SECRET": "test-only-signing-secret",
            "DOCUMENT_ENCRYPTION_KEY": "MDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDA=",
            "RATE_LIMIT_SALT": "test-only-rate-limit-salt",
            "STORAGE_DIR": str(cluster / "uploads"),
            "POSTGRES_USER": "postgres", "POSTGRES_PASSWORD": "", "POSTGRES_DB": "notification_release_test",
        })
        os.environ["DATABASE_URL"] = f"postgresql+psycopg://notification_app@127.0.0.1:{port}/notification_release_test"
        from alembic import command
        from alembic.config import Config
        from sqlalchemy import create_engine, text
        from sqlalchemy.engine import URL

        admin_postgres = create_engine(URL.create("postgresql+psycopg", username="postgres", host="127.0.0.1",
                                                   port=port, database="postgres"), isolation_level="AUTOCOMMIT")
        try:
            with admin_postgres.connect() as connection:
                connection.exec_driver_sql("CREATE ROLE notification_app LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB")
                connection.exec_driver_sql("CREATE DATABASE notification_release_test OWNER postgres")
        finally:
            admin_postgres.dispose()

        admin_url = URL.create("postgresql+psycopg", username="postgres", host="127.0.0.1", port=port,
                               database="notification_release_test")
        cfg = Config(str(BACKEND / "alembic.ini"))
        cfg.set_main_option("script_location", str(BACKEND / "alembic"))
        cfg.attributes["migration_url"] = admin_url.render_as_string(hide_password=False)
        command.upgrade(cfg, "0042_meal_inventory_links")
        admin = create_engine(admin_url, hide_parameters=True)
        try:
            with admin.begin() as connection:
                connection.exec_driver_sql("GRANT USAGE,CREATE ON SCHEMA public TO notification_app")
                connection.exec_driver_sql("GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO notification_app")
                connection.exec_driver_sql("GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO notification_app")
                connection.exec_driver_sql("CREATE TABLE notification_release_probe (id integer primary key, value text not null)")
                connection.exec_driver_sql("INSERT INTO notification_release_probe VALUES (1,'retained')")
                family_a, family_b = "11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"
                member_a, member_b = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
                connection.execute(text("INSERT INTO families(id,name,code) VALUES (:id,'A','A')"), {"id": family_a})
                connection.execute(text("INSERT INTO families(id,name,code) VALUES (:id,'B','B')"), {"id": family_b})
                connection.execute(text("INSERT INTO members(id,family_id,name) VALUES (:id,:family,'A')"),
                                   {"id": member_a, "family": family_a})
                connection.execute(text("INSERT INTO members(id,family_id,name) VALUES (:id,:family,'B')"),
                                   {"id": member_b, "family": family_a})
                connection.exec_driver_sql("GRANT SELECT,INSERT ON notification_release_probe TO notification_app")

            spec = importlib.util.spec_from_file_location("notification_release_container",
                                                          ROOT / "backend/deploy/notification-container.py")
            helper = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(helper)
            os.environ["POSTGRES_DB"] = "notification_release_test"
            with admin.connect() as connection:
                baseline_schema = helper.schema_digest(connection)
            admin.dispose()
            postgres_engine = create_engine(URL.create("postgresql+psycopg", username="postgres", host="127.0.0.1",
                                                       port=port, database="postgres"), isolation_level="AUTOCOMMIT")
            rehearsal_db = "notification_rehearsal_test"
            with postgres_engine.connect() as connection:
                connection.exec_driver_sql("CREATE DATABASE " + rehearsal_db + " TEMPLATE notification_release_test")
            rehearsal_url = URL.create("postgresql+psycopg", username="postgres", host="127.0.0.1", port=port,
                                       database=rehearsal_db)
            rehearsal_engine = create_engine(rehearsal_url, hide_parameters=True)
            try:
                rehearsal_contract = {"baseline_schema_sha256": baseline_schema}
                assert helper.migrate(rehearsal_engine, "notification_app", BACKEND, rehearsal_contract) == "MIGRATED"
                with rehearsal_engine.connect() as connection:
                    target_schema = helper.schema_digest(connection)
            finally:
                rehearsal_engine.dispose()
            with postgres_engine.connect() as connection:
                connection.exec_driver_sql("DROP DATABASE " + rehearsal_db)
            postgres_engine.dispose()
            admin = create_engine(admin_url, hide_parameters=True)
            contract = {"baseline_schema_sha256": baseline_schema, "target_schema_sha256": target_schema}
            assert helper.migrate(admin, "notification_app", BACKEND, contract) == "MIGRATED"
            assert helper.migrate(admin, "notification_app", BACKEND, contract) == "ALREADY"
            with admin.connect() as connection:
                assert connection.scalar(text("SELECT version_num FROM alembic_version")) == helper.REVISION
                assert connection.execute(text("SELECT value FROM notification_release_probe WHERE id=1")).scalar_one() == "retained"
                family_a = connection.execute(text("SELECT id FROM families WHERE code='A'")).scalar_one()
                family_b = connection.execute(text("SELECT id FROM families WHERE code='B'")).scalar_one()
                member_a = connection.execute(text("SELECT id FROM members WHERE name='A'")).scalar_one()
                member_b = connection.execute(text("SELECT id FROM members WHERE name='B'")).scalar_one()

            app_url = URL.create("postgresql+psycopg", username="notification_app", host="127.0.0.1", port=port,
                                 database="notification_release_test")
            app_engine = create_engine(app_url, hide_parameters=True)
            try:
                with app_engine.begin() as connection:
                    connection.execute(text("SELECT set_config('app.family_id',:value,true)"), {"value": str(family_a)})
                    connection.execute(text("SELECT set_config('app.notification_member_id',:value,true)"), {"value": str(member_a)})
                    connection.execute(text("INSERT INTO notification_openings(family_id,member_id,key) "
                                            "VALUES (:family,:member,'probe:event:1')"),
                                       {"family": family_a, "member": member_a})
                with app_engine.connect() as connection:
                    with connection.begin():
                        connection.execute(text("SELECT set_config('app.family_id',:value,true)"), {"value": str(family_a)})
                        connection.execute(text("SELECT set_config('app.notification_member_id',:value,true)"), {"value": str(member_a)})
                        assert connection.scalar(text("SELECT count(*) FROM notification_openings")) == 1
                        connection.execute(text("SELECT set_config('app.notification_member_id',:value,true)"), {"value": str(member_b)})
                        assert connection.scalar(text("SELECT count(*) FROM notification_openings")) == 0
                        connection.execute(text("SELECT set_config('app.family_id',:value,true)"), {"value": str(family_b)})
                        assert connection.scalar(text("SELECT count(*) FROM notification_openings")) == 0
                result["checks"] = ["migration rehearsal from exact 0042 baseline", "migration idempotency",
                                    "existing probe data preserved", "RLS isolated by family and member",
                                    "restricted grants and target schema verified"]
                result["baseline_schema_sha256"] = baseline_schema
                result["target_schema_sha256"] = target_schema
                result["passed"] = True
            finally:
                app_engine.dispose()
        finally:
            admin.dispose()
    finally:
        if started:
            stopped = subprocess.run([str(binary / "pg_ctl.exe"), "-D", str(cluster / "data"), "-m", "fast",
                                       "-w", "-t", "30", "stop"], stdout=subprocess.DEVNULL,
                                      stderr=subprocess.PIPE, timeout=45, creationflags=flags, check=False)
            result["cleanup_exit_code"] = stopped.returncode
            if stopped.returncode != 0:
                status = subprocess.run([str(binary / "pg_ctl.exe"), "-D", str(cluster / "data"), "status"],
                                        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                        timeout=15, creationflags=flags, check=False)
                result["cluster_absent_after_cleanup"] = status.returncode != 0
        output = ROOT / ".local-test/notification-release/migration-test.json"
        output.parent.mkdir(parents=True, exist_ok=True)
        output.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(result, indent=2))
    if not result["passed"] or (result["cleanup_exit_code"] != 0 and not result.get("cluster_absent_after_cleanup")):
        raise SystemExit(1)
