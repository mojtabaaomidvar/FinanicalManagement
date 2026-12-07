"""KY-004 through real auth/API and restricted PostgreSQL; no synthetic money ledger."""
import json
import uuid
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal

import pytest
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from tests.conftest import API, AUTH, expect_status


def cmd(**values):
    return {"operation_id": str(uuid.uuid4()), "confirmed": True, **values}


def account(client, who, title="حساب آزمایش", balance="0"):
    return expect_status(client.post(API + "/accounts", headers=who.h, json={
        "member_id": who.member_id, "title": title, "kind": "wallet", "initial_balance": balance,
    }), 201).json()["id"]


def create(client, who, mode="family_wallet", **extra):
    body = cmd(title="خرید آزمایشی خانواده", target_amount="100", funding_mode=mode, note="یادداشت فقط مدیر", **extra)
    result = expect_status(client.post(API + "/family-savings", headers=who.h, json=body), 201).json()
    return result, body


def goal(client, who, gid):
    return expect_status(client.get(API + "/family-savings/" + gid, headers=who.h), 200).json()


def revision(client, who, gid):
    return goal(client, who, gid)["revision"]


def wallet(client, who, aid):
    return expect_status(client.get(API + "/family-wallets/" + aid + "/balance", headers=who.h), 200).json()


def write(client, who, aid, tx, **extra):
    body = cmd(base_revision=wallet(client, who, aid)["revision"], transaction=tx, **extra)
    response = client.post(API + "/family-wallets/" + aid + "/transactions", headers=who.h, json=body)
    return response, body


def transfer(who, source, target, amount="200"):
    return {"type": "transfer", "category": "transfer", "amount": amount, "date": "2026-12-07",
            "member_id": who.member_id, "account_id": source, "to_account_id": target}


def funded(client, who):
    made, _ = create(client, who)
    gid, aid = made["goal_id"], made["wallet_account_id"]
    source = account(client, who, balance="1000")
    response, request = write(client, who, aid, transfer(who, source, aid))
    result = expect_status(response, 200).json()
    return gid, aid, source, result, request


def invite(client, who, gid, member, enabled=True):
    method = client.put if enabled else client.delete
    # TestClient.delete has no json kwarg; request preserves the actual DELETE body.
    return expect_status(client.request("PUT" if enabled else "DELETE",
        API + f"/family-savings/{gid}/members/{member.member_id}", headers=who.h,
        json=cmd(base_revision=revision(client, who, gid))), 200).json()


@pytest.mark.parametrize("mode", ["family_wallet", "personal_accounts"])
def test_create_mode_is_exact_and_replays_do_not_create_wallet_or_goal_twice(client, home_a, mode):
    result, body = create(client, home_a, mode)
    repeated = expect_status(client.post(API + "/family-savings", headers=home_a.h, json=body), 201).json()
    assert repeated["entity_id"] == result["entity_id"] and repeated["replayed"] is True
    rows = client.get(API + "/family-savings", headers=home_a.h).json()["goals"]
    assert len(rows) == 1 and rows[0]["funding_mode"] == mode and rows[0]["progress"] == "0"
    assert len(client.get(API + "/family-wallets", headers=home_a.h).json()) == (1 if mode == "family_wallet" else 0)
    assert client.get(API + "/accounts", headers=home_a.h).json() == []
    assert client.get(API + "/accounts?view=transfer-targets", headers=home_a.h).json() == []
    assert client.get(API + "/transactions", headers=home_a.h).json() == []


def test_wallet_shared_payment_is_one_transaction_with_durable_replay_and_exact_surplus(client, home_a, member_a):
    gid, aid, source, incoming, _ = funded(client, home_a)
    assert goal(client, home_a, gid)["progress"] == "200"
    assert goal(client, home_a, gid)["surplus"] == "100"
    invite(client, home_a, gid, member_a)
    view = goal(client, member_a, gid)
    assert view["note"] is None and view["can_manage"] is False
    response, body = write(client, member_a, aid, {"type": "expense", "category": "food", "amount": "50.25",
        "date": "2026-12-07", "account_id": aid})
    saved = expect_status(response, 200).json()
    repeated = expect_status(client.post(API + f"/family-wallets/{aid}/transactions", headers=member_a.h, json=body), 200).json()
    assert repeated["replayed"] is True and saved["transaction_id"] == repeated["transaction_id"]
    assert goal(client, home_a, gid)["progress"] == "149.75"
    assert goal(client, member_a, gid)["my_contribution"] == "-50.25"
    assert len(client.get(API + "/transactions", headers=home_a.h).json()) == 2
    assert client.get(API + f"/family-savings/operations/{saved['operation_id']}", headers=member_a.h).json()["replayed"] is True


