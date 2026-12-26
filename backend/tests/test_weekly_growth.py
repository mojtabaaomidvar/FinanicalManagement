from datetime import date, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from sqlalchemy import text

from app.services import weekly_growth as growth
from tests.conftest import AUTH, accept_invite, approve_join_request, create_invite_token, login_as, next_phone
from tests.test_shopping_offline import mutation, send
from tests.test_resource_sync import command as resource_command, send as deliver

URL = '/api/v1/usage/weekly-consent'
TASKS = '/api/v1/tasks'


def adult(database, actor):
    with database.begin() as db:
        db.execute(text("UPDATE members SET birth_date='1990-01-01', relation='سایر' WHERE id=:id"),
                   {'id': actor.member_id})


def consent(client, actor, enabled=True):
    return client.put(URL, json={'enabled': enabled}, headers=actor.h)


def test_private_opt_in_only(client, database, home_a, member_a):
    assert client.get(URL).status_code == 401
    assert consent(client, home_a).status_code == 403
    adult(database, home_a)
    info = client.get(URL, headers=home_a.h)
    assert info.json() == {'eligible': True, 'enabled': False, 'scheduled': False}
    assert info.headers['cache-control'] == 'no-store'
    for extra in ({'enabled': 'true'}, {'enabled': True, 'member_id': member_a.member_id}):
        assert client.put(URL, json=extra, headers=home_a.h).status_code == 422
    assert consent(client, home_a).json() == {'eligible': True, 'enabled': True, 'scheduled': True}
    assert client.get(URL, headers=member_a.h).json()['enabled'] is False
    members = client.get(f'{AUTH}/members', headers=member_a.h)
    assert members.status_code == 200 and 'weekly_growth_from' not in members.text
    assert not consent(client, home_a, False).json()['enabled']


def test_child_history_survives_self_edits(client, database, member_a):
    adult(database, member_a)
    assert consent(client, member_a).status_code == 403


def test_backup_cannot_reactivate_an_old_choice(client, database, home_a):
    from app.management.host import RESET_RESTORED_CONSENT
    adult(database, home_a)
    assert consent(client, home_a).json()['enabled']
    with database.begin() as db:
        db.exec_driver_sql(RESET_RESTORED_CONSENT)
    assert client.get(URL, headers=home_a.h).json() == {
        'eligible': True, 'enabled': False, 'scheduled': False,
    }


def test_migration_rollback_and_conservative_default(client, database, home_a):
    from alembic import command
    from alembic.config import Config
    from tests.conftest import BACKEND_DIR, MIGRATION_URL, grant_test_application_access

    cfg = Config(str(BACKEND_DIR / 'alembic.ini'))
    cfg.set_main_option('script_location', str(BACKEND_DIR / 'alembic'))
    cfg.attributes['migration_url'] = MIGRATION_URL.render_as_string(hide_password=False)
    adult(database, home_a)
    assert consent(client, home_a).json()['enabled']
    try:
        command.downgrade(cfg, '0049_transaction_entry_source')
        with database.connect() as db:
            from app.management.host import RESET_RESTORED_CONSENT
            db.exec_driver_sql(RESET_RESTORED_CONSENT)
            assert db.scalar(text("SELECT to_regclass('weekly_growth_summary')")) is None
            assert db.scalar(text('SELECT count(*) FROM members')) == 1
    finally:
        command.upgrade(cfg, 'head')
        grant_test_application_access(database)
    assert client.get(URL, headers=home_a.h).json()['enabled'] is False


@pytest.mark.parametrize('change', ["relation='فرزند'", "birth_date='2020-05-01'", 'birth_date=NULL',
                                    "document_access_not_before='2099-01-01'", "membership_state='suspended'"])
def test_ineligibility_clears_even_external_changes(client, database, home_a, change):
    adult(database, home_a)
    assert consent(client, home_a).json()['enabled']
    with database.begin() as db:
        result = db.execute(text(f'UPDATE members SET {change} WHERE id=:id RETURNING weekly_growth_from'),
                            {'id': home_a.member_id})
        assert result.scalar_one() is None
    assert consent(client, home_a).status_code == 403


