from sqlalchemy import text
from tests.conftest import API, AUTH, create_household, create_invite_token, PASSWORD, next_phone

PATH = API + '/referrals'


def register_with_code(client, code, consent=True, **fields):
    payload = dict(family_name='خانه', member_name='مدیر', phone=next_phone(), password=PASSWORD,
                   referral_code=code, referral_adult_consent=consent)
    return client.post(AUTH+'/register', json={**payload, **fields})


def test_registration_uses_only_final_code(client, database, home_a, home_b):
    first = act(client, adult(database, home_a), 'issue')['code']
    second = act(client, adult(database, home_b), 'issue')['code']
    result = register_with_code(client, second.lower())
    assert result.status_code == 200 and result.json()['referral_recorded']
    assert second not in result.text and home_b.member_id not in result.text
    assert register_with_code(client, first, phone=result.json()['member']['phone']).status_code == 409
    assert client.get(PATH, headers=home_a.h).json()['count'] == 0
    assert client.get(PATH, headers=home_b.h).json()['count'] == 1
    headers = {'Authorization':'Bearer '+result.json()['session_token']}
    assert client.get(PATH, headers=headers).json()['confirmed']
    assert client.post(PATH, headers=headers, json={'action':'withdraw'}).status_code == 200
    assert client.get(PATH, headers=home_b.h).json()['count'] == 0


def test_registration_remains_optional(client, database, home_a):
    code = act(client, adult(database, home_a), 'issue')['code']
    for value, consent in [(code,False), ('',True), (None,False), (home_a.family_code,True), ('KY-FAKE',True)]:
        result = register_with_code(client, value, consent)
        assert result.status_code == 200 and not result.json()['referral_recorded']
    assert client.get(PATH,headers=home_a.h).json()['count'] == 0
    act(client, home_a, 'revoke')
    assert not register_with_code(client,code).json()['referral_recorded']


def test_registration_only_after_otp(client, database, home_a, monkeypatch):
    from app.services import otp
    code = act(client, adult(database, home_a), 'issue')['code']
    monkeypatch.setattr(otp,'is_otp_enabled',lambda db: True)
    monkeypatch.setattr(otp,'is_dev_mode',lambda db: True)
    phone = next_phone()
    result = register_with_code(client,code,phone=phone)
    assert result.status_code == 400
    assert client.get(PATH,headers=home_a.h).json()['count'] == 0
    challenge = client.post(AUTH+'/otp/request',json={'phone':phone})
    assert challenge.status_code == 200
    verified = register_with_code(client,code,phone=phone,otp_code=challenge.json()['code'])
    assert verified.status_code == 200 and verified.json()['referral_recorded']
    assert client.get(PATH,headers=home_a.h).json()['count'] == 1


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
