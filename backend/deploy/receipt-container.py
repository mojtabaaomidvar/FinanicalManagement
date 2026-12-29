RECEIPT = '0052_purchase_receipts'
RECEIPT_GRANTS = {'purchase_receipts': ('SELECT','INSERT')}


def receipt_state(conn, role, revision, contract):
    from sqlalchemy import text
    if revision not in (REFERRAL, RECEIPT):
        raise ValueError('Unexpected receipt revision')
    digest = contract['baseline_schema_sha256' if revision == REFERRAL else 'target_schema_sha256']
    referral_state(conn, role, REFERRAL, {**contract, 'target_schema_sha256': digest})
    if revision == RECEIPT:
        for table, permissions in RECEIPT_GRANTS.items():
            for p in ('SELECT','INSERT','UPDATE','DELETE','TRUNCATE','TRIGGER','REFERENCES'):
                if conn.scalar(text('SELECT has_table_privilege(:r,:t,:p)'),
                               {'r':role,'t':'public.'+table,'p':p}) != (p in permissions):
                    raise ValueError('Unexpected receipt permissions')


def migrate_receipt(engine, role, root, contract):
    from alembic.migration import MigrationContext
    from alembic.operations import Operations
    from app.db.base import Base
    from sqlalchemy import text
    spec = importlib.util.spec_from_file_location(RECEIPT, root / 'alembic/versions' / (RECEIPT + '.py'))
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    if (migration.down_revision, migration.revision) != (REFERRAL, RECEIPT):
        raise ValueError('Unexpected receipt migration')
    with engine.begin() as conn:
        conn.exec_driver_sql("SET LOCAL lock_timeout='15s'")
        conn.exec_driver_sql("SET LOCAL statement_timeout='300s'")
        conn.exec_driver_sql('SET LOCAL row_security=off')
        conn.exec_driver_sql('LOCK TABLE public.alembic_version IN ACCESS EXCLUSIVE MODE')
        revision = conn.execute(text('SELECT version_num FROM public.alembic_version')).scalar_one()
        receipt_state(conn, role, revision, contract)
        if revision == RECEIPT:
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
        for table, permissions in RECEIPT_GRANTS.items():
            conn.exec_driver_sql('REVOKE ALL ON public.' + table + ' FROM ' + app_role)
            conn.exec_driver_sql('GRANT ' + ','.join(permissions) + ' ON public.' + table + ' TO ' + app_role)
            if conn.scalar(text('SELECT EXISTS(SELECT FROM public.' + table + ')')):
                raise ValueError('Receipt table must start empty')
        if fingerprint(conn, names) != before:
            raise ValueError('Existing history changed')
        conn.execute(text('UPDATE public.alembic_version SET version_num=:v'), {'v':RECEIPT})
        receipt_state(conn, role, RECEIPT, contract)
    return 'MIGRATED'


def receipt_main(mode, contract, database=None):
    state = source_state(contract)
    if mode in {'source', 'image'}:
        if mode == 'image':
            if state != 'NEW':
                raise ValueError('Wrong API image')
            import app.main
            from app.services import receipt_ocr
            if contract.get('expense_receipt_entry'):
                expected = {f'/api/v1/transactions/receipts/{name}' for name in ('scan', 'matches', 'confirm')}
                if not expected <= app.main.app.openapi()['paths'].keys():
                    raise ValueError('Expense receipt routes missing')
            draft = receipt_ocr.scan(Path('/opt/receipts/check.png').read_bytes())
            if draft['total'] != 565000 or len(draft['rows']) != 3 or draft['warnings']:
                raise ValueError('Offline OCR check failed')
        print('VERIFIED' if mode == 'image' else state)
        return
    engine, role = database_engine(database)
    try:
        if mode == 'database':
            with engine.connect() as conn:
                conn.exec_driver_sql('SET TRANSACTION READ ONLY')
                revision = conn.exec_driver_sql('SELECT version_num FROM public.alembic_version').scalar_one()
                receipt_state(conn, role, revision, contract)
                print(revision)
        elif mode == 'migrate' and state == 'NEW':
            print(migrate_receipt(engine, role, Path.cwd(), contract))
        else:
            raise ValueError('Unsupported API probe or image')
    finally:
        engine.dispose()