def test_committed_actor_only_and_withdrawal(client, database, home_a, home_b):
    phone = next_phone()
    accept_invite(client, create_invite_token(client, home_a), name='عضو دوم', phone=phone, relation='همسر')
    approve_join_request(client, home_a, phone)
    member_a = login_as(client, phone)
    start = growth.saturday(growth.utcnow())
    for actor in (home_a, member_a):
        adult(database, actor)
        assert consent(client, actor).json()['scheduled']
    assert growth.population(start) == {}
    with database.begin() as db:
        db.execute(text('UPDATE members SET weekly_growth_from=:start WHERE weekly_growth_from IS NOT NULL'), {'start': start})
    week = growth.Week(start)
    week.reconcile(growth.population(start), initial=True)
    client.app.state.weekly_growth.week = week
    assert len(week.homes) == 1
    assert client.get(TASKS, headers=home_a.h).status_code == 200
    assert client.post(TASKS, headers=home_a.h, json={}).status_code == 422
    assert client.post(TASKS, headers=home_b.h, json={'title': 'دیگر'}).status_code == 201
    assert not week.actors
    queued = mutation('task.create', str(uuid4()), None, title='کار')
    send(client, home_a, queued)
    assert list(week.modules.values()) == ['tasks']
    week.actors.clear()
    week.modules.clear()
    send(client, home_a, queued)
    assert not week.actors
    task = client.get(TASKS, headers=home_a.h).json()[0]
    result = client.patch(f"{TASKS}/{task['id']}", headers=home_a.h,
                          json={'title': 'کار', 'base_revision': task['revision']})
    assert result.status_code == 200 and not week.actors
    edited = client.patch(f"{TASKS}/{task['id']}", headers=home_a.h,
                          json={'title': 'کار دیگر', 'base_revision': result.json()['revision']})
    assert edited.status_code == 200 and list(week.modules.values()) == ['tasks']
    from app.models.shopping_sync import ShoppingSyncReceipt
    from sqlalchemy import event

    def fail(*args):
        raise RuntimeError('receipt failed')

    week.actors.clear()
    week.modules.clear()
    pet = resource_command('pets', {'name': 'پیشی', 'species': 'گربه'})
    event.listen(ShoppingSyncReceipt, 'before_insert', fail)
    try:
        with pytest.raises(RuntimeError, match='receipt failed'):
            deliver(client, home_a, pet)
        assert not week.actors
    finally:
        event.remove(ShoppingSyncReceipt, 'before_insert', fail)
    deliver(client, home_a, pet)
    assert list(week.modules.values()) == ['pets']
    week.actors.clear()
    week.modules.clear()
    deliver(client, home_a, pet)
    assert not week.actors
    for actor in (home_a, home_a, member_a):
        r = client.post(TASKS, headers=actor.h, json={'title': 'خصوصی'})
        assert r.status_code == 201
        assert (week.actors[week.key(UUID(home_a.family_id))] is None) == (actor == member_a)
    assert 'خصوصی' not in repr(vars(week)) and member_a.member_id not in repr(vars(week))
    assert not consent(client, member_a, False).json()['enabled']
    assert not week.actors and not week.modules and not week.homes
    assert consent(client, member_a).json()['scheduled']
    assert client.post(TASKS, headers=home_a.h, json={'title': 'دوباره'}).status_code == 201
    assert not week.actors


def test_close_does_not_publish_if_late_withdrawal(database):
    start = date(2026, 12, 19)
    growth.publish(start, 20, 10, 2)
    with database.begin() as db:
        assert db.scalar(text('SELECT count(*) FROM weekly_growth_summary')) == 0
    growth.publish(start, None, None, 0)
    growth.publish(start, 20, 10, 0)
    with database.begin() as db:
        assert db.execute(text('SELECT week_start, active, multiple FROM weekly_growth_summary')).all() == [(start, None, None)]


