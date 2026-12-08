"""Fresh PostgreSQL rehearsal for exactly0045, rollback and known0044 naming variants."""
import importlib.util
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
BACKEND = ROOT / "backend"
common = Path(subprocess.check_output(["git", "rev-parse", "--path-format=absolute", "--git-common-dir"], text=True).strip()).parent
binary = Path(json.loads((common / ".local-test/config.json").read_text(encoding="utf-8-sig"))["PgBin"])
cluster = Path(tempfile.mkdtemp(prefix="ky004-release-migration-", dir=Path(os.environ["LOCALAPPDATA"]) / "Temp/opencode"))
with socket.socket() as listener:
    listener.bind(("127.0.0.1", 0))
    port = listener.getsockname()[1]
flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
result, started = {"passed": False, "production_data": False, "checks": []}, False


def run(args):
    subprocess.run(args, check=True, timeout=180, creationflags=flags, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


try:
    run([str(binary / "initdb.exe"), "-D", str(cluster / "data"), "-U", "postgres", "--auth=trust", "--encoding=UTF8", "--locale=C"])
    run([str(binary / "pg_ctl.exe"), "-D", str(cluster / "data"), "-l", str(cluster / "postgres.log"), "-o", f"-h 127.0.0.1 -p {port} -c timezone=UTC", "-w", "-t", "30", "start"])
    started = True
    sys.path.insert(0, str(BACKEND))
    os.environ.update(APP_ENV="test", DEBUG="false", DATABASE_URL=f"postgresql+psycopg://test_app@127.0.0.1:{port}/savings_migration", FILE_SIGNING_SECRET="synthetic-signing")
    from sqlalchemy import create_engine, text
    from alembic import command
    from alembic.config import Config
    bootstrap = create_engine(f"postgresql+psycopg://postgres@127.0.0.1:{port}/postgres", isolation_level="AUTOCOMMIT")
    with bootstrap.connect() as connection:
        connection.exec_driver_sql("CREATE ROLE test_app LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB")
        connection.exec_driver_sql("CREATE DATABASE savings_migration OWNER postgres")
    bootstrap.dispose()
    url = f"postgresql+psycopg://postgres@127.0.0.1:{port}/savings_migration"
    cfg = Config(str(BACKEND / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND / "alembic"))
    cfg.attributes["migration_url"] = url
    command.upgrade(cfg, "0044_assistant_preferences")
    spec = importlib.util.spec_from_file_location("savings_release", BACKEND / "deploy/savings-release-container.py")
    helper = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(helper)
    admin = create_engine(url, hide_parameters=True)
    with admin.begin() as connection:
        connection.exec_driver_sql("GRANT USAGE ON SCHEMA public TO test_app")
        connection.exec_driver_sql("GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO test_app")
        family, member, account = "11111111-1111-4111-8111-111111111111", "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
        connection.execute(text("INSERT INTO families(id,name,code) VALUES (:f,'Fictional','Fictional')"), {"f": family})
        connection.execute(text("INSERT INTO members(id,family_id,name) VALUES (:m,:f,'Fictional')"), {"m": member, "f": family})
        connection.execute(text("INSERT INTO accounts(id,family_id,member_id,title,kind,initial_balance) VALUES (:a,:f,:m,'Fictional','wallet',123)"), {"a": account, "f": family, "m": member})
        baseline = helper.schema_digest(connection)
        snapshot = ROOT / ".local-test/savings-release-r1/baseline-schema.json"
        snapshot.parent.mkdir(parents=True, exist_ok=True)
        snapshot.write_text(json.dumps(helper.schema_snapshot(connection), indent=2, default=str), encoding="utf-8")
    # Get target directly from the same migration source, then restore0044.
    command.upgrade(cfg, "0045_family_savings")
    with admin.connect() as connection:
        target = helper.schema_digest(connection)
    command.downgrade(cfg, "0044_assistant_preferences")
    contract = {"baseline_schema_sha256": baseline, "target_schema_sha256": target}
    try:
        helper.migrate(admin, "test_app", BACKEND, {**contract, "baseline_schema_sha256": "0" * 64})
    except ValueError:
        result["checks"].append("unexpected baseline rejected before mutation")
    else:
        raise AssertionError("Unexpected schema accepted")
    try:
        helper.migrate(admin, "test_app", BACKEND, {**contract, "target_schema_sha256": "0" * 64})
    except ValueError:
        with admin.connect() as connection:
            assert connection.scalar(text("SELECT version_num FROM alembic_version")) == helper.BASELINE
            assert helper.schema_digest(connection) == baseline
        result["checks"].append("failed target check rolls back complete migration and grants")
    else:
        raise AssertionError("Unexpected target accepted")
    # Reproduce the known live constraint/index names without changing semantics.
    with admin.begin() as connection:
        for table, aliases in helper.ALIASES.items():
            for old, new in aliases.items():
                if connection.scalar(text("SELECT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid=to_regclass(:t) AND conname=:n)"), {"t": "public." + table, "n": old}):
                    quote = connection.dialect.identifier_preparer.quote
                    connection.exec_driver_sql("ALTER TABLE public." + quote(table) + " RENAME CONSTRAINT " + quote(old) + " TO " + quote(new))
        assert helper.schema_digest(connection) == baseline
    assert helper.migrate(admin, "test_app", BACKEND, contract) == "MIGRATED"
    assert helper.migrate(admin, "test_app", BACKEND, contract) == "ALREADY"
    with admin.connect() as connection:
        helper.savings_state(connection, "test_app", helper.REVISION, contract)
        assert connection.scalar(text("SELECT initial_balance FROM accounts WHERE id=:a"), {"a": account}) == 123
        assert connection.scalar(text("SELECT ownership_scope FROM accounts WHERE id=:a"), {"a": account}) == "member"
    app = create_engine(os.environ["DATABASE_URL"], hide_parameters=True)
    with app.connect() as connection:
        for table in helper.TABLES:
            assert connection.scalar(text("SELECT count(*) FROM public." + table)) == 0
        assert connection.scalar(text("SELECT public.savings_total(:g,false)"), {"g": account}) is None
    app.dispose()
    result["checks"] += ["existing personal financial data preserved", "known0044 names preserved without production rename", "restricted role forced RLS and explicit helper grants", "idempotent same migration replay"]
    result.update(passed=True, baseline_schema_sha256=baseline, target_schema_sha256=target)
    admin.dispose()
finally:
    if started:
        run([str(binary / "pg_ctl.exe"), "-D", str(cluster / "data"), "-m", "fast", "-w", "-t", "30", "stop"])
    result["temporary_cluster_stopped"] = True
    output = ROOT / ".local-test/savings-release-r1/migration-test.json"
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(result, indent=2))
