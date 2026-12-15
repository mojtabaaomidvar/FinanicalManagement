"""Source-bound 0045 -> 0047 migration and restricted-role verification."""
from __future__ import annotations

import hashlib
import importlib.util
import json
from pathlib import Path
import re

if "source_state" not in globals():
    _spec = importlib.util.spec_from_file_location("savings_release_base", Path(__file__).with_name("notification-container.py"))
    _base = importlib.util.module_from_spec(_spec)
    _spec.loader.exec_module(_base)
    for _name in ("source_state", "database_engine", "restricted", "schema_snapshot", "fingerprint", "normalized_tree"):
        globals()[_name] = getattr(_base, _name)

BASELINE = "0045_family_savings"
REVISION = "0047_meal_images"
TABLES = ("meal_photos",)
SIGNATURES = ()
# Existing release0044 has these documented equivalent names. Never rename live objects.
ALIASES = {
    "assistant_preferences": {"pk_assistant_preferences": "assistant_preferences_pkey", "fk_assistant_preferences_family_id_families": "assistant_preferences_family_id_fkey", "fk_assistant_preferences_member_id_members": "assistant_preferences_member_id_fkey", "ck_assistant_preferences_assistant_preferences_bounded": "assistant_preferences_bounded"},
    "ai_capacity_leases": {"pk_ai_capacity_leases": "ai_capacity_leases_pkey"},
    "ai_daily_allowances": {"ck_ai_daily_allowances_ai_allowance_positive": "ai_allowance_positive", "pk_ai_daily_allowances": "ai_daily_allowances_pkey"},
    "inventory_catalog_entries": {"ck_inventory_catalog_entries_catalog_entry_title_length": "catalog_entry_title_length", "ck_inventory_catalog_entries_catalog_entry_unit_length": "catalog_entry_unit_length", "pk_inventory_catalog_entries": "inventory_catalog_entries_pkey", "uq_inventory_catalog_entries_name_key": "inventory_catalog_entries_name_key_key"},
    "inventory_catalog_proposals": {"ck_inventory_catalog_proposals_catalog_proposal_status": "catalog_proposal_status", "pk_inventory_catalog_proposals": "inventory_catalog_proposals_pkey", "uq_inventory_catalog_proposals_submission_key": "inventory_catalog_proposals_submission_key_key"},
    "notification_openings": {"ck_notification_openings_ck_notification_opening_key_length": "ck_notification_opening_key_length", "fk_notification_openings_family_id_families": "notification_openings_family_id_fkey", "fk_notification_openings_member_id_members": "notification_openings_member_id_fkey", "pk_notification_openings": "notification_openings_pkey"},
    "support_ai_counters": {"ck_support_ai_counters_support_ai_input_requests_valid": "support_ai_input_requests_valid", "ck_support_ai_counters_support_ai_input_tokens_nonnegative": "support_ai_input_tokens_nonnegative", "ck_support_ai_counters_support_ai_output_requests_valid": "support_ai_output_requests_valid", "ck_support_ai_counters_support_ai_output_tokens_nonnegative": "support_ai_output_tokens_nonnegative", "ck_support_ai_counters_support_ai_requests_positive": "support_ai_requests_positive", "ck_support_ai_counters_support_ai_stage": "support_ai_stage", "ck_support_ai_counters_support_ai_status": "support_ai_status", "pk_support_ai_counters": "support_ai_counters_pkey"},
}


def schema_digest(connection):
    value = schema_snapshot(connection)
    for relation in value["relations"]:
        # pg_dump compacts dropped physical column slots; relative column order is retained.
        relation["columns"] = [tuple(row[:-1]) + (index,) for index, row in enumerate(relation["columns"], 1)]
        aliases = ALIASES.get(relation["name"], {})
        def rename(text):
            if not isinstance(text, str):
                return text
            for old, new in aliases.items():
                text = re.sub(r"\b" + re.escape(old) + r"\b", new, text)
            return text
        for key in ("constraints", "indexes"):
            relation[key] = sorted(tuple(rename(item) for item in row) for row in relation[key])
    return hashlib.sha256(json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), default=str).encode()).hexdigest()


def photo_state(connection, role, revision, contract):
    from sqlalchemy import text
    restricted(connection, role)
    if revision not in (BASELINE, REVISION):
        raise ValueError("Unexpected photo schema revision")
    expected = contract["baseline_schema_sha256" if revision == BASELINE else "target_schema_sha256"]
    if schema_digest(connection) != expected:
        raise ValueError("Schema differs from the source-bound rehearsal")
    if revision == BASELINE:
        return
    for privilege in ('SELECT','INSERT','UPDATE','DELETE','TRUNCATE','TRIGGER','REFERENCES'):
        if connection.scalar(text("SELECT has_table_privilege(:role,'public.meal_system_images',:priv)"), {'role':role,'priv':privilege}) != (privilege == 'SELECT'):
            raise ValueError('Unexpected system image grants')
    images = connection.execute(text('SELECT filename,image FROM meal_system_images')).all()
    if {k:hashlib.sha256(v).hexdigest() for k,v in images} != contract['images']:
        raise ValueError('Image seed mismatch')
    for name in TABLES:
        flags = connection.execute(text("SELECT relrowsecurity,relforcerowsecurity FROM pg_class WHERE oid=to_regclass(:t)"), {"t": "public." + name}).one()
        if tuple(flags) != (True, True):
            raise ValueError("Photo RLS is not forced")
        for privilege in ("SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE", "REFERENCES", "TRIGGER"):
            permitted = connection.scalar(text("SELECT has_table_privilege(:r,:t,:p)"), {"r": role, "t": "public." + name, "p": privilege})
            if permitted != (privilege in {"SELECT", "INSERT", "UPDATE", "DELETE"}):
                raise ValueError("Photo application grants changed")
    for signature in SIGNATURES:
        if not connection.scalar(text("SELECT has_function_privilege(:r,:f,'EXECUTE')"), {"r": role, "f": "public." + signature}):
            raise ValueError("Photo helper grant missing")


