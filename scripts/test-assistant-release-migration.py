"""Rehearse only 0044 in a fresh disposable cluster, including member RLS and rollback."""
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
common = Path(subprocess.check_output(["git", "rev-parse", "--path-format=absolute", "--git-common-dir"], text=True).strip()).parent
binary = Path(json.loads((common / ".local-test/config.json").read_text(encoding="utf-8-sig"))["PgBin"])
cluster = Path(tempfile.mkdtemp(prefix="ky026-release-migration-", dir=Path(os.environ["LOCALAPPDATA"]) / "Temp/opencode"))
with socket.socket() as listener:
    listener.bind(("127.0.0.1", 0))
    port = listener.getsockname()[1]
flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
result = {"passed": False, "checks": [], "production_data": False}
started = False


def run(args):
    subprocess.run(args, check=True, timeout=180, creationflags=flags,
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


try:
    run([str(binary / "initdb.exe"), "-D", str(cluster / "data"), "-U", "postgres", "--auth=trust", "--encoding=UTF8", "--locale=C"])
    run([str(binary / "pg_ctl.exe"), "-D", str(cluster / "data"), "-l", str(cluster / "postgres.log"), "-o", f"-h 127.0.0.1 -p {port} -c timezone=UTC", "-w", "-t", "30", "start"])
    started = True
    sys.path.insert(0, str(BACKEND))
    os.environ.update(APP_ENV="test", DEBUG="false", FILE_SIGNING_SECRET="synthetic-migration-signing",
                      DATABASE_URL=f"postgresql+psycopg://test_app@127.0.0.1:{port}/assistant_migration",
                      STORAGE_DIR=str(cluster / "uploads"))
    from sqlalchemy import create_engine, text
    from alembic import command
    from alembic.config import Config
    url = f"postgresql+psycopg://postgres@127.0.0.1:{port}"
    bootstrap = create_engine(url + "/postgres", isolation_level="AUTOCOMMIT")
    with bootstrap.connect() as connection:
        connection.exec_driver_sql("CREATE ROLE test_app LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB")
        connection.exec_driver_sql("CREATE DATABASE assistant_migration OWNER postgres")
    bootstrap.dispose()
    admin_url = url + "/assistant_migration"
    cfg = Config(str(BACKEND / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND / "alembic"))
    cfg.attributes["migration_url"] = admin_url
    command.upgrade(cfg, "0043_notification_openings")
    spec = importlib.util.spec_from_file_location("assistant_release_migration", BACKEND / "deploy/assistant-release-container.py")
    helper = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(helper)
    engine = create_engine(admin_url, hide_parameters=True)
    fa, fb = "11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"
    ma, mb = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
    with engine.begin() as connection:
        connection.exec_driver_sql("GRANT USAGE ON SCHEMA public TO test_app")
        connection.execute(text("INSERT INTO families(id,name,code) VALUES (:fa,'A','A'),(:fb,'B','B')"), {"fa": fa, "fb": fb})
        connection.execute(text("INSERT INTO members(id,family_id,name) VALUES (:ma,:fa,'A'),(:mb,:fa,'B')"), {"fa": fa, "ma": ma, "mb": mb})
        baseline = helper.schema_digest(connection)
    contract = {"baseline_schema_sha256": baseline}
    # Prove unexpected baseline fails closed without adding a table or revision.
    try:
        helper.migrate(engine, "test_app", BACKEND, {"baseline_schema_sha256": "0" * 64})
    except ValueError:
        result["checks"].append("unexpected schema rejected before migration")
    else:
        raise AssertionError("Unexpected baseline accepted")
    assert helper.migrate(engine, "test_app", BACKEND, contract) == "MIGRATED"
    with engine.connect() as connection:
        target = helper.schema_digest(connection)
        helper.preferences_state(connection, "test_app", helper.REVISION)
    contract["target_schema_sha256"] = target
    assert helper.migrate(engine, "test_app", BACKEND, contract) == "ALREADY"
    result["checks"].append("one additive migration with old data/catalog preserved and idempotent replay")
    app = create_engine(os.environ["DATABASE_URL"], hide_parameters=True)
    with app.begin() as connection:
        connection.execute(text("SELECT set_config('app.family_id',:id,true)"), {"id": fa})
        connection.execute(text("SELECT set_config('app.document_member_id',:id,true)"), {"id": ma})
        connection.execute(text("INSERT INTO assistant_preferences(family_id,member_id) VALUES (:fa,:ma)"), {"fa": fa, "ma": ma})
        assert connection.scalar(text("SELECT count(*) FROM assistant_preferences")) == 1
        connection.execute(text("SELECT set_config('app.document_member_id',:id,true)"), {"id": mb})
        assert connection.scalar(text("SELECT count(*) FROM assistant_preferences")) == 0
        connection.execute(text("SELECT set_config('app.family_id',:id,true)"), {"id": fb})
        assert connection.scalar(text("SELECT count(*) FROM assistant_preferences")) == 0
    result["checks"].append("restricted role; forced RLS isolates both members and families")
    with engine.connect() as connection:
        helper.preferences_state(connection, "test_app", helper.REVISION, contract)
    app.dispose()
    engine.dispose()
    result.update(passed=True, baseline_schema_sha256=baseline, target_schema_sha256=target)
finally:
    if started:
        run([str(binary / "pg_ctl.exe"), "-D", str(cluster / "data"), "-m", "fast", "-w", "-t", "30", "stop"])
    result["temporary_cluster_stopped"] = True
    out = ROOT / ".local-test/assistant-release/migration-test.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(result, indent=2))