def test_unauthorized_goal_wallet_and_receipts_are_not_visible(client, home_a, member_a, home_b):
    gid, aid, _, saved, _ = funded(client, home_a)
    for actor in (member_a, home_b):
        expect_status(client.get(API + f"/family-savings/{gid}", headers=actor.h), 404)
        expect_status(client.get(API + f"/family-wallets/{aid}/balance", headers=actor.h), 404)
        expect_status(client.get(API + f"/accounts/{aid}/balance", headers=actor.h), 404)
        expect_status(client.get(API + f"/family-savings/operations/{saved['operation_id']}", headers=actor.h), 404)
        assert client.get(API + "/family-wallets", headers=actor.h).json() == []


def test_reference_redaction_changes_with_current_invitation_without_hiding_money(client, home_a, member_a):
    gid, aid, source, _, _ = funded(client, home_a)
    before = client.get(API + "/transactions", headers=member_a.h).json()
    assert len(before) == 1 and Decimal(before[0]["amount"]) == 200
    assert before[0]["account_id"] == source and before[0]["to_account_id"] is None
    assert before[0]["account_reference_state"]["destination"] == "restricted"
    assert before[0]["family_wallet_ids"] is None
    invite(client, home_a, gid, member_a)
    after = client.get(API + "/transactions", headers=member_a.h).json()
    assert after[0]["to_account_id"] == aid
    assert after[0]["family_wallet_ids"] == [aid]
    invite(client, home_a, gid, member_a, False)
    revoked = client.get(API + "/transactions", headers=member_a.h).json()
    assert revoked == before
    expect_status(client.get(API + f"/family-savings/{gid}", headers=member_a.h), 404)


@pytest.mark.parametrize("change", [{"confirmed": False}, {"target_amount": "0"}, {"target_amount": "1.001"},
                                     {"target_amount": "NaN"}, {"family_id": str(uuid.uuid4())}, {"progress": "1000"}])
def test_invalid_or_unconfirmed_create_never_creates_money_or_metadata(client, home_a, change):
    body = cmd(title="آزمایش", target_amount="100", funding_mode="family_wallet")
    body.update(change)
    expect_status(client.post(API + "/family-savings", headers=home_a.h, json=body), 422)
    assert client.get(API + "/family-wallets", headers=home_a.h).json() == []
    assert client.get(API + "/family-savings", headers=home_a.h).json()["goals"] == []


def test_changed_payload_or_stale_snapshot_has_no_new_write(client, home_a):
    gid, aid, source, _, used = funded(client, home_a)
    changed = {**used, "transaction": transfer(home_a, source, aid, "1")}
    expect_status(client.post(API + f"/family-wallets/{aid}/transactions", headers=home_a.h, json=changed), 409)
    stale = cmd(base_revision=0, transaction=transfer(home_a, source, aid, "1"))
    expect_status(client.post(API + f"/family-wallets/{aid}/transactions", headers=home_a.h, json=stale), 409)
    assert goal(client, home_a, gid)["progress"] == "200"
    assert len(client.get(API + "/transactions", headers=home_a.h).json()) == 1


def test_wallet_cannot_overdraw_or_use_a_manual_correction(client, home_a):
    gid, aid, _, _, _ = funded(client, home_a)
    response, _ = write(client, home_a, aid, {"type": "expense", "category": "food", "amount": "201",
        "date": "2026-12-07", "account_id": aid})
    expect_status(response, 409)
    expect_status(client.post(API + f"/accounts/{aid}/corrections", headers=home_a.h,
        json={"operation_id": str(uuid.uuid4()), "base_revision": 1, "mode": "ledger", "target_balance": "999"}), 404)
    assert goal(client, home_a, gid)["progress"] == "200"


def test_legacy_financial_routes_cannot_bypass_explicit_family_wallet_operation(client, home_a):
    gid, aid, source, saved, _ = funded(client, home_a)
    expect_status(client.post(API + "/transactions", headers=home_a.h,
        json=transfer(home_a, source, aid, "1")), 422)
    expect_status(client.delete(API + "/transactions/" + saved["transaction_id"], headers=home_a.h), 422)
    assert goal(client, home_a, gid)["progress"] == "200"