def old_data(connection, names):
    from sqlalchemy import text
    result = fingerprint(connection, [name for name in names if name != "meal_dishes"])
    result["meal_dishes"] = tuple(connection.execute(text("SELECT count(*),md5(coalesce(string_agg(h,'' ORDER BY h),'')) FROM (SELECT md5((to_jsonb(t)-'recipe_id')::text) h FROM public.meal_dishes t) rows")).one())
    return result


def migrate(engine, role, root, contract):
    from alembic.migration import MigrationContext
    from alembic.operations import Operations
    from sqlalchemy import text
    migrations = []
    for prev, name in [(BASELINE, '0046_meal_photos'), ('0046_meal_photos', REVISION)]:
        spec = importlib.util.spec_from_file_location(name, root / 'alembic/versions' / (name+'.py'))
        migration = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(migration)
        if (migration.down_revision, migration.revision) != (prev, name):
            raise ValueError('Unexpected photo migration')
        migrations.append(migration)
    with engine.begin() as connection:
        connection.exec_driver_sql("SET LOCAL lock_timeout='15s'")
        connection.exec_driver_sql("SET LOCAL statement_timeout='300s'")
        connection.exec_driver_sql("LOCK TABLE public.alembic_version IN ACCESS EXCLUSIVE MODE")
        revision = connection.execute(text("SELECT version_num FROM public.alembic_version")).scalar_one()
        photo_state(connection, role, revision, contract)
        if revision == REVISION:
            return "ALREADY"
        names = connection.execute(text("SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename<>'alembic_version' ORDER BY tablename")).scalars().all()
        for name in names:
            connection.exec_driver_sql("LOCK TABLE public." + connection.dialect.identifier_preparer.quote(name) + " IN SHARE ROW EXCLUSIVE MODE")
        before = old_data(connection, names)
        with Operations.context(MigrationContext.configure(connection)):
            for migration in migrations:
                migration.upgrade()
        quoted_role = connection.dialect.identifier_preparer.quote(role)
        for name in TABLES:
            connection.exec_driver_sql("REVOKE ALL ON public." + name + " FROM PUBLIC")
            connection.exec_driver_sql("REVOKE ALL ON public." + name + " FROM " + quoted_role)
            connection.exec_driver_sql("GRANT SELECT,INSERT,UPDATE,DELETE ON public." + name + " TO " + quoted_role)
            if connection.scalar(text("SELECT count(*) FROM public." + name)):
                raise ValueError("Migration unexpectedly seeded photo data")
        connection.exec_driver_sql('REVOKE ALL ON public.meal_system_images FROM PUBLIC, ' + quoted_role)
        connection.exec_driver_sql('GRANT SELECT ON public.meal_system_images TO ' + quoted_role)
        for signature in SIGNATURES:
            connection.exec_driver_sql("GRANT EXECUTE ON FUNCTION public." + signature + " TO " + quoted_role)
        if old_data(connection, names) != before:
            raise ValueError("Existing data changed; migration rolled back")
        connection.execute(text("UPDATE public.alembic_version SET version_num=:v"), {"v": REVISION})
        photo_state(connection, role, REVISION, contract)
    return "MIGRATED"


def main(mode, contract, database=None):
    expected = contract['pyproject_sha256']
    if normalized_tree(Path.cwd() / 'app') in contract['baseline_app_variants']:
        expected = contract['baseline_pyproject_sha256']
    state = source_state({**contract, 'pyproject_sha256': expected})
    if state == 'NEW':
        from PIL import Image
        if Image.__version__ != '12.3.0':
            raise ValueError('Unexpected photo runtime')
    if mode in {"source", "image"}:
        if mode == "image" and state != "NEW":
            raise ValueError("Unexpected image source")
        print(state if mode == "source" else "VERIFIED")
        return
    engine, role = database_engine(database)
    try:
        if mode == "migrate":
            if state != "NEW":
                raise ValueError("Checked image required")
            print(migrate(engine, role, Path.cwd(), contract))
        elif mode == "database":
            from sqlalchemy import text
            with engine.connect() as connection:
                connection.exec_driver_sql("SET TRANSACTION READ ONLY")
                revision = connection.execute(text("SELECT version_num FROM public.alembic_version")).scalar_one()
                photo_state(connection, role, revision, contract)
                print(revision)
        else:
            raise ValueError("Unknown photo probe")
    finally:
        engine.dispose()
