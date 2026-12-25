"""Actual shared delivery API: atomicity, idempotency, isolation and stale-data protection."""
import uuid
from concurrent.futures import ThreadPoolExecutor

import pytest
from sqlalchemy import event

from tests.conftest import API, expect_status
from app.services.resource_sync import FIELDS


def command(resource, body, **changes):
    return {"operation_id": str(uuid.uuid4()), "entity_id": str(uuid.uuid4()), "resource": resource,
            "method": "POST", "expected": None, "body": body, **changes}


def send(client, who, payload, status=200):
    return expect_status(client.post(API + "/household/mutations", headers=who.h, json=payload), status)


@pytest.mark.parametrize("resource,body", [
    ("vehicles", {"title": "خودروی نمونه", "odometer": 100}),
    ("pets", {"name": "پیشی", "species": "گربه"}),
    ("equipment", {"title": "فیلتر نمونه"}),
    ("activities", {"title": "گردش نمونه", "date": "2026-12-09"}),
    ("goals", {"title": "هدف شخصی نمونه"}),
    ("children", {"name": "فرزند نمونه", "birth_date": "2022-01-01"}),
    ("events", {"title": "رویداد نمونه", "date": "2026-12-09"}),
    ("bills", {"title": "قبض نمونه", "kind": "electricity", "amount": "12.35", "due_date": "2026-12-09"}),
])
def test_preallocated_id_is_preserved_and_replay_is_one_domain_record(client, home_a, resource, body):
    payload = command(resource, body)
    first = send(client, home_a, payload).json()
    replay = send(client, home_a, payload).json()
    assert first["entity_id"] == payload["entity_id"] and replay["replayed"] is True
    value = replay["value"]
    rows = value if isinstance(value, list) else value[resource]
    assert len(rows) == 1 and rows[0]["id"] == payload["entity_id"]
    assert send(client, home_a, {**payload, "body": {**body, "title": "درخواست دیگر"}}, 409).json()["error"] == "OPERATION_REUSED"


def test_transaction_uses_the_existing_ledger_and_exact_decimal_contract(client, home_a):
    payload = command("transactions", {"member_id": home_a.member_id, "type": "income", "category": "salary",
                                       "amount": "100.51", "date": "2026-12-08"})
    first = send(client, home_a, payload).json()
    assert first["value"][0]["amount"] == "100.51"
    send(client, home_a, payload)
    rows = expect_status(client.get(API + "/transactions", headers=home_a.h), 200).json()
    assert len(rows) == 1 and rows[0]["id"] == payload["entity_id"] and rows[0]["amount"] == "100.51"


def test_current_fields_are_required_and_a_concurrent_edit_is_never_overwritten(client, home_a):
    create = command("pets", {"name": "پیشی", "species": "گربه", "breed": None, "birth_date": None})
    row = send(client, home_a, create).json()["value"]["pets"][0]
    expected = {key: row.get(key) for key in ("name", "species", "breed", "birth_date", "revision")}
    edit = command("pets", {"name": "نام دوم", "species": "گربه", "base_revision": row["revision"]},
                   method="PATCH", entity_id=row["id"], expected=expected)
    send(client, home_a, {**edit, "expected": {}}, 409)
    changed = send(client, home_a, edit).json()["value"]["pets"][0]
    assert changed["name"] == "نام دوم" and changed["revision"] > row["revision"]
    send(client, home_a, {**edit, "operation_id": str(uuid.uuid4()), "body": {**edit["body"], "name": "نام قدیمی"}}, 409)
    assert client.get(API + "/pets", headers=home_a.h).json()["pets"][0]["name"] == "نام دوم"


def test_failure_in_receipt_insertion_rolls_back_a_service_that_calls_commit(client, home_a):
    from app.models.shopping_sync import ShoppingSyncReceipt
    def fail(*args):
        raise RuntimeError("deliberate receipt failure")
    event.listen(ShoppingSyncReceipt, "before_insert", fail)
    try:
        with pytest.raises(RuntimeError, match="deliberate receipt failure"):
            send(client, home_a, command("pets", {"name": "نباید بماند", "species": "گربه"}))
    finally:
        event.remove(ShoppingSyncReceipt, "before_insert", fail)
    assert client.get(API + "/pets", headers=home_a.h).json()["pets"] == []


def test_delivery_refuses_a_foreign_entity_and_never_reveals_the_other_family(client, home_a, home_b):
    created = command("pets", {"name": "خصوصی", "species": "گربه"})
    send(client, home_a, created)
    send(client, home_b, command("pets", {}, method="DELETE", entity_id=created["entity_id"], expected={}), 404)
    assert client.get(API + "/pets", headers=home_a.h).json()["pets"][0]["name"] == "خصوصی"


