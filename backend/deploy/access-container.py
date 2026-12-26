"""Appended to notification-container and photos-container in the isolated API process."""
from pathlib import Path
import importlib.util

ORIGIN = '0049_transaction_entry_source'


def origin_state(conn, role, revision, contract):
    if revision not in (TARGET, ORIGIN):
        raise ValueError('Unknown entry source revision')
    digest = contract['baseline_schema_sha256' if revision == TARGET else 'target_schema_sha256']
    allocation_state(conn, role, TARGET, {**contract, 'target_schema_sha256': digest})


def origin_history(conn, names):
    from sqlalchemy import text
    result = fingerprint(conn, [n for n in names if n != 'transactions'])
    result['transactions'] = tuple(conn.execute(text("""
        SELECT count(*), md5(coalesce(string_agg(h,'' ORDER BY h),''))
        FROM (SELECT md5((to_jsonb(t)-'entry_source')::text) h FROM public.transactions t) rows
    """)).one())
    return result


def migrate_origin(engine, role, root, contract):
    from alembic.migration import MigrationContext
    from alembic.operations import Operations
    from app.db.base import Base
    from sqlalchemy import text
    spec = importlib.util.spec_from_file_location(ORIGIN, root / 'alembic/versions' / (ORIGIN + '.py'))
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    if (migration.down_revision, migration.revision) != (TARGET, ORIGIN):
        raise ValueError('Unexpected entry source migration')
    with engine.begin() as conn:
        conn.exec_driver_sql("SET LOCAL lock_timeout='15s'")
        conn.exec_driver_sql("SET LOCAL statement_timeout='300s'")
        conn.exec_driver_sql('SET LOCAL row_security=off')
        conn.exec_driver_sql('LOCK TABLE public.alembic_version IN ACCESS EXCLUSIVE MODE')
        revision = conn.execute(text('SELECT version_num FROM public.alembic_version')).scalar_one()
        origin_state(conn, role, revision, contract)
        if revision == ORIGIN:
            return 'ALREADY'
        names = conn.execute(text("SELECT tablename FROM pg_tables WHERE schemaname='public' "
                                  "AND tablename<>'alembic_version' ORDER BY tablename")).scalars().all()
        quote = conn.dialect.identifier_preparer.quote
        for name in names:
            conn.exec_driver_sql('LOCK TABLE public.' + quote(name) + ' IN SHARE ROW EXCLUSIVE MODE')
        before = origin_history(conn, names)
        with Operations.context(MigrationContext.configure(conn, opts={'target_metadata': Base.metadata})):
            migration.upgrade()
        if origin_history(conn, names) != before or conn.scalar(text(
                "SELECT EXISTS(SELECT FROM transactions WHERE entry_source IS DISTINCT FROM 'unknown')")):
            raise ValueError('Existing history changed')
        conn.execute(text('UPDATE public.alembic_version SET version_num=:v'), {'v':ORIGIN})
        origin_state(conn, role, ORIGIN, contract)
    return 'MIGRATED'


def origin_main(mode, contract, database=None):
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
                origin_state(conn, role, revision, contract)
                print(revision)
        elif mode == 'migrate' and state == 'NEW':
            print(migrate_origin(engine, role, Path.cwd(), contract))
        else:
            raise ValueError('Unsupported API probe or image')
    finally:
        engine.dispose()
