"""Only the additive 0043 -> 0044 preferences migration; reuse audited catalog checks."""
from __future__ import annotations

import importlib.util
import json
from pathlib import Path

# The installer prepends notification-container.py in containers. Local tests import it.
if "source_state" not in globals():
    _spec = importlib.util.spec_from_file_location(
        "assistant_release_catalog_base", Path(__file__).with_name("notification-container.py"))
    _base = importlib.util.module_from_spec(_spec)
    _spec.loader.exec_module(_base)
    for _name in ("source_state", "database_engine", "restricted", "schema_digest", "fingerprint", "catalog"):
        globals()[_name] = getattr(_base, _name)

BASELINE = "0043_notification_openings"
REVISION = "0044_assistant_preferences"
TABLE = "assistant_preferences"


def preferences_state(connection, role, revision, contract=None):
    from sqlalchemy import text

    restricted(connection, role)
    exists = connection.scalar(text("SELECT to_regclass('public.assistant_preferences')"))
    if revision == BASELINE:
        if exists is not None:
            raise ValueError("Partial preferences migration")
        if contract and schema_digest(connection) != contract["baseline_schema_sha256"]:
            raise ValueError("Baseline schema changed")
        return
    if revision != REVISION or exists is None:
        raise ValueError("Unexpected assistant schema revision")
    columns = connection.execute(text(
        "SELECT column_name,udt_name,is_nullable FROM information_schema.columns "
        "WHERE table_schema='public' AND table_name=:name ORDER BY ordinal_position"
    ), {"name": TABLE}).all()
    if [tuple(row) for row in columns] != [
        ("family_id", "uuid", "NO"), ("member_id", "uuid", "NO"),
        ("data", "jsonb", "NO"), ("updated_at", "timestamptz", "NO")]:
        raise ValueError("Preferences table shape changed")
    rls = connection.execute(text(
        "SELECT relrowsecurity,relforcerowsecurity FROM pg_class "
        "WHERE oid='public.assistant_preferences'::regclass")).one()
    if tuple(rls) != (True, True):
        raise ValueError("Preferences RLS is not forced")
    policies = connection.execute(text(
        "SELECT polname,polcmd,polpermissive,polroles::text,pg_get_expr(polqual,polrelid),"
        "pg_get_expr(polwithcheck,polrelid) FROM pg_policy "
        "WHERE polrelid='public.assistant_preferences'::regclass")).all()
    if len(policies) != 1:
        raise ValueError("Preferences policy changed")
    name, command, permissive, roles, using, check = policies[0]
    if (name != "assistant_preferences_member_isolation" or command != "*" or not permissive
            or roles != "{0}" or any(marker not in (using or "") or marker not in (check or "")
                for marker in ("app.family_id", "app.document_member_id"))):
        raise ValueError("Preferences member isolation changed")
    constraints = dict(connection.execute(text(
        "SELECT conname,pg_get_constraintdef(oid) FROM pg_constraint "
        "WHERE conrelid='public.assistant_preferences'::regclass")).all())
    if (not any(value == "PRIMARY KEY (family_id, member_id)" for value in constraints.values())
            or not any("32768" in value and "jsonb_typeof" in value for value in constraints.values())
            or sum("ON DELETE CASCADE" in value for value in constraints.values()) != 2):
        raise ValueError("Preferences ownership or bounds changed")
    for privilege in ("SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE", "REFERENCES", "TRIGGER"):
        actual = connection.scalar(text(
            "SELECT has_table_privilege(:role,'public.assistant_preferences',:privilege)"
        ), {"role": role, "privilege": privilege})
        if actual != (privilege in {"SELECT", "INSERT", "UPDATE", "DELETE"}):
            raise ValueError("Preferences role grants changed")
    if connection.scalar(text(
        "SELECT EXISTS(SELECT 1 FROM pg_class c,LATERAL "
        "aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a "
        "WHERE c.oid='public.assistant_preferences'::regclass AND a.grantee=0)")):
        raise ValueError("Preferences exposed to PUBLIC")
    if contract and contract.get("target_schema_sha256") and schema_digest(connection) != contract["target_schema_sha256"]:
        raise ValueError("Target schema differs from rehearsal")