def test_delivery_revalidates_domain_role_and_rejects_unsupported_resources(client, home_a, member_a):
    send(client, member_a, command("pets", {"name": "غیرمجاز", "species": "گربه"}), 403)
    send(client, home_a, command("accounts", {"initial_balance": "999"}), 422)
    assert client.get(API + "/pets", headers=home_a.h).json()["pets"] == []


def test_same_operation_from_two_deliverers_commits_once(client, home_a):
    payload = command("transactions", {"member_id": home_a.member_id, "type": "income", "category": "salary",
                                       "amount": "7.25", "date": "2026-12-08"})
    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(lambda _: client.post(API + "/household/mutations", headers=home_a.h, json=payload), range(2)))
    assert [row.status_code for row in responses] == [200, 200]
    assert all(r.json()["value"][0]["entry_source"] == "manual" for r in responses)
    assert len(client.get(API + "/transactions", headers=home_a.h).json()) == 1


@pytest.mark.parametrize("kind,category", [("expense", "food"), ("income", "salary"), ("transfer", "transfer")])
def test_canonical_sms_entry_uses_the_ledger_with_edit_delete_and_duplicate_protection(client, home_a, kind, category):
    from tests.test_sms_integrity import wallet, RAW
    source = wallet(client, home_a)
    destination = wallet(client, home_a) if kind == "transfer" else None
    body = {"member_id": home_a.member_id, "type": kind, "category": category, "amount": "100.51", "date": "2026-12-08",
            "account_id": source, "to_account_id": destination, "bank_sms": RAW,
            "entry_label": "برچسب آزمایش" if kind != "transfer" else None}
    payload = command("transactions", body)
    first = send(client, home_a, payload).json()
    row = next(row for row in first["value"] if row["id"] == payload["entity_id"])
    assert row["amount"] == "100.51" and row["type"] == kind
    assert send(client, home_a, payload).json()["replayed"] is True
    # The same text with another operation cannot create a phantom local ID or another ledger entry.
    send(client, home_a, command("transactions", body), 409)
    assert len(client.get(API + "/transactions", headers=home_a.h).json()) == 1
    expected = {key: row.get(key) for key in FIELDS["transactions"].split() + ["revision"]}
    edit = command("transactions", {**body, "bank_sms": None, "note": "یادداشت اصلاح‌شده"}, method="PATCH", entity_id=row["id"], expected=expected)
    updated = send(client, home_a, edit).json()["value"][0]
    assert updated["note"] == "یادداشت اصلاح‌شده" and updated["amount"] == "100.51"
    assert row["entry_source"] == updated["entry_source"] == "bank_sms"
    expected = {key: updated.get(key) for key in expected}
    send(client, home_a, command("transactions", {}, method="DELETE", entity_id=row["id"], expected=expected))
    send(client, home_a, command("transactions", body), 409)
    assert client.get(API + "/transactions", headers=home_a.h).json() == []


def test_sms_label_and_transaction_roll_back_together_on_delivery_receipt_failure(client, home_a):
    from tests.test_sms_integrity import wallet, RAW
    from app.models.shopping_sync import ShoppingSyncReceipt
    source = wallet(client, home_a)
    payload = command("transactions", {"member_id": home_a.member_id, "type": "expense", "category": "food", "amount": "1.25",
        "date": "2026-12-08", "account_id": source, "bank_sms": RAW, "entry_label": "اتمی"})
    def fail(*_args):
        raise RuntimeError("deliberate sms receipt failure")
    event.listen(ShoppingSyncReceipt, "before_insert", fail)
    try:
        with pytest.raises(RuntimeError, match="deliberate sms receipt failure"):
            send(client, home_a, payload)
    finally:
        event.remove(ShoppingSyncReceipt, "before_insert", fail)
    assert client.get(API + "/transactions", headers=home_a.h).json() == []
    assert client.get(API + "/sms", headers=home_a.h).json() == []
    assert client.get(API + "/subcategories", headers=home_a.h).json() == []
    send(client, home_a, payload)


def test_profile_delivery_only_updates_own_public_fields_and_never_membership(client, home_a, member_a):
    row = next(row for row in client.get(API + "/auth/members", headers=home_a.h).json() if row["id"] == home_a.member_id)
    expected = {key: row.get(key) for key in FIELDS["profiles"].split() + ["revision"]}
    body = {"name": "نام تازهٔ آزمایش", "gender": None, "birth_date": None, "avatar_url": None}
    edit = command("profiles", body, method="PATCH", entity_id=home_a.member_id, expected=expected)
    saved = send(client, home_a, edit).json()["value"][0]
    assert saved["name"] == body["name"] and saved["role"] == row["role"] and saved["membership_state"] == "active"
    assert send(client, home_a, edit).json()["replayed"] is True
    send(client, member_a, edit, 403)
    send(client, home_a, {**edit, "operation_id": str(uuid.uuid4()), "body": {**body, "role": "admin"}}, 403)
    send(client, home_a, {**edit, "operation_id": str(uuid.uuid4()), "body": {**body, "name": "قدیمی"}}, 409)
