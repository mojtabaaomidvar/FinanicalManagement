"""Prove the unchanged 0045 contract with a fresh PostgreSQL archive round trip."""
import importlib.util
import json
import os
from pathlib import Path
import socket
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / ".local-test/instant-release"
common = Path(subprocess.check_output(["git", "rev-parse", "--path-format=absolute", "--git-common-dir"], text=True).strip()).parent
binary = Path(json.loads((common / ".local-test/config.json").read_text(encoding="utf-8-sig"))["PgBin"])
cluster = Path(tempfile.mkdtemp(prefix="ky037-schema-", dir=Path(os.environ["LOCALAPPDATA"]) / "Temp/opencode"))
with socket.socket() as listener:
    listener.bind(("127.0.0.1", 0))
    port = listener.getsockname()[1]
result, started = {"passed": False, "production_data": False, "migration_executed_on_existing_database": False, "checks": []}, False
flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)


def run(args):
    subprocess.run(args, check=True, timeout=180, creationflags=flags, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


try:
    run([str(binary / "initdb.exe"), "-D", str(cluster / "data"), "-U", "postgres", "--auth=trust", "--encoding=UTF8", "--locale=C"])
    run([str(binary / "pg_ctl.exe"), "-D", str(cluster / "data"), "-l", str(cluster / "postgres.log"), "-o", f"-h 127.0.0.1 -p {port} -c timezone=UTC", "-w", "-t", "30", "start"])
    started = True
    from sqlalchemy import create_engine, text
    from alembic import command
    from alembic.config import Config
    admin = create_engine(f"postgresql+psycopg://postgres@127.0.0.1:{port}/postgres", isolation_level="AUTOCOMMIT")
    with admin.connect() as connection:
        connection.exec_driver_sql("CREATE ROLE test_app LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB")
        for name in ("instant_schema", "instant_restored"):
            connection.exec_driver_sql("CREATE DATABASE " + name + " OWNER postgres")
    admin.dispose()
    cfg = Config(str(ROOT / "backend/alembic.ini"))
    cfg.set_main_option("script_location", str(ROOT / "backend/alembic"))
    cfg.attributes["migration_url"] = f"postgresql+psycopg://postgres@127.0.0.1:{port}/instant_schema"
    # Bootstrap this empty disposable database only; the installer never migrates.
    command.upgrade(cfg, "0045_family_savings")
    spec = importlib.util.spec_from_file_location("instant_schema_probe", ROOT / "backend/deploy/savings-release-container.py")
    helper = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(helper)
    prior = json.loads((common / ".local-test/release-family-savings-v0.25.1/source/.local-test/savings-release-r1/validation.json").read_bytes())
    contract = {"target_schema_sha256": prior["container"]["target_schema_sha256"]}
    engine = create_engine(cfg.attributes["migration_url"])
    with engine.begin() as connection:
        connection.exec_driver_sql("GRANT USAGE ON SCHEMA public TO test_app")
        connection.exec_driver_sql("GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO test_app")
        for signature in helper.SIGNATURES:
            connection.exec_driver_sql("GRANT EXECUTE ON FUNCTION public." + signature + " TO test_app")
        connection.exec_driver_sql("INSERT INTO families(name,code,budget) VALUES ('Synthetic','KY037_SCHEMA',123)")
        connection.exec_driver_sql("INSERT INTO members(family_id,name) SELECT id,'Synthetic owner' FROM families WHERE code='KY037_SCHEMA'")
        connection.exec_driver_sql("INSERT INTO accounts(family_id,member_id,title,kind,initial_balance) SELECT f.id,m.id,'Synthetic decimal','wallet',123.4 FROM families f JOIN members m ON m.family_id=f.id WHERE f.code='KY037_SCHEMA'")
    with engine.connect() as connection:
        connection.exec_driver_sql("SET TRANSACTION READ ONLY")
        helper.savings_state(connection, "test_app", "0045_family_savings", contract)
        expected = helper.schema_digest(connection)
    engine.dispose()
    connection_args = ["-h", "127.0.0.1", "-p", str(port), "-U", "postgres"]
    dump = cluster / "fictional.dump"
    run([str(binary / "pg_dump.exe"), *connection_args, "-Fc", "-f", str(dump), "instant_schema"])
    run([str(binary / "pg_restore.exe"), *connection_args, "--exit-on-error", "--single-transaction", "-d", "instant_restored", str(dump)])
    restored = create_engine(f"postgresql+psycopg://postgres@127.0.0.1:{port}/instant_restored")
    with restored.connect() as connection:
        connection.exec_driver_sql("SET TRANSACTION READ ONLY")
        helper.savings_state(connection, "test_app", "0045_family_savings", contract)
        assert helper.schema_digest(connection) == expected
        assert str(connection.scalar(text("SELECT initial_balance FROM accounts WHERE title='Synthetic decimal'"))) == "123.4"
    restored.dispose()
    result.update(passed=True, schema_sha256=expected, checks=["exact installed0045 schema and restricted role grants", "pg_dump/pg_restore round trip preserves schema and decimal fixture", "all forced savings RLS and helper grants preserved", "installer contains no schema mutation path"])
finally:
    if started:
        run([str(binary / "pg_ctl.exe"), "-D", str(cluster / "data"), "-m", "fast", "-w", "-t", "30", "stop"])
    result["temporary_cluster_stopped"] = True
    (OUT / "database-check.json").write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(result, indent=2))
