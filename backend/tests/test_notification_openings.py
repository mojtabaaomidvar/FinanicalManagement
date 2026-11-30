"""Real PostgreSQL/API checks for independent member opening receipts (KY-031)."""

import pytest
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError

from tests.conftest import API

PREFS = f"{API}/notifications/prefs"
OPEN = f"{API}/notifications/openings"
KEY = "bills:11111111-1111-4111-8111-111111111111:2026-11-30"


def test_openings_require_auth_and_do_not_accept_another_identity(client, home_a, member_a):
    assert client.post(OPEN, json={"key": KEY}).status_code == 401
    for extra in ({"member_id": member_a.member_id}, {"family_id": member_a.family_id}):
        assert client.post(OPEN, headers=home_a.h, json={"key": KEY, **extra}).status_code == 422
    assert client.get(PREFS, headers=home_a.h).json()["opened"] == []


def test_opening_is_member_private_persistent_and_idempotent(client, home_a, member_a, home_b, database):
    for _ in range(3):
        response = client.post(OPEN, headers=home_a.h, json={"key": KEY})
        assert response.status_code == 204, response.text
    assert client.get(PREFS, headers=home_a.h).json()["opened"] == [KEY]
    assert client.get(PREFS, headers=member_a.h).json()["opened"] == []
    assert client.get(PREFS, headers=home_b.h).json()["opened"] == []
    assert client.post(OPEN, headers=member_a.h, json={"key": KEY}).status_code == 204
    with database.connect() as conn:
        assert conn.execute(text("SELECT count(*) FROM notification_openings")).scalar_one() == 2


def test_opening_is_distinct_from_dismissal_and_preference_changes(client, home_a):
    assert client.get(PREFS, headers=home_a.h).json()["opened"] == []
    assert client.post(OPEN, headers=home_a.h, json={"key": KEY}).status_code == 204
    result = client.patch(PREFS, headers=home_a.h, json={"enabled": False}).json()
    assert result["opened"] == [KEY]
    assert result["dismissed"] == []
    assert result["enabled"] is False
    assert client.patch(PREFS, headers=home_a.h, json={"enabled": True}).json()["opened"] == [KEY]


def test_private_goal_opening_does_not_enter_family_dismissals(client, home_a, member_a):
    key = "goals:11111111-1111-4111-8111-111111111111:2026-11-30"
    assert client.post(OPEN, headers=member_a.h, json={"key": key}).status_code == 204
    assert client.get(PREFS, headers=member_a.h).json()["opened"] == [key]
    assert client.get(PREFS, headers=home_a.h).json()["opened"] == []
    assert client.get(PREFS, headers=member_a.h).json()["dismissed"] == []


@pytest.mark.parametrize("key", ["", "   ", "x" * 201, "unknown:item", "tasks:item\ncontent"])
def test_opening_key_validation(client, home_a, key):
    assert client.post(OPEN, headers=home_a.h, json={"key": key}).status_code == 422
    assert client.get(PREFS, headers=home_a.h).json()["opened"] == []


def test_a_new_occurrence_does_not_inherit_an_old_opening(client, home_a):
    assert client.post(OPEN, headers=home_a.h, json={"key": KEY}).status_code == 204
    tomorrow = KEY.replace("2026-11-30", "2026-12-01")
    assert tomorrow not in client.get(PREFS, headers=home_a.h).json()["opened"]


def test_database_rls_is_fail_closed_and_private_inside_one_family(client, home_a, member_a):
    from app.db.session import engine
    assert client.post(OPEN, headers=home_a.h, json={"key": KEY}).status_code == 204
    with engine.begin() as conn:
        assert conn.execute(text("SELECT count(*) FROM notification_openings")).scalar_one() == 0
        conn.execute(text("SELECT set_config('app.family_id', :id, true)"), {"id": home_a.family_id})
        assert conn.execute(text("SELECT count(*) FROM notification_openings")).scalar_one() == 0
        conn.execute(text("SELECT set_config('app.notification_member_id', :id, true)"), {"id": member_a.member_id})
        assert conn.execute(text("SELECT count(*) FROM notification_openings")).scalar_one() == 0
        conn.execute(text("SELECT set_config('app.notification_member_id', :id, true)"), {"id": home_a.member_id})
        assert conn.execute(text("SELECT key FROM notification_openings")).scalar_one() == KEY
    with pytest.raises(DBAPIError), engine.begin() as conn:
        conn.execute(text("SELECT set_config('app.family_id', :id, true)"), {"id": home_a.family_id})
        conn.execute(text("SELECT set_config('app.notification_member_id', :id, true)"), {"id": home_a.member_id})
        conn.execute(text("INSERT INTO notification_openings(family_id, member_id, key) VALUES (:fid, :mid, :key)"),
                     {"fid": home_a.family_id, "mid": member_a.member_id, "key": KEY})