def personal_setup(client, who):
    saved, _ = create(client, who, "personal_accounts")
    gid = saved["goal_id"]
    source = account(client, who, "منبع", "1000")
    target = account(client, who, "مشارکت", "0")
    expect_status(client.put(API + f"/family-savings/{gid}/accounts/{target}", headers=who.h,
        json=cmd(base_revision=revision(client, who, gid), active=True)), 200)
    tx = expect_status(client.post(API + "/transactions", headers=who.h,
        json=transfer(who, source, target, "100")), 201).json()
    return gid, source, target, tx


def test_personal_allocation_uses_explicit_real_transfer_and_ordinary_spending_does_not_change_it(client, home_a):
    gid, source, target, tx = personal_setup(client, home_a)
    assert goal(client, home_a, gid)["progress"] == "0"
    candidates = client.get(API + f"/family-savings/{gid}/eligible-transfers", headers=home_a.h).json()
    selected = next(item for item in candidates if item["id"] == tx["id"])
    body = cmd(base_revision=revision(client, home_a, gid), transaction_fingerprint=selected["transaction_fingerprint"])
    result = expect_status(client.put(API + f"/family-savings/{gid}/transfers/{tx['id']}", headers=home_a.h, json=body), 200).json()
    assert goal(client, home_a, gid)["progress"] == "100"
    replay = client.put(API + f"/family-savings/{gid}/transfers/{tx['id']}", headers=home_a.h, json=body)
    assert expect_status(replay, 200).json()["replayed"] is True
    expect_status(client.post(API + "/transactions", headers=home_a.h, json={"member_id": home_a.member_id,
        "type": "expense", "category": "food", "amount": "20", "date": "2026-12-07", "account_id": target}), 201)
    assert goal(client, home_a, gid)["progress"] == "100"
    expect_status(client.patch(API + "/transactions/" + tx["id"], headers=home_a.h,
        json=transfer(home_a, source, target, "60")), 204)
    assert goal(client, home_a, gid)["progress"] == "60"
    expect_status(client.delete(API + "/transactions/" + tx["id"], headers=home_a.h), 204)
    assert goal(client, home_a, gid)["progress"] == "0"


def test_personal_create_transfer_links_in_the_same_commit_and_protects_foreign_account(client, home_a, home_b):
    gid, source, target, _ = personal_setup(client, home_a)
    foreign = account(client, home_b)
    expect_status(client.put(API + f"/family-savings/{gid}/accounts/{foreign}", headers=home_a.h,
        json=cmd(base_revision=revision(client, home_a, gid), active=True)), 404)
    body = cmd(base_revision=revision(client, home_a, gid), transaction=transfer(home_a, source, target, "30"))
    saved = expect_status(client.post(API + f"/family-savings/{gid}/transfers", headers=home_a.h, json=body), 201).json()
    assert goal(client, home_a, gid)["progress"] == "30"
    assert saved["transaction_id"] != "" and len(client.get(API + "/transactions", headers=home_a.h).json()) == 2


def test_delete_goal_preserves_wallet_money_and_independent_access(client, home_a, member_a):
    gid, aid, _, _, _ = funded(client, home_a)
    invite(client, home_a, gid, member_a)
    response = client.request("DELETE", API + f"/family-savings/{gid}", headers=home_a.h,
                              json=cmd(base_revision=revision(client, home_a, gid)))
    expect_status(response, 200)
    assert wallet(client, home_a, aid)["balance"] == "200"
    assert wallet(client, member_a, aid)["goal_id"] is None
    paid, _ = write(client, member_a, aid, {"type": "expense", "category": "food", "amount": "10",
        "date": "2026-12-07", "account_id": aid})
    expect_status(paid, 200)
    assert wallet(client, home_a, aid)["balance"] == "190"


def test_member_exit_preserves_financial_history_but_ends_session_and_visibility(client, home_a, member_a):
    gid, aid, _, _, _ = funded(client, home_a)
    invite(client, home_a, gid, member_a)
    paid, _ = write(client, member_a, aid, {"type": "expense", "category": "food", "amount": "10",
        "date": "2026-12-07", "account_id": aid})
    expect_status(paid, 200)
    expect_status(client.delete(AUTH + "/members/" + member_a.member_id, headers=home_a.h), 200)
    assert wallet(client, home_a, aid)["balance"] == "190"
    assert len(client.get(API + "/transactions", headers=home_a.h).json()) == 2
    assert member_a.member_id not in {m["id"] for m in client.get(AUTH + "/session", headers=home_a.h).json()["members"]}
    expect_status(client.get(AUTH + "/session", headers=member_a.h), 401)


