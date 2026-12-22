"""Appended to notification-container and photos-container in the isolated API process."""
from pathlib import Path
import importlib.util

TARGET = '0048_transaction_allocations'
CHECK = 'public.transaction_has_allocations(uuid,uuid)'


def allocation_state(conn, role, revision, contract):
    from sqlalchemy import text
    if revision not in (REVISION, TARGET):
        raise ValueError('Unknown allocation revision')
    # Preserve the 0047 image seed, grants, and policies at both revisions.
    digest = contract['baseline_schema_sha256' if revision == REVISION else 'target_schema_sha256']
    photo_state(conn, role, REVISION, {**contract, 'target_schema_sha256': digest})
    if revision == REVISION:
        return
    for priv in ('SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'):
        allowed = conn.scalar(text("SELECT has_table_privilege(:role,'public.transaction_allocations',:priv)"),
                              {'role': role, 'priv': priv})
        if allowed != (priv in {'SELECT', 'INSERT', 'UPDATE', 'DELETE'}):
            raise ValueError('Unexpected allocation table grants')
    if not conn.scalar(text("SELECT has_function_privilege(:role,:sig,'EXECUTE')"), {'role':role,'sig':CHECK}):
        raise ValueError('Missing allocation helper grant')
    if not conn.scalar(text("SELECT relrowsecurity AND relforcerowsecurity FROM pg_class "
                            "WHERE oid='public.transaction_allocations'::regclass")):
        raise ValueError('Expected forced RLS')


def allocation_history(conn, names):
    from sqlalchemy import text
    result = fingerprint(conn, [n for n in names if n != 'transactions'])
    result['transactions'] = tuple(conn.execute(text("""
        SELECT count(*), md5(coalesce(string_agg(h,'' ORDER BY h),''))
        FROM (SELECT md5((to_jsonb(t)-'allocation_excluded')::text) h FROM public.transactions t) rows
    """)).one())
    return result


def migrate_allocations(engine, role, root, contract):
    from alembic.migration import MigrationContext
    from alembic.operations import Operations
    from app.db.base import Base
    from sqlalchemy import text
    spec = importlib.util.spec_from_file_location(TARGET, root / 'alembic/versions' / (TARGET + '.py'))
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    if (migration.down_revision, migration.revision) != (REVISION, TARGET):
        raise ValueError('Unexpected allocation migration')
    with engine.begin() as conn:
        conn.exec_driver_sql("SET LOCAL lock_timeout='15s'")
        conn.exec_driver_sql("SET LOCAL statement_timeout='300s'")
        conn.exec_driver_sql('SET LOCAL row_security=off')
        conn.exec_driver_sql('LOCK TABLE public.alembic_version IN ACCESS EXCLUSIVE MODE')
        revision = conn.execute(text('SELECT version_num FROM public.alembic_version')).scalar_one()
        allocation_state(conn, role, revision, contract)
        if revision == TARGET:
            return 'ALREADY'
        names = conn.execute(text("SELECT tablename FROM pg_tables WHERE schemaname='public' "
                                  "AND tablename<>'alembic_version' ORDER BY tablename")).scalars().all()
        quote = conn.dialect.identifier_preparer.quote
        for name in names:
            conn.exec_driver_sql('LOCK TABLE public.' + quote(name) + ' IN SHARE ROW EXCLUSIVE MODE')
        before = allocation_history(conn, names)
        with Operations.context(MigrationContext.configure(conn, opts={'target_metadata': Base.metadata})):
            migration.upgrade()
        conn.exec_driver_sql('REVOKE ALL ON public.transaction_allocations FROM PUBLIC, ' + quote(role))
        conn.exec_driver_sql('GRANT SELECT, INSERT, UPDATE, DELETE ON public.transaction_allocations TO ' + quote(role))
        for sig in (CHECK, 'public.transaction_allocations_balance()', 'public.transaction_allocations_guard()'):
            conn.exec_driver_sql('REVOKE ALL ON FUNCTION ' + sig + ' FROM PUBLIC, ' + quote(role))
        conn.exec_driver_sql('GRANT EXECUTE ON FUNCTION ' + CHECK + ' TO ' + quote(role))
        if allocation_history(conn, names) != before or conn.scalar(text(
                'SELECT EXISTS(SELECT FROM transactions WHERE allocation_excluded IS NOT NULL)')):
            raise ValueError('Existing history changed')
        if conn.scalar(text("""
            WITH expected AS (
                SELECT DISTINCT m.family_id, m.transaction_id, m.vehicle_id, v.title, t.amount
                FROM maintenance_records m JOIN transactions t ON (t.id,t.family_id)=(m.transaction_id,m.family_id)
                JOIN vehicles v ON (v.id,v.family_id)=(m.vehicle_id,m.family_id)
                WHERE t.type='expense' AND t.source_kind='vehicle_service'
            ) SELECT EXISTS (SELECT FROM expected e FULL JOIN transaction_allocations a
              ON (a.family_id,a.transaction_id,a.asset_id,a.asset_title,a.amount) =
                 (e.family_id,e.transaction_id,e.vehicle_id,e.title,e.amount) AND a.asset_kind='vehicle'
              WHERE a.id IS NULL OR e.transaction_id IS NULL)
        """)):
            raise ValueError('Service backfill differs')
        conn.execute(text('UPDATE public.alembic_version SET version_num=:v'), {'v':TARGET})
        allocation_state(conn, role, TARGET, contract)
    return 'MIGRATED'


def allocation_main(mode, contract, database=None):
    state = source_state(contract)
    if mode in {'source', 'image'}:
        if mode == 'image':
            if state != 'NEW':
                raise ValueError('Wrong API image')
            import app.main
        print('VERIFIED' if mode == 'image' else state)
        return
    engine, role = database_engine(database)
    try:
        if mode == 'database':
            with engine.connect() as conn:
                conn.exec_driver_sql('SET TRANSACTION READ ONLY')
                revision = conn.exec_driver_sql('SELECT version_num FROM public.alembic_version').scalar_one()
                allocation_state(conn, role, revision, contract)
                print(revision)
        elif mode == 'migrate' and state == 'NEW':
            print(migrate_allocations(engine, role, Path.cwd(), contract))
        else:
            raise ValueError('Unsupported API probe or image')
    finally:
        engine.dispose()
