"""Verify and atomically apply only migration 0043 from the release bundle."""
from __future__ import annotations

import hashlib
import importlib.util
import json
import os
from pathlib import Path

BASELINE = "0042_meal_inventory_links"
REVISION = "0043_notification_openings"
TABLE = "notification_openings"
GRANTS = {"SELECT", "INSERT"}


def normalized_tree(root: Path) -> dict[str, str]:
    if root.is_symlink() or not root.is_dir():
        raise ValueError("Source root missing or linked")
    result = {}
    for path in root.rglob("*"):
        if path.is_symlink():
            raise ValueError("Linked source")
        if path.is_file() and "__pycache__" not in path.parts and path.suffix != ".pyc":
            value = path.read_bytes()
            if path.suffix in {".py", ".json", ".mako", ".ini", ".toml"} or path.name == "LICENSE":
                value = value.replace(b"\r\n", b"\n")
            result[path.relative_to(root).as_posix()] = hashlib.sha256(value).hexdigest()
    return result


def source_state(contract: dict, root: Path | None = None) -> str:
    root = Path.cwd() if root is None else root
    app, alembic = normalized_tree(root / "app"), normalized_tree(root / "alembic")
    pyproject = hashlib.sha256((root / "pyproject.toml").read_bytes().replace(b"\r\n", b"\n")).hexdigest()
    if pyproject != contract["pyproject_sha256"]:
        raise ValueError("API dependency contract differs")
    if app == contract["app_sha256"] and alembic == contract["alembic_sha256"]:
        return "NEW"
    if alembic == contract["baseline_alembic_sha256"] and app in contract["baseline_app_variants"]:
        return "BASELINE"
    raise ValueError("API source differs from the supported release baseline")


def database_engine(database: str | None = None):
    from sqlalchemy import create_engine
    from sqlalchemy.engine import URL, make_url

    app = make_url(os.environ["DATABASE_URL"])
    if app.host != "db" or app.database != os.environ["POSTGRES_DB"] or not app.username:
        raise ValueError("Unsupported Compose database configuration")
    if database is not None and not database.startswith("khaneyar_notification_restore_"):
        raise ValueError("Unexpected rehearsal database")
    admin = URL.create("postgresql+psycopg", username=os.environ["POSTGRES_USER"],
                       password=os.environ["POSTGRES_PASSWORD"], host="db",
                       database=database or app.database, query={"connect_timeout": "10"})
    return create_engine(admin, hide_parameters=True), app.username


def restricted(connection, role: str) -> None:
    from sqlalchemy import text

    flags = connection.execute(text(
        "SELECT rolsuper,rolbypassrls,rolcreaterole,rolcreatedb FROM pg_roles WHERE rolname=:role"
    ), {"role": role}).one()
    if any(flags):
        raise ValueError("Application database role is unrestricted")


