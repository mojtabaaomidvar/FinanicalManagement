"""Append after the deployed weekly growth verification helpers."""
REFERRAL = '0051_family_referrals'
REFERRAL_GRANTS = {'family_referral_codes': ('SELECT','INSERT','DELETE'),
                   'family_referrals': ('SELECT','INSERT','UPDATE')}


def referral_state(conn, role, revision, contract):
    from sqlalchemy import text
    if revision not in (GROWTH, REFERRAL):
        raise ValueError('Unexpected referral revision')
    digest = contract['baseline_schema_sha256' if revision == GROWTH else 'target_schema_sha256']
    growth_state(conn, role, GROWTH, {**contract, 'target_schema_sha256': digest})
    if revision == REFERRAL:
        for table, permissions in REFERRAL_GRANTS.items():
            for p in ('SELECT','INSERT','UPDATE','DELETE','TRUNCATE','TRIGGER','REFERENCES'):
                if conn.scalar(text('SELECT has_table_privilege(:r,:t,:p)'),
                               {'r':role,'t':'public.'+table,'p':p}) != (p in permissions):
                    raise ValueError('Unexpected referral permissions')


def migrate_referral(engine, role, root, contract):
    from alembic.migration import MigrationContext
    from alembic.operations import Operations
    from app.db.base import Base
    from sqlalchemy import text
    spec = importlib.util.spec_from_file_location(REFERRAL, root / 'alembic/versions' / (REFERRAL + '.py'))
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    if (migration.down_revision, migration.revision) != (GROWTH, REFERRAL):
        raise ValueError('Unexpected referral migration')
    with engine.begin() as conn:
        conn.exec_driver_sql("SET LOCAL lock_timeout='15s'")
        conn.exec_driver_sql("SET LOCAL statement_timeout='300s'")
        conn.exec_driver_sql('SET LOCAL row_security=off')
        conn.exec_driver_sql('LOCK TABLE public.alembic_version IN ACCESS EXCLUSIVE MODE')
        revision = conn.execute(text('SELECT version_num FROM public.alembic_version')).scalar_one()
        referral_state(conn, role, revision, contract)
        if revision == REFERRAL:
            return 'ALREADY'
        names = conn.execute(text("SELECT tablename FROM pg_tables WHERE schemaname='public' "
                                  "AND tablename<>'alembic_version' ORDER BY tablename")).scalars().all()
        quote = conn.dialect.identifier_preparer.quote
        for name in names:
            conn.exec_driver_sql('LOCK TABLE public.' + quote(name) + ' IN SHARE ROW EXCLUSIVE MODE')
        before = fingerprint(conn, names)
        with Operations.context(MigrationContext.configure(conn, opts={'target_metadata': Base.metadata})):
            migration.upgrade()
        app_role = quote(role)
        for table, permissions in REFERRAL_GRANTS.items():
            conn.exec_driver_sql('REVOKE ALL ON public.' + table + ' FROM ' + app_role)
            conn.exec_driver_sql('GRANT ' + ','.join(permissions) + ' ON public.' + table + ' TO ' + app_role)
            if table == 'family_referral_codes':
                # SELECT FOR SHARE requires an update grant on at least one column.
                conn.exec_driver_sql('GRANT UPDATE (code) ON public.family_referral_codes TO ' + app_role)
            if conn.scalar(text('SELECT EXISTS(SELECT FROM public.' + table + ')')):
                raise ValueError('Referral tables must start empty')
        if fingerprint(conn, names) != before:
            raise ValueError('Existing history changed')
        conn.execute(text('UPDATE public.alembic_version SET version_num=:v'), {'v':REFERRAL})
        referral_state(conn, role, REFERRAL, contract)
    return 'MIGRATED'


def referral_main(mode, contract, database=None):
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
                referral_state(conn, role, revision, contract)
                print(revision)
        elif mode == 'migrate' and state == 'NEW':
            print(migrate_referral(engine, role, Path.cwd(), contract))
        else:
            raise ValueError('Unsupported API probe or image')
    finally:
        engine.dispose()