def test_bounds_and_purge():
    start = date(2026, 12, 19)
    at = datetime.fromisoformat('2026-12-25T20:30:00+00:00')
    assert growth.saturday(at) == start + growth.WEEK
    assert growth.saturday(at - timedelta(microseconds=1)) == start
    group = {uuid4(): 2 for _ in range(40)}
    week = growth.Week(start)
    week.reconcile(group, initial=True)
    for i, fid in enumerate(list(group)[:20]):
        week.record(fid, uuid4(), 'tasks')
        week.record(fid, uuid4(), 'shopping' if i < 10 else 'tasks')
    assert week.close() == (start, 20, 10, 80)
    assert not week.secret and not week.homes and not week.actors and not week.modules
    assert growth.protected_counts(29, 20, 10) == (None, None)
    assert growth.protected_counts(40, 20, 11) == (20, None)
    assert growth.protected_counts(40, 0, 0) == (0, None)


def test_commit_during_initialization_invalidates_whole_week(monkeypatch):
    collector = growth.Collector()
    start = growth.saturday(growth.utcnow())
    monkeypatch.setattr(growth, 'population', lambda day: {})
    collector.record(start, uuid4(), uuid4(), {'tasks'})
    collector.begin(start)
    assert collector.week is None and collector.pending is None


def test_closed_week_from_scheduler_to_owner_report(database, monkeypatch):
    from app.management.weekly import read_closed, owner_week

    boundary = datetime.fromisoformat('2026-12-25T20:30:00+00:00')
    before = boundary - timedelta(seconds=1)
    clock = [before]
    monkeypatch.setattr(growth, 'utcnow', lambda: clock[0])
    collector = growth.Collector()
    week = growth.Week(growth.saturday(before))
    collector.week = week
    # Stand in for thirty enrolled homes without writing sample profiles.
    homes = {uuid4(): 2 for _ in range(30)}
    week.reconcile(homes, initial=True)
    for i, family in enumerate(list(homes)[:20]):
        week.record(family, uuid4(), 'shopping')
        week.record(family, uuid4(), 'tasks' if i < 10 else 'shopping')
    real_publish = growth.publish

    def publish_sample(start, active, multiple, expected):
        assert expected == 60 and not week.secret and not week.homes
        real_publish(start, active, multiple, 0)

    def advance(delay):
        if clock[0] == boundary:
            return True
        clock[0] = boundary
        return False

    monkeypatch.setattr(growth, 'publish', publish_sample)
    monkeypatch.setattr(collector.stop, 'wait', advance)
    try:
        collector.run()
        assert collector.week.start == growth.saturday(boundary)
        assert not collector.week.homes
    finally:
        collector.discard()

    def query(statement, parameters):
        import json
        with database.connect() as connection:
            for command in statement.split(';'):
                if command.strip().startswith('SELECT'):
                    return json.dumps(connection.scalar(text(command)))

    class Driver:
        def read(self, section, arguments):
            assert section == 'weekly-growth' and arguments == {}
            return read_closed(query)

    report = owner_week(Driver(), boundary.isoformat())
    assert report == {'start': '2026-12-19', 'end': '2026-12-25',
                      'active': {'status': 'measured', 'value': 20},
                      'multi_module': {'status': 'measured', 'value': 0.5}}


def test_timer_purges_state_once_without_sql(monkeypatch):
    collector = growth.Collector()
    start = growth.saturday(growth.utcnow())
    homes = {uuid4(): 3 for _ in range(40)}
    monkeypatch.setattr(growth, 'population', lambda day: homes.copy())
    collector.begin(start)
    try:
        original = collector.week
        family = next(iter(homes))
        collector.record(start, family, uuid4(), {'tasks'})
        homes[family] = 2
        original.reconcile(homes)
        assert not original.actors and len(original.homes) == 39
        collector.rollover(start)
        collector.rollover(start)
        assert collector.pending == (start, 0, None, 119)
        assert collector.week is None and not original.secret and not original.homes
    finally:
        collector.discard()