def schema_snapshot(connection) -> dict:
    """Stable public schema catalog, excluding data, owners, OIDs and ACL text."""
    from sqlalchemy import text

    tables = connection.execute(text(
        "SELECT c.relname,c.relkind,c.relrowsecurity,c.relforcerowsecurity "
        "FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace "
        "WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','f') ORDER BY c.relname"
    )).all()
    result = {"relations": []}
    for table, kind, rls, force_rls in tables:
        args = {"name": table, "oid": "public." + table}
        columns = connection.execute(text(
            "SELECT column_name,udt_name,is_nullable,column_default,numeric_precision,numeric_scale,"
            "character_maximum_length,ordinal_position FROM information_schema.columns "
            "WHERE table_schema='public' AND table_name=:name ORDER BY ordinal_position"
        ), args).all()
        constraints = connection.execute(text(
            "SELECT conname,pg_get_constraintdef(oid),convalidated "
            "FROM pg_constraint WHERE conrelid=to_regclass(:oid) ORDER BY conname"
        ), args).all()
        indexes = connection.execute(text(
            "SELECT indexname,indexdef FROM pg_indexes WHERE schemaname='public' AND tablename=:name ORDER BY indexname"
        ), args).all()
        policies = connection.execute(text(
            "SELECT polname,polcmd,polpermissive,"
            "ARRAY(SELECT CASE WHEN role_oid=0 THEN 'PUBLIC' ELSE pg_get_userbyid(role_oid)::text END "
            "FROM unnest(polroles) AS roles(role_oid) ORDER BY 1),pg_get_expr(polqual,polrelid),"
            "pg_get_expr(polwithcheck,polrelid) FROM pg_policy WHERE polrelid=to_regclass(:oid) ORDER BY polname"
        ), args).all()
        triggers = connection.execute(text(
            "SELECT tgname,tgenabled,pg_get_triggerdef(oid) FROM pg_trigger "
            "WHERE tgrelid=to_regclass(:oid) AND NOT tgisinternal ORDER BY tgname"
        ), args).all()
        view = connection.scalar(text("SELECT pg_get_viewdef(to_regclass(:oid),true) "
                                      "WHERE :kind IN ('v','m')"), {**args, "kind": kind})
        result["relations"].append({
            "name": table, "kind": kind, "rls": rls, "force_rls": force_rls,
            "columns": [tuple(row) for row in columns],
            "constraints": [tuple(row) for row in constraints],
            "indexes": [tuple(row) for row in indexes],
            "policies": [tuple(row) for row in policies],
            "triggers": [tuple(row) for row in triggers], "view": view,
        })
    functions = connection.execute(text(
        "SELECT p.proname,pg_get_function_identity_arguments(p.oid),p.prokind,l.lanname,p.prosecdef,"
        "p.proconfig,p.prosrc FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace "
        "JOIN pg_language l ON l.oid=p.prolang WHERE n.nspname='public' "
        "ORDER BY p.proname,pg_get_function_identity_arguments(p.oid)"
    )).all()
    enums = connection.execute(text(
        "SELECT t.typname,e.enumlabel,e.enumsortorder FROM pg_type t "
        "JOIN pg_namespace n ON n.oid=t.typnamespace JOIN pg_enum e ON e.enumtypid=t.oid "
        "WHERE n.nspname='public' ORDER BY t.typname,e.enumsortorder"
    )).all()
    sequences = connection.execute(text(
        "SELECT c.relname,s.seqstart,s.seqincrement,s.seqmin,s.seqmax,s.seqcache,s.seqcycle "
        "FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace "
        "JOIN pg_sequence s ON s.seqrelid=c.oid WHERE n.nspname='public' ORDER BY c.relname"
    )).all()
    result["functions"] = [tuple(row) for row in functions]
    result["enums"] = [tuple(row) for row in enums]
    result["sequences"] = [tuple(row) for row in sequences]
    return result


def schema_digest(connection) -> str:
    encoded = json.dumps(schema_snapshot(connection), ensure_ascii=False, sort_keys=True,
                         separators=(",", ":"), default=str).encode()
    return hashlib.sha256(encoded).hexdigest()


