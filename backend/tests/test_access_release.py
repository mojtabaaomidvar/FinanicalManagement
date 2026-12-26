"""Rehearse the same installer code against a disposable restricted-role fixture."""
import json
from pathlib import Path

import pytest
from alembic import command
from sqlalchemy import text

from tests.conftest import TEST_URL, grant_test_application_access
from tests.test_asset_allocations import create_vehicle, expect_status, add_service, service_body, finance
from tests.test_wallet_migration import config


def test_release_0049(client, home_a, database):
    root = Path(__file__).resolve().parents[1]
    out = root.parent / '.local-test/access-release'
    if not (out / 'baseline-validation.json').is_file():
        pytest.skip('Requires the verified 0.41.0 manifest in the release workspace')
    ns = {'__name__': 'release_test'}
    for name in ['notification-container.py', 'photos-container.py', 'asset-costs-container.py', 'access-container.py']:
        script = (root / 'deploy' / name).read_text(encoding='utf8').split('\nif __name__ == "__main__":')[0]
        exec(compile(script, name, 'exec'), ns)
    role = TEST_URL.username
    assert role and role != database.url.username
    old = json.loads((out / 'baseline-validation.json').read_bytes())['container']
    vehicle = create_vehicle(client, home_a, title='تست ارتقا')
    expect_status(add_service(client, home_a, vehicle, service_body(vehicle, cost_amount='777.25')), 200)
    with database.connect() as c:
        target = ns['schema_digest'](c)
    contract = dict(old, baseline_schema_sha256=old['target_schema_sha256'], target_schema_sha256=target)
    try:
        command.downgrade(config(), '0048_transaction_allocations')
        with database.begin() as c:
            quoted = c.dialect.identifier_preparer.quote(role)
            c.exec_driver_sql('REVOKE ALL ON meal_system_images, meal_photos FROM ' + quoted)
            c.exec_driver_sql('GRANT SELECT ON meal_system_images TO ' + quoted)
            c.exec_driver_sql('GRANT SELECT,INSERT,UPDATE,DELETE ON meal_photos TO ' + quoted)
            c.exec_driver_sql('REVOKE ALL ON transaction_allocations FROM ' + quoted)
            c.exec_driver_sql('GRANT SELECT,INSERT,UPDATE,DELETE ON transaction_allocations TO ' + quoted)
            assert ns['schema_digest'](c) == old['target_schema_sha256']
        migrate = ns['migrate_origin']
        with pytest.raises(ValueError, match='Schema differs'):
            migrate(database, role, root, dict(contract, target_schema_sha256='bad'))
        with database.connect() as c:
            assert c.scalar(text('SELECT version_num FROM alembic_version')) == '0048_transaction_allocations'
            assert not c.scalar(text("SELECT EXISTS(SELECT FROM information_schema.columns WHERE table_name='transactions' AND column_name='entry_source')"))
        assert migrate(database, role, root, contract) == 'MIGRATED'
        assert migrate(database, role, root, contract) == 'ALREADY'
        assert finance(client, home_a)[0]['allocations'][0]['amount'] == '777.25'
        with database.begin() as c:
            c.exec_driver_sql('GRANT TRUNCATE ON transaction_allocations TO ' + quoted)
        with pytest.raises(ValueError, match='grants'):
            migrate(database, role, root, contract)
        (out / 'schema.json').write_text(json.dumps({'baseline': old['target_schema_sha256'], 'target':target}))
    finally:
        command.upgrade(config(), 'head')
        grant_test_application_access(database)
