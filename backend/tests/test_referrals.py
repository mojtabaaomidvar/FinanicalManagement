from sqlalchemy import text
from tests.conftest import API, AUTH, create_household, create_invite_token

PATH = API + '/referrals'


def adult(db, actor):
    with db.begin() as conn:
        conn.execute(text("UPDATE members SET birth_date='1985-01-01', relation='خودم' WHERE id=:id"), {'id': actor.member_id})
    return actor


def act(client, who, action, code='', expected=200):
    r = client.post(PATH, headers=who.h, json=dict(action=action, code=code))
    assert r.status_code == expected, r.text
    return r.json()


def test_public_sharing_remains_separate(client, database, home_a):
    assert client.get(PATH).status_code == 401
    assert not client.get(PATH, headers=home_a.h).json()['eligible']
    act(client, home_a, 'issue', expected=403)
    adult(database, home_a)
    invite = create_invite_token(client, home_a)
    code = act(client, home_a, 'issue')['code']
    assert code.startswith('KY-') and code == act(client, home_a, 'issue')['code']
    assert client.get(AUTH + '/invite/' + invite).status_code == 200
    assert client.get(AUTH + '/invite/' + code).status_code != 200
    assert client.post(PATH, headers=home_a.h, json={'action':'issue','family_id':home_a.family_id}).status_code == 422
    act(client, home_a, 'confirm', code, 409)


def test_one_independent_family_and_withdrawal(client, database, home_a):
    code = act(client, adult(database, home_a), 'issue')['code']
    b = adult(database, create_household(client))
    assert client.get(PATH, headers=b.h).json()['can_confirm']
    act(client, b, 'confirm', home_a.family_code, 409)
    assert act(client, b, 'confirm', code.lower())['confirmed']
    act(client, b, 'confirm', code, 409)
    r = client.get(PATH, headers=home_a.h)
    assert r.json()['count'] == 1 and 'no-store' in r.headers['cache-control']
    assert set(r.json()) == {'code','issued','eligible','count','confirmed','can_confirm'}
    assert b.family_id not in r.text and b.phone not in r.text
    assert not act(client, b, 'withdraw')['confirmed']
    assert client.get(PATH, headers=home_a.h).json()['count'] == 0
    act(client, b, 'confirm', code, 409)


def test_disabled_revoked_and_prior_families(client, database, home_a, home_b, member_a):
    code = act(client, adult(database, home_a), 'issue')['code']
    act(client, adult(database, home_b), 'confirm', code, 409)
    act(client, adult(database, member_a), 'confirm', code, 403)
    b = adult(database, create_household(client))
    assert act(client, b, 'confirm', code)['confirmed']
    assert not act(client, home_a, 'revoke')['issued']
    assert not client.get(PATH, headers=b.h).json()['confirmed']
    c = adult(database, create_household(client))
    act(client, c, 'confirm', code, 409)
    with database.begin() as conn:
        conn.execute(text('UPDATE members SET birth_date=current_date WHERE id=:id'), {'id':c.member_id})
    act(client, c, 'issue', expected=403)
    act(client, c, 'confirm', code, 403)