def notification_state(connection, role: str, revision: str, contract: dict | None = None) -> None:
    from sqlalchemy import text

    restricted(connection, role)
    relation = connection.scalar(text("SELECT to_regclass('public.notification_openings')"))
    if revision == BASELINE:
        if relation is not None:
            raise ValueError("Unexpected or partial notification schema")
        if contract and schema_digest(connection) != contract.get("baseline_schema_sha256"):
            raise ValueError("Installed 0042 database schema differs from the rehearsed baseline")
        return
    if revision != REVISION or relation is None:
        raise ValueError("Unexpected notification migration revision")

    columns = connection.execute(text(
        "SELECT column_name,udt_name,is_nullable,column_default FROM information_schema.columns "
        "WHERE table_schema='public' AND table_name=:table ORDER BY ordinal_position"
    ), {"table": TABLE}).all()
    expected = [
        ("id", "uuid", "NO", "gen_random_uuid()"),
        ("family_id", "uuid", "NO", None),
        ("member_id", "uuid", "NO", None),
        ("key", "text", "NO", None),
        ("created_at", "timestamptz", "NO", "now()"),
    ]
    if [tuple(row) for row in columns] != expected:
        raise ValueError("Notification receipt table shape differs")

    constraints = dict(connection.execute(text(
        "SELECT conname,pg_get_constraintdef(oid) FROM pg_constraint "
        "WHERE conrelid='public.notification_openings'::regclass"
    )).all())
    if not {"uq_notification_opening_member_key", "ck_notification_opening_key_length"} <= constraints.keys():
        raise ValueError("Notification receipt constraints are missing")
    if not any("UNIQUE (member_id, key)" in value for value in constraints.values()):
        raise ValueError("Notification receipt uniqueness differs")
    if not any("char_length(key)" in value and "200" in value for value in constraints.values()):
        raise ValueError("Notification receipt key bound differs")
    foreign_keys = [value for value in constraints.values() if value.startswith("FOREIGN KEY")]
    if (len(foreign_keys) != 2 or
            not any("(family_id) REFERENCES families(id) ON DELETE CASCADE" in value for value in foreign_keys) or
            not any("(member_id) REFERENCES members(id) ON DELETE CASCADE" in value for value in foreign_keys)):
        raise ValueError("Notification receipt ownership constraints differ")

    rls = connection.execute(text(
        "SELECT relrowsecurity,relforcerowsecurity FROM pg_class "
        "WHERE oid='public.notification_openings'::regclass"
    )).one()
    if tuple(rls) != (True, True):
        raise ValueError("Notification receipt row security is not forced")
    policies = connection.execute(text(
        "SELECT polname,polcmd,polpermissive,polroles::text,pg_get_expr(polqual,polrelid),"
        "pg_get_expr(polwithcheck,polrelid) FROM pg_policy "
        "WHERE polrelid='public.notification_openings'::regclass"
    )).all()
    if len(policies) != 1:
        raise ValueError("Notification receipt policy differs")
    name, command, permissive, roles, using, check = policies[0]
    policy_text = (using or "") + " " + (check or "")
    if (name != "notification_openings_member_isolation" or command != "*" or not permissive
            or "0" not in roles or "app.family_id" not in policy_text
            or "app.notification_member_id" not in policy_text):
        raise ValueError("Notification receipt policy does not enforce member scope")

    indexes = set(connection.execute(text(
        "SELECT indexname FROM pg_indexes WHERE schemaname='public' AND tablename=:table"
    ), {"table": TABLE}).scalars())
    if not {"ix_notification_openings_family_id", "ix_notification_openings_member_id",
            "uq_notification_opening_member_key"} <= indexes:
        raise ValueError("Notification receipt indexes are missing")
    for privilege in ("SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE", "REFERENCES", "TRIGGER"):
        actual = connection.scalar(text(
            "SELECT has_table_privilege(:role,'public.notification_openings',:privilege)"
        ), {"role": role, "privilege": privilege})
        if actual != (privilege in GRANTS):
            raise ValueError("Notification receipt application grants differ")
    if connection.scalar(text(
        "SELECT EXISTS(SELECT 1 FROM pg_class c,LATERAL "
        "aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a "
        "WHERE c.oid='public.notification_openings'::regclass AND a.grantee=0)"
    )):
        raise ValueError("Notification receipts are exposed to PUBLIC")
    if contract and contract.get("target_schema_sha256") and schema_digest(connection) != contract["target_schema_sha256"]:
        raise ValueError("Installed 0043 database schema differs from the rehearsed target")


def fingerprint(connection, names: list[str]) -> dict:
    from sqlalchemy import text

    result = {}
    for name in names:
        quoted = connection.dialect.identifier_preparer.quote(name)
        result[name] = tuple(connection.execute(text(
            "SELECT count(*),md5(coalesce(string_agg(h,'' ORDER BY h),'')) "
            "FROM (SELECT md5(to_jsonb(t)::text) h FROM public." + quoted + " t) rows"
        )).one())
    return result


def catalog(connection, names: list[str]) -> dict:
    from sqlalchemy import text

    result = {}
    for name in names:
        values = {"name": name, "table": "public." + name}
        queries = (
            "SELECT column_name,udt_name,is_nullable,column_default,numeric_precision,numeric_scale "
            "FROM information_schema.columns WHERE table_schema='public' AND table_name=:name ORDER BY ordinal_position",
            "SELECT conname,pg_get_constraintdef(oid),convalidated FROM pg_constraint "
            "WHERE conrelid=to_regclass(:table) ORDER BY conname",
            "SELECT polname,polcmd,polpermissive,polroles::text,pg_get_expr(polqual,polrelid),"
            "pg_get_expr(polwithcheck,polrelid) FROM pg_policy WHERE polrelid=to_regclass(:table) ORDER BY polname",
            "SELECT tgname,tgenabled,pg_get_triggerdef(oid) FROM pg_trigger "
            "WHERE tgrelid=to_regclass(:table) AND NOT tgisinternal ORDER BY tgname",
            "SELECT relrowsecurity,relforcerowsecurity,relacl::text FROM pg_class WHERE oid=to_regclass(:table)",
            "SELECT indexname,indexdef FROM pg_indexes WHERE schemaname='public' AND tablename=:name ORDER BY indexname",
        )
        result[name] = [[tuple(row) for row in connection.execute(text(sql), values)] for sql in queries]
    return result


