"""Append to the 0049 verification helpers inside the API container."""
GROWTH = '0050_weekly_growth'


def growth_state(conn, role, revision, contract):
    from sqlalchemy import text
    if revision not in (ORIGIN,GROWTH):
        raise ValueError('Unexpected growth revision')
    digest = contract['baseline_schema_sha256' if revision == ORIGIN else 'target_schema_sha256']
    origin_state(conn, role, ORIGIN, {**contract, 'target_schema_sha256':digest})
    if revision == ORIGIN:
        return
    for privilege in ('SELECT','INSERT','UPDATE','DELETE','TRUNCATE','TRIGGER','REFERENCES'):
        allowed = conn.scalar(text("SELECT has_table_privilege(:r,'public.weekly_growth_summary',:p)"),
                              {'r':role,'p':privilege})
        if allowed != (privilege in ('SELECT','INSERT','UPDATE')):
            raise ValueError('Unexpected weekly summary privilege')
    if not conn.scalar(text("SELECT EXISTS (SELECT FROM pg_trigger WHERE tgrelid='public.members'::regclass "
                            "AND tgname='clear_weekly_consent' AND tgenabled='O')")):
        raise ValueError('Consent reset trigger unavailable')


def growth_history(conn, names):
    from sqlalchemy import text
    result = fingerprint(conn, [n for n in names if n != 'members'])
    result['members'] = tuple(conn.execute(text("""
        SELECT count(*), md5(coalesce(string_agg(h,'' ORDER BY h),''))
        FROM (SELECT md5((to_jsonb(t)-'weekly_growth_from')::text) h FROM public.members t) rows
    """)).one())
    return result


def migrate_growth(engine, role, root, contract):
    from alembic.migration import MigrationContext
    from alembic.operations import Operations
    from app.db.base import Base
    from sqlalchemy import text
    spec = importlib.util.spec_from_file_location(GROWTH, root / 'alembic/versions' / (GROWTH + '.py'))
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    if (migration.down_revision, migration.revision) != (ORIGIN, GROWTH):
        raise ValueError('Unexpected weekly growth migration')
    with engine.begin() as conn:
        conn.exec_driver_sql("SET LOCAL lock_timeout='15s'")
        conn.exec_driver_sql("SET LOCAL statement_timeout='300s'")
        conn.exec_driver_sql('SET LOCAL row_security=off')
        conn.exec_driver_sql('LOCK TABLE public.alembic_version IN ACCESS EXCLUSIVE MODE')
        revision = conn.execute(text('SELECT version_num FROM public.alembic_version')).scalar_one()
        growth_state(conn, role, revision, contract)
        if revision == GROWTH:
            return 'ALREADY'
        names = conn.execute(text("SELECT tablename FROM pg_tables WHERE schemaname='public' "
                                  "AND tablename<>'alembic_version' ORDER BY tablename")).scalars().all()
        quote = conn.dialect.identifier_preparer.quote
        for name in names:
            conn.exec_driver_sql('LOCK TABLE public.' + quote(name) + ' IN SHARE ROW EXCLUSIVE MODE')
        before = growth_history(conn, names)
        with Operations.context(MigrationContext.configure(conn, opts={'target_metadata': Base.metadata})):
            migration.upgrade()
        app_role = quote(role)
        conn.exec_driver_sql('REVOKE ALL ON public.weekly_growth_summary FROM PUBLIC')
        conn.exec_driver_sql('REVOKE ALL ON public.weekly_growth_summary FROM ' + app_role)
        conn.exec_driver_sql('GRANT SELECT, INSERT, UPDATE ON public.weekly_growth_summary TO ' + app_role)
        if growth_history(conn, names) != before or conn.scalar(text(
                "SELECT EXISTS(SELECT FROM members WHERE weekly_growth_from IS NOT NULL)")):
            raise ValueError('Existing history changed')
        conn.execute(text('UPDATE public.alembic_version SET version_num=:v'), {'v':GROWTH})
        growth_state(conn, role, GROWTH, contract)
    return 'MIGRATED'


def growth_main(mode, contract, database=None):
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
                growth_state(conn, role, revision, contract)
                print(revision)
        elif mode == 'migrate' and state == 'NEW':
            print(migrate_growth(engine, role, Path.cwd(), contract))
        else:
            raise ValueError('Unsupported API probe or image')
    finally:
        engine.dispose()