def test_database_refuses_family_money_without_authoritative_operation(client, home_a, raw_sql):
    gid, aid, _, _, _ = funded(client, home_a)
    raw_sql.execute(text("SELECT set_config('app.family_id',:f,true),set_config('app.document_member_id',:m,true)"),
                    {"f": home_a.family_id, "m": home_a.member_id})
    assert raw_sql.execute(text("SELECT rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user")).one() == (False, False)
    with pytest.raises(IntegrityError):
        raw_sql.execute(text("INSERT INTO transactions(family_id,member_id,type,amount,category,date,account_id) "
            "VALUES(:f,:m,'income',999,'salary','2026-12-07',:a)"),
            {"f": home_a.family_id, "m": home_a.member_id, "a": aid})
    raw_sql.rollback()
    assert goal(client, home_a, gid)["progress"] == "200"


def test_prepared_receipt_cannot_be_committed_as_success(client, home_a, raw_sql):
    raw_sql.execute(text("SELECT set_config('app.family_id',:f,true),set_config('app.document_member_id',:m,true)"),
                    {"f": home_a.family_id, "m": home_a.member_id})
    raw_sql.execute(text("INSERT INTO family_savings_operations(family_id,operation_id,actor_id,kind,request_hash,resource_id) "
        "VALUES(:f,:o,:m,'create_goal',:h,:r)"), {"f": home_a.family_id, "m": home_a.member_id,
        "o": str(uuid.uuid4()), "r": str(uuid.uuid4()), "h": "0"*64})
    with pytest.raises(IntegrityError):
        raw_sql.commit()
    raw_sql.rollback()


def test_disabled_source_is_unknown_not_zero_and_does_not_freeze_existing_wallet_funds(client, home_a, monkeypatch, tmp_path):
    gid, aid, _, _, _ = funded(client, home_a)
    path = tmp_path / "runtime.json"
    path.write_text(json.dumps({"feature_transactions": "disabled"}), encoding="utf-8")
    monkeypatch.setenv("KHANEYAR_RUNTIME_FILE", str(path))
    value = goal(client, home_a, gid)
    assert value["progress"] is None and value["progress_status"] == "unavailable"
    path.write_text(json.dumps({"feature_goals": "disabled"}), encoding="utf-8")
    paid, _ = write(client, home_a, aid, {"type": "expense", "category": "food", "amount": "10",
        "date": "2026-12-07", "account_id": aid})
    expect_status(paid, 200)
    assert wallet(client, home_a, aid)["balance"] == "190"


def test_delete_goal_and_wallet_transaction_receipts_replay_after_resource_deletion(client, home_a):
    gid, aid, _, incoming, _ = funded(client, home_a)
    delete_tx = cmd(action="delete", transaction_id=incoming["transaction_id"], base_revision=wallet(client, home_a, aid)["revision"])
    url = API + f"/family-wallets/{aid}/transactions"
    first = expect_status(client.post(url, headers=home_a.h, json=delete_tx), 200).json()
    again = expect_status(client.post(url, headers=home_a.h, json=delete_tx), 200).json()
    assert again["operation_id"] == first["operation_id"] and again["replayed"]
    deletion = cmd(base_revision=revision(client, home_a, gid))
    url = API + f"/family-savings/{gid}"
    expect_status(client.request("DELETE", url, headers=home_a.h, json=deletion), 200)
    assert expect_status(client.request("DELETE", url, headers=home_a.h, json=deletion), 200).json()["replayed"]
    assert wallet(client, home_a, aid)["balance"] == "0"


def test_concurrent_same_operation_creates_one_payment_and_concurrent_spending_cannot_overdraw(client, home_a):
    gid, aid, _, _, _ = funded(client, home_a)
    url = API + f"/family-wallets/{aid}/transactions"
    body = cmd(base_revision=wallet(client, home_a, aid)["revision"], transaction={
        "type": "expense", "category": "food", "amount": "150", "date": "2026-12-07", "account_id": aid})
    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(lambda _: client.post(url, headers=home_a.h, json=body), range(2)))
    assert [response.status_code for response in responses] == [200, 200]
    assert responses[0].json()["transaction_id"] == responses[1].json()["transaction_id"]
    snapshot = wallet(client, home_a, aid)["revision"]
    bodies = [cmd(base_revision=snapshot, transaction={"type": "expense", "category": "food", "amount": "40",
        "date": "2026-12-07", "account_id": aid}) for _ in range(2)]
    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(lambda request: client.post(url, headers=home_a.h, json=request), bodies))
    assert sorted(response.status_code for response in responses) == [200, 409]
    assert goal(client, home_a, gid)["progress"] == "10"