def migrate(engine, role: str, root: Path, contract: dict) -> str:
    from alembic.migration import MigrationContext
    from alembic.operations import Operations
    from sqlalchemy import text

    path = root / "alembic/versions/0043_notification_openings.py"
    spec = importlib.util.spec_from_file_location("notification_openings_release_migration", path)
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    if (migration.down_revision, migration.revision) != (BASELINE, REVISION):
        raise ValueError("Notification migration lineage differs")

    with engine.begin() as connection:
        connection.exec_driver_sql("SET LOCAL lock_timeout='15s'")
        connection.exec_driver_sql("SET LOCAL statement_timeout='300s'")
        connection.exec_driver_sql("LOCK TABLE public.alembic_version IN ACCESS EXCLUSIVE MODE")
        revision = connection.execute(text("SELECT version_num FROM public.alembic_version")).scalar_one()
        notification_state(connection, role, revision, contract)
        if revision == REVISION:
            return "ALREADY"
        names = connection.execute(text(
            "SELECT tablename FROM pg_tables WHERE schemaname='public' "
            "AND tablename<>'alembic_version' ORDER BY tablename"
        )).scalars().all()
        for name in names:
            quoted = connection.dialect.identifier_preparer.quote(name)
            connection.exec_driver_sql("LOCK TABLE public." + quoted + " IN SHARE ROW EXCLUSIVE MODE")
        before_data, before_schema = fingerprint(connection, names), catalog(connection, names)
        with Operations.context(MigrationContext.configure(connection)):
            migration.upgrade()
        quoted_role = connection.dialect.identifier_preparer.quote(role)
        connection.exec_driver_sql("REVOKE ALL ON public.notification_openings FROM PUBLIC")
        connection.exec_driver_sql("REVOKE ALL ON public.notification_openings FROM " + quoted_role)
        connection.exec_driver_sql("GRANT SELECT,INSERT ON public.notification_openings TO " + quoted_role)
        if connection.scalar(text("SELECT count(*) FROM public.notification_openings")):
            raise ValueError("Migration created unexpected notification receipts")
        if fingerprint(connection, names) != before_data or catalog(connection, names) != before_schema:
            raise ValueError("Existing data or schema changed; migration rolled back")
        connection.execute(text("UPDATE public.alembic_version SET version_num=:revision"),
                           {"revision": REVISION})
        notification_state(connection, role, REVISION, contract)
    return "MIGRATED"


def main(mode: str, contract: dict, database: str | None = None) -> None:
    state = source_state(contract)
    if mode == "source":
        print(state)
        return
    if mode == "image":
        if state != "NEW":
            raise ValueError("API image source differs from the release")
        print("VERIFIED")
        return
    engine, role = database_engine(database)
    try:
        if mode == "migrate":
            if state != "NEW":
                raise ValueError("Migration requires the checked release image")
            print(migrate(engine, role, Path.cwd(), contract))
        elif mode == "database":
            from sqlalchemy import text

            with engine.connect() as connection:
                connection.exec_driver_sql("SET TRANSACTION READ ONLY")
                revision = connection.execute(text("SELECT version_num FROM public.alembic_version")).scalar_one()
                notification_state(connection, role, revision, contract)
                print(revision)
        else:
            raise ValueError("Unknown notification release verification mode")
    finally:
        engine.dispose()


if __name__ == "__main__":
    try:
        main(__import__("sys").argv[1], __import__("json").loads(__import__("sys").argv[2]),
             __import__("sys").argv[3] if len(__import__("sys").argv) > 3 else None)
    except Exception:
        raise SystemExit("Notification release verification failed; private diagnostics withheld.") from None