def migrate(engine, role, root, contract):
    from alembic.migration import MigrationContext
    from alembic.operations import Operations
    from sqlalchemy import text

    path = root / "alembic/versions/0044_assistant_preferences.py"
    spec = importlib.util.spec_from_file_location("assistant_preferences_release", path)
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    if (migration.down_revision, migration.revision) != (BASELINE, REVISION):
        raise ValueError("Migration lineage changed")
    with engine.begin() as connection:
        connection.exec_driver_sql("SET LOCAL lock_timeout='15s'")
        connection.exec_driver_sql("SET LOCAL statement_timeout='300s'")
        connection.exec_driver_sql("LOCK TABLE public.alembic_version IN ACCESS EXCLUSIVE MODE")
        revision = connection.execute(text("SELECT version_num FROM public.alembic_version")).scalar_one()
        preferences_state(connection, role, revision, contract)
        if revision == REVISION:
            return "ALREADY"
        names = connection.execute(text(
            "SELECT tablename FROM pg_tables WHERE schemaname='public' "
            "AND tablename<>'alembic_version' ORDER BY tablename")).scalars().all()
        for name in names:
            connection.exec_driver_sql("LOCK TABLE public." + connection.dialect.identifier_preparer.quote(name)
                                       + " IN SHARE ROW EXCLUSIVE MODE")
        before_data, before_catalog = fingerprint(connection, names), catalog(connection, names)
        with Operations.context(MigrationContext.configure(connection)):
            migration.upgrade()
        quoted_role = connection.dialect.identifier_preparer.quote(role)
        connection.exec_driver_sql("REVOKE ALL ON public.assistant_preferences FROM PUBLIC")
        connection.exec_driver_sql("REVOKE ALL ON public.assistant_preferences FROM " + quoted_role)
        connection.exec_driver_sql("GRANT SELECT,INSERT,UPDATE,DELETE ON public.assistant_preferences TO " + quoted_role)
        if connection.scalar(text("SELECT count(*) FROM public.assistant_preferences")):
            raise ValueError("Unexpected preferences seeded by migration")
        if fingerprint(connection, names) != before_data or catalog(connection, names) != before_catalog:
            raise ValueError("Existing data/catalog changed; rolling back migration")
        connection.execute(text("UPDATE public.alembic_version SET version_num=:revision"), {"revision": REVISION})
        preferences_state(connection, role, REVISION, contract)
    return "MIGRATED"


def main(mode, contract, database=None):
    state = source_state(contract)
    if mode in {"source", "image"}:
        if mode == "image" and state != "NEW":
            raise ValueError("Image source differs")
        print(state if mode == "source" else "VERIFIED")
        return
    engine, role = database_engine(database)
    try:
        if mode == "migrate":
            if state != "NEW":
                raise ValueError("Migrate requires the checked image")
            print(migrate(engine, role, Path.cwd(), contract))
        elif mode == "database":
            from sqlalchemy import text
            with engine.connect() as connection:
                connection.exec_driver_sql("SET TRANSACTION READ ONLY")
                revision = connection.execute(text("SELECT version_num FROM public.alembic_version")).scalar_one()
                preferences_state(connection, role, revision, contract)
                print(revision)
        elif mode == "gateway":
            from app.core.config import settings
            from urllib.request import Request, urlopen
            request = Request(settings.ai_sms_gateway_url.rstrip("/") + "/v1/assistant/capabilities",
                              headers={"Authorization": "Bearer " + settings.ai_sms_gateway_token})
            with urlopen(request, timeout=15) as response:
                value = json.load(response)
            if (value.get("status") != "ready" or value.get("protocol_version") != 2
                    or value.get("catalog_version") != 1 or value.get("contextual") is not True):
                raise ValueError("Versioned gateway is not ready")
            print("READY")
        else:
            raise ValueError("Unknown assistant release probe")
    finally:
        engine.dispose()