def test_revoked_actor_cannot_read_own_old_receipt_and_stale_invitation_blocks_payment(client, home_a, member_a):
    gid, aid, _, _, _ = funded(client, home_a)
    invite(client, home_a, gid, member_a)
    paid, _ = write(client, member_a, aid, {"type": "expense", "category": "food", "amount": "10",
        "date": "2026-12-07", "account_id": aid})
    receipt_id = expect_status(paid, 200).json()["operation_id"]
    old_revision = wallet(client, member_a, aid)["revision"]
    invite(client, home_a, gid, member_a, False)
    expect_status(client.get(API + f"/family-savings/operations/{receipt_id}", headers=member_a.h), 404)
    expect_status(client.post(API + f"/family-wallets/{aid}/transactions", headers=member_a.h,
        json=cmd(base_revision=old_revision, transaction={"type": "expense", "category": "food", "amount": "10",
            "date": "2026-12-07", "account_id": aid})), 404)
    assert goal(client, home_a, gid)["progress"] == "190"


def test_structural_edit_unlinks_but_amount_edit_and_unlink_never_duplicate_money(client, home_a):
    gid, source, target, tx = personal_setup(client, home_a)
    candidate = client.get(API + f"/family-savings/{gid}/eligible-transfers", headers=home_a.h).json()[0]
    expect_status(client.put(API + f"/family-savings/{gid}/transfers/{tx['id']}", headers=home_a.h,
        json=cmd(base_revision=revision(client, home_a, gid), transaction_fingerprint=candidate["transaction_fingerprint"])), 200)
    other = account(client, home_a)
    expect_status(client.patch(API + f"/transactions/{tx['id']}", headers=home_a.h,
        json=transfer(home_a, source, other, "100")), 204)
    assert goal(client, home_a, gid)["progress"] == "0"
    assert len(client.get(API + "/transactions", headers=home_a.h).json()) == 1


def test_raw_goal_and_wallet_tables_fail_closed_without_actor_or_with_foreign_actor(client, home_a, home_b, raw_sql):
    gid, aid, _, _, _ = funded(client, home_a)
    for member_id in ("", home_b.member_id):
        raw_sql.execute(text("SELECT set_config('app.family_id',:f,true),set_config('app.document_member_id',:m,true)"),
            {"f": home_a.family_id, "m": member_id})
        assert raw_sql.scalar(text("SELECT count(*) FROM family_savings_goals")) == 0
        assert raw_sql.scalar(text("SELECT count(*) FROM accounts WHERE ownership_scope='family'")) == 0
        assert raw_sql.scalar(text("SELECT public.savings_total(:g,false)"), {"g": gid}) is None
        assert raw_sql.scalar(text("SELECT public.wallet_ledger_balance(:a,NULL)"), {"a": aid}) is None
        raw_sql.rollback()


@pytest.mark.parametrize("feature", ["transactions", "goals"])
def test_read_only_feature_cannot_be_bypassed_by_savings_write(client, home_a, monkeypatch, tmp_path, feature):
    gid, source, target, _ = personal_setup(client, home_a)
    body = cmd(base_revision=revision(client, home_a, gid), transaction=transfer(home_a, source, target, "10"))
    path = tmp_path / "runtime.json"
    path.write_text(json.dumps({f"feature_{feature}": "read_only"}), encoding="utf-8")
    monkeypatch.setenv("KHANEYAR_RUNTIME_FILE", str(path))
    response = expect_status(client.post(API + f"/family-savings/{gid}/transfers", headers=home_a.h, json=body), 503)
    assert response.json()["error"] == "FEATURE_READ_ONLY"
    assert goal(client, home_a, gid)["progress"] == "0"


def test_two_personal_sides_total_zero_member_history_private_and_revoked_share_retained(client, home_a, member_a, raw_sql):
    saved, _ = create(client, home_a, "personal_accounts")
    gid = saved["goal_id"]
    invite(client, home_a, gid, member_a)
    source, target = account(client, home_a, balance="1000"), account(client, member_a)
    for actor, aid in ((home_a, source), (member_a, target)):
        expect_status(client.put(API + f"/family-savings/{gid}/accounts/{aid}", headers=actor.h,
            json=cmd(base_revision=revision(client, actor, gid), active=True)), 200)
    body = cmd(base_revision=revision(client, home_a, gid), transaction=transfer(home_a, source, target, "40"))
    expect_status(client.post(API + f"/family-savings/{gid}/transfers", headers=home_a.h, json=body), 201)
    assert goal(client, home_a, gid)["progress"] == "0"
    assert goal(client, home_a, gid)["my_contribution"] == "-40"
    assert goal(client, member_a, gid)["my_contribution"] == "40"
    rows = client.get(API + f"/family-savings/{gid}/transfers", headers=member_a.h).json()
    assert len(rows) == 1 and rows[0]["member_id"] == member_a.member_id and "account_id" not in rows[0]
    expect_status(client.get(API + f"/family-savings/{gid}/transfers?management=true", headers=member_a.h), 404)
    raw_sql.execute(text("SELECT set_config('app.family_id',:f,true),set_config('app.document_member_id',:m,true)"),
        {"f": home_a.family_id, "m": member_a.member_id})
    assert [str(value) for value in raw_sql.scalars(text("SELECT member_id FROM family_savings_transfer_sides"))] == [member_a.member_id]
    raw_sql.rollback()
    invite(client, home_a, gid, member_a, False)
    assert goal(client, home_a, gid)["progress"] == "0"


def test_empty_savings_downgrade_reupgrade_preserves_personal_ledger_and_private_goals(client, home_a, database):
    from alembic import command
    from tests.test_wallet_migration import config
    from tests.conftest import grant_test_application_access
    source = account(client, home_a, balance="123")
    personal = expect_status(client.post(API + "/goals", headers=home_a.h,
        json={"kind": "goal", "title": "خصوصی", "status": "active", "reminder_enabled": True}), 201).json()
    before = client.get(API + "/accounts", headers=home_a.h).json()
    try:
        command.downgrade(config(), "0044_assistant_preferences")
        with database.connect() as conn:
            assert conn.scalar(text("SELECT count(*) FROM accounts WHERE id=:a"), {"a": source}) == 1
            assert conn.scalar(text("SELECT count(*) FROM goals WHERE id=:g"), {"g": personal["id"]}) == 1
        command.upgrade(config(), "head")
    finally:
        command.upgrade(config(), "head")
        grant_test_application_access(database)
    assert client.get(API + "/accounts", headers=home_a.h).json() == before
    assert client.get(API + "/goals/" + personal["id"], headers=home_a.h).json()["title"] == "خصوصی"


def test_savings_downgrade_refuses_existing_wallet_and_receipts(client, home_a, database):
    from alembic import command
    from sqlalchemy.exc import DBAPIError
    from tests.test_wallet_migration import config
    gid, aid, _, _, _ = funded(client, home_a)
    with pytest.raises(DBAPIError, match="downgrade refused"):
        command.downgrade(config(), "0044_assistant_preferences")
    assert goal(client, home_a, gid)["progress"] == "200"
    assert wallet(client, home_a, aid)["balance"] == "200"


def test_two_selected_accounts_of_same_member_are_not_linkable_and_atomic_create_rolls_back(client, home_a):
    gid, source, target, tx = personal_setup(client, home_a)
    expect_status(client.put(API + f"/family-savings/{gid}/accounts/{source}", headers=home_a.h,
        json=cmd(base_revision=revision(client, home_a, gid), active=True)), 200)
    assert client.get(API + f"/family-savings/{gid}/eligible-transfers", headers=home_a.h).json() == []
    expect_status(client.post(API + f"/family-savings/{gid}/transfers", headers=home_a.h,
        json=cmd(base_revision=revision(client, home_a, gid), transaction=transfer(home_a, source, target, "30"))), 422)
    assert goal(client, home_a, gid)["progress"] == "0"
    assert len(client.get(API + "/transactions", headers=home_a.h).json()) == 1


def test_unused_selected_account_can_be_deleted_and_advances_goal_without_touching_money(client, home_a):
    saved, _ = create(client, home_a, "personal_accounts")
    gid, aid = saved["goal_id"], account(client, home_a)
    expect_status(client.put(API + f"/family-savings/{gid}/accounts/{aid}", headers=home_a.h,
        json=cmd(base_revision=revision(client, home_a, gid), active=True)), 200)
    previous = revision(client, home_a, gid)
    expect_status(client.request("DELETE", API + f"/accounts/{aid}", headers=home_a.h,
        json={"confirmation": "حساب آزمایش"}), 204)
    current = goal(client, home_a, gid)
    assert current["revision"] > previous and current["my_accounts"] == [] and current["progress"] == "0"
    assert client.get(API + "/transactions", headers=home_a.h).json() == []
