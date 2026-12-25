"""Explicit asset cost shares on manual expenses, with real PostgreSQL boundaries."""

from __future__ import annotations

import uuid
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal

import pytest
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from tests.conftest import (
    API,
    add_active_member,
    expect_status,
    make_account,
)
from tests.test_equipment import create_equipment
from tests.test_equipment import remove as remove_equipment
from tests.test_resource_sync import command as resource_command, send as send_resource
from tests.test_sms_integrity import RAW, import_sms, wallet as sms_wallet
from tests.test_vehicles import (
    add_service,
    adult,
    create_vehicle,
    edit as edit_vehicle,
    edit_expense,
    scope,
    finance,
    history,
    remove as remove_vehicle,
    service_body,
)

TRANSACTIONS = f"{API}/transactions"


def allocation(asset_kind: str, asset_id: str, amount: str) -> dict:
    return {"asset_kind": asset_kind, "asset_id": asset_id, "amount": amount}


def transaction_body(actor, **fields) -> dict:
    return {
        "member_id": actor.member_id,
        "type": "expense",
        "amount": "1000",
        "category": "food",
        "date": "2026-11-20",
        "time": None,
        "note": None,
        "account_id": None,
        "to_account_id": None,
        "subcategory_id": None,
        "repeat": "none",
        "repeat_end": None,
        **fields,
    }


def create_transaction(client, actor, **fields):
    return client.post(
        TRANSACTIONS, headers=actor.h, json=transaction_body(actor, **fields)
    )


def update_transaction(client, actor, tx_id, body):
    return client.patch(f"{TRANSACTIONS}/{tx_id}", headers=actor.h, json=body)


def rows(client, actor):
    return expect_status(client.get(TRANSACTIONS, headers=actor.h), 200).json()


def by_id(client, actor, tx_id):
    return next(row for row in rows(client, actor) if row["id"] == tx_id)


def test_manual_expense_allocates_exact_decimal_shares_and_finance_counts_once(
    client, home_a
):
    vehicle = create_vehicle(client, home_a, title="خودروی مشترک")
    equipment = create_equipment(client, home_a, title="یخچال مشترک")
    created = expect_status(
        create_transaction(
            client,
            home_a,
            amount="1000.25",
            allocations=[
                allocation("vehicle", vehicle["id"], "600.10"),
                allocation("equipment", equipment["id"], "400.15"),
            ],
        ),
        201,
    ).json()
    assert created["amount"] == "1000.25"
    assert len(created["allocations"]) == 2
    by_kind = {share["asset_kind"]: share for share in created["allocations"]}
    vehicle_share, equipment_share = by_kind["vehicle"], by_kind["equipment"]
    assert vehicle_share["asset_kind"] == "vehicle"
    assert vehicle_share["asset_id"] == vehicle["id"]
    assert vehicle_share["asset_title"] == "خودروی مشترک"
    assert vehicle_share["amount"] == "600.1"
    assert vehicle_share["asset_exists"] is True
    assert equipment_share["asset_kind"] == "equipment"
    assert equipment_share["asset_id"] == equipment["id"]
    assert equipment_share["asset_title"] == "یخچال مشترک"
    assert equipment_share["amount"] == "400.15"
    assert equipment_share["asset_exists"] is True
    assert len(rows(client, home_a)) == 1
    listed = by_id(client, home_a, created["id"])
    assert listed["amount"] == "1000.25" and listed["allocations"] == created["allocations"]
    allocation_total = sum(Decimal(item["amount"]) for item in listed["allocations"])
    assert allocation_total == Decimal(listed["amount"])
    report = {}
    for item in rows(client, home_a):
        for share in item["allocations"]:
            key = (share["asset_kind"], share["asset_id"])
            report[key] = report.get(key, Decimal(0)) + Decimal(share["amount"])
    assert report == {
        ("vehicle", vehicle["id"]): Decimal("600.1"),
        ("equipment", equipment["id"]): Decimal("400.15"),
    }


@pytest.mark.parametrize(
    "allocations,expected_error",
    [
        ([{"asset_kind": "vehicle", "asset_id": "{vehicle}", "amount": "0"}], "INVALID_ALLOCATION"),
        ([{"asset_kind": "vehicle", "asset_id": "{vehicle}", "amount": "-1"}], "INVALID_ALLOCATION"),
        ([{"asset_kind": "vehicle", "asset_id": "{vehicle}", "amount": "1.001"}], "INVALID_ALLOCATION"),
        ([{"asset_kind": "vehicle", "asset_id": "{vehicle}", "amount": "999.99"}], "INVALID_ALLOCATION"),
        ([{"asset_kind": "vehicle", "asset_id": "{vehicle}", "amount": "1000.001"}], "INVALID_ALLOCATION"),
        ([{"asset_kind": "house", "asset_id": "{vehicle}", "amount": "1000"}], "INVALID_ALLOCATION"),
        ([{"asset_kind": "vehicle", "asset_id": "not-a-uuid", "amount": "1000"}], "INVALID_ALLOCATION"),
        ([{"asset_kind": "vehicle", "asset_id": "{missing}", "amount": "1000"}], "ALLOCATION_ASSET_NOT_FOUND"),
        ([{"asset_kind": "vehicle", "asset_id": "{foreign}", "amount": "1000"}], "ALLOCATION_ASSET_NOT_FOUND"),
        ([{"asset_kind": "vehicle", "asset_id": "{vehicle}", "amount": "600"},
          {"asset_kind": "vehicle", "asset_id": "{vehicle}", "amount": "400"}], "INVALID_ALLOCATION"),
        ([{"asset_kind": "vehicle", "asset_id": "{vehicle}", "amount": "600"},
          {"asset_kind": "vehicle", "amount": "400"}], "INVALID_ALLOCATION"),
        ([{"asset_kind": "vehicle", "asset_id": "{vehicle}", "amount": "600"}], "INVALID_ALLOCATION"),
    ],
)
def test_invalid_allocations_are_rejected_before_any_transaction_write(
    client, home_a, home_b, allocations, expected_error
):
    vehicle = create_vehicle(client, home_a)
    foreign = create_vehicle(client, home_b)
    values = {
        "vehicle": vehicle["id"],
        "missing": str(uuid.uuid4()),
        "foreign": foreign["id"],
    }
    rendered = [
        {
            key: (value.format(**values) if isinstance(value, str) else value)
            for key, value in item.items()
        }
        for item in allocations
    ]
    response = create_transaction(client, home_a, allocations=rendered)
    assert response.status_code == 422, response.text
    assert response.json()["error"] == expected_error
    assert rows(client, home_a) == []


def test_non_manual_and_non_expense_transactions_reject_allocations(client, home_a):
    vehicle = create_vehicle(client, home_a)
    share = [allocation("vehicle", vehicle["id"], "1000")]
    income = create_transaction(
        client, home_a, type="income", category="salary", allocations=share
    )
    assert income.status_code == 422 and income.json()["error"] == "ALLOCATION_EXPENSE_ONLY"
    source = make_account(client, home_a)
    destination = make_account(client, home_a)
    transfer = create_transaction(
        client,
        home_a,
        type="transfer",
        category="transfer",
        account_id=source,
        to_account_id=destination,
        allocations=share,
    )
    assert transfer.status_code == 422 and transfer.json()["error"] == "ALLOCATION_EXPENSE_ONLY"
    assert rows(client, home_a) == []

    sms = import_sms(client, home_a)
    recorded = client.post(
        f"{API}/sms/{sms['id']}/record",
        headers=home_a.h,
        json={
            "transaction": transaction_body(
                home_a,
                amount="25000",
                account_id=sms_wallet(client, home_a),
                allocations=share,
            )
        },
    )
    assert recorded.status_code == 422
    assert recorded.json()["error"] == "ALLOCATION_EXPENSE_ONLY"
    pasted = create_transaction(
        client,
        home_a,
        amount="25000",
        account_id=sms_wallet(client, home_a),
        bank_sms=RAW,
        allocations=share,
    )
    assert pasted.status_code == 422 and pasted.json()["error"] == "ALLOCATION_EXPENSE_ONLY"
    assert rows(client, home_a) == []
    assert client.get(API + "/sms", headers=home_a.h).json()[0]["transaction_id"] is None
    saved = expect_status(create_transaction(client, home_a, bank_sms=RAW,
                          account_id=sms_wallet(client, home_a)), 201).json()
    assert saved["allocation_excluded"] is True
    assert expect_status(edit_expense(client, home_a, saved, allocations=share), 422).json()["error"] == "ALLOCATION_EXPENSE_ONLY"


def test_update_lifecycle_preserves_reviews_replaces_clears_and_deletes(client, home_a):
    vehicle = create_vehicle(client, home_a)
    equipment = create_equipment(client, home_a)
    created = expect_status(
        create_transaction(
            client,
            home_a,
            allocations=[
                allocation("vehicle", vehicle["id"], "600"),
                allocation("equipment", equipment["id"], "400"),
            ],
        ),
        201,
    ).json()
    tx_id = created["id"]
    original_allocations = created["allocations"]

    note_body = transaction_body(home_a, note="یادداشت تازه")
    expect_status(update_transaction(client, home_a, tx_id, note_body), 204)
    preserved = by_id(client, home_a, tx_id)
    assert preserved["note"] == "یادداشت تازه"
    assert preserved["allocations"] == original_allocations

    amount_body = transaction_body(home_a, amount="1200")
    review = update_transaction(client, home_a, tx_id, amount_body)
    assert review.status_code == 422
    assert review.json()["error"] == "ALLOCATION_REVIEW_REQUIRED"
    unchanged = by_id(client, home_a, tx_id)
    assert unchanged["amount"] == "1000" and unchanged["allocations"] == original_allocations

    replace_body = transaction_body(
        home_a,
        amount="1200",
        allocations=[
            allocation("equipment", equipment["id"], "700.5"),
            allocation("vehicle", vehicle["id"], "499.5"),
        ],
    )
    expect_status(update_transaction(client, home_a, tx_id, replace_body), 204)
    replaced = by_id(client, home_a, tx_id)
    assert replaced["amount"] == "1200"
    assert {item["asset_id"]: item["amount"] for item in replaced["allocations"]} == {
        equipment["id"]: "700.5",
        vehicle["id"]: "499.5",
    }

    income_body = transaction_body(home_a, type="income", category="salary", amount="1200")
    type_review = update_transaction(client, home_a, tx_id, income_body)
    assert type_review.status_code == 422
    assert type_review.json()["error"] == "ALLOCATION_EXPENSE_ONLY"
    assert len(by_id(client, home_a, tx_id)["allocations"]) == 2

    income_clear = transaction_body(
        home_a, type="income", category="salary", allocations=[]
    )
    expect_status(update_transaction(client, home_a, tx_id, income_clear), 204)
    cleared = by_id(client, home_a, tx_id)
    assert cleared["type"] == "income" and cleared["allocations"] == []

    expense_clear = create_transaction(
        client,
        home_a,
        amount="1000",
        allocations=[allocation("vehicle", vehicle["id"], "1000")],
    )
    expense_id = expect_status(expense_clear, 201).json()["id"]
    expect_status(
        update_transaction(
            client, home_a, expense_id, transaction_body(home_a, allocations=[])
        ),
        204,
    )
    assert by_id(client, home_a, expense_id)["allocations"] == []
    expect_status(update_transaction(client, home_a, expense_id, amount_body), 204)
    assert by_id(client, home_a, expense_id)["amount"] == "1200"

    allocated_again = transaction_body(
        home_a,
        amount="1200",
        allocations=[allocation("vehicle", vehicle["id"], "1200")],
    )
    expect_status(update_transaction(client, home_a, expense_id, allocated_again), 204)
    expect_status(client.delete(f"{TRANSACTIONS}/{expense_id}", headers=home_a.h), 204)
    assert rows(client, home_a) == [cleared]


def test_asset_deletion_preserves_historical_snapshot_and_blocks_new_shares(client, home_a):
    vehicle = create_vehicle(client, home_a, title="خودروی قدیمی")
    equipment = create_equipment(client, home_a, title="وسیلهٔ قدیمی")
    created = expect_status(
        create_transaction(
            client,
            home_a,
            amount="900",
            allocations=[
                allocation("vehicle", vehicle["id"], "500"),
                allocation("equipment", equipment["id"], "400"),
            ],
        ),
        201,
    ).json()
    renamed = expect_status(edit_vehicle(client, home_a, vehicle, title="نام تازه"), 200).json()
    assert renamed["title"] == "نام تازه"
    after_rename = by_id(client, home_a, created["id"])
    assert next(
        item for item in after_rename["allocations"] if item["asset_kind"] == "vehicle"
    )["asset_title"] == "خودروی قدیمی"
    expect_status(remove_vehicle(client, home_a, renamed), 204)
    expect_status(remove_equipment(client, home_a, equipment), 204)
    historical = by_id(client, home_a, created["id"])
    assert historical["amount"] == "900"
    assert len(historical["allocations"]) == 2
    for item in historical["allocations"]:
        assert item["asset_exists"] is False
        assert item["amount"] in {"500", "400"}
    assert {
        item["asset_kind"]: item["asset_title"] for item in historical["allocations"]
    } == {"vehicle": "خودروی قدیمی", "equipment": "وسیلهٔ قدیمی"}

    replacement = create_vehicle(client, home_a)
    review = update_transaction(
        client,
        home_a,
        created["id"],
        transaction_body(
            home_a,
            amount="900",
            allocations=[
                allocation("vehicle", vehicle["id"], "500"),
                allocation("vehicle", replacement["id"], "400"),
            ],
        ),
    )
    assert review.status_code == 422
    assert review.json()["error"] == "ALLOCATION_ASSET_NOT_FOUND"
    assert by_id(client, home_a, created["id"])["allocations"] == historical["allocations"]
    assert len(rows(client, home_a)) == 1


def test_vehicle_service_allocation_is_locked_auto_synced_and_atomic(client, home_a):
    account = make_account(client, home_a)
    vehicle = create_vehicle(client, home_a, odometer=100, title="خودروی خدماتی")
    body = service_body(
        vehicle, performed_odometer=150, cost_amount="1500.50", account_id=account
    )
    result = expect_status(add_service(client, home_a, vehicle, body), 200).json()
    expense = finance(client, home_a)[0]
    assert expense["id"] == result["record"]["transaction_id"]
    assert expense["source_kind"] == "vehicle_service"
    assert expense["amount"] == "1500.5"
    assert len(expense["allocations"]) == 1
    locked = expense["allocations"][0]
    assert locked["asset_kind"] == "vehicle"
    assert locked["asset_id"] == vehicle["id"]
    assert locked["asset_title"] == "خودروی خدماتی"
    assert locked["amount"] == "1500.5"
    assert locked["asset_exists"] is True

    replay = expect_status(add_service(client, home_a, vehicle, body), 200).json()
    assert replay["replayed"] is True
    assert len(finance(client, home_a)) == 1
    assert len(history(client, home_a, vehicle)) == 1

    edit_body = transaction_body(
        home_a, allocations=[allocation("vehicle", vehicle["id"], "1500.50")]
    )
    manual = update_transaction(client, home_a, expense["id"], edit_body)
    assert manual.status_code == 422 and manual.json()["error"] == "SOURCE_IMMUTABLE"
    clear = update_transaction(
        client, home_a, expense["id"], transaction_body(home_a, allocations=[])
    )
    assert clear.status_code == 422 and clear.json()["error"] == "SOURCE_IMMUTABLE"

    expect_status(
        edit_expense(client, home_a, expense, amount="2000.75", note="اصلاح مبلغ"),
        204,
    )
    synced = finance(client, home_a)[0]
    assert synced["amount"] == "2000.75"
    assert len(synced["allocations"]) == 1
    assert synced["allocations"][0]["amount"] == "2000.75"
    assert history(client, home_a, vehicle)[0]["cost_amount"] == "2000.75"

    failed_vehicle = create_vehicle(client, home_a, odometer=100, service_due_odometer=200)
    failed_body = service_body(
        failed_vehicle,
        performed_odometer=180,
        next_due_odometer=300,
        cost_amount="1000",
        account_id=str(uuid.uuid4()),
    )
    expect_status(add_service(client, home_a, failed_vehicle, failed_body), 422)
    assert finance(client, home_a) == [synced]
    failed_history = history(client, home_a, failed_vehicle)
    assert failed_history == []


def test_age_membership_and_family_rls_boundaries(client, raw_sql, home_a, home_b):
    vehicle = create_vehicle(client, home_a)
    child = add_active_member(client, home_a, "فرزند خانه")
    other_adult = adult(client, home_a, "بزرگسال دوم")
    created = expect_status(
        create_transaction(
            client,
            home_a,
            member_id=child.member_id,
            allocations=[allocation("vehicle", vehicle["id"], "1000")],
        ),
        201,
    ).json()
    assert len(created["allocations"]) == 1
    child_view = by_id(client, child, created["id"])
    assert child_view["allocations"] == []
    child_try = create_transaction(
        client,
        child,
        allocations=[allocation("vehicle", vehicle["id"], "1000")],
    )
    assert child_try.status_code == 403
    assert child_try.json()["error"] == "ALLOCATION_FORBIDDEN"
    child_clear = update_transaction(
        client, child, created["id"], transaction_body(child, allocations=[])
    )
    assert child_clear.status_code == 403
    assert child_clear.json()["error"] == "ALLOCATION_FORBIDDEN"
    expect_status(client.delete(f"{TRANSACTIONS}/{created['id']}", headers=child.h), 403)
    assert len(by_id(client, home_a, created["id"])["allocations"]) == 1

    raw_sql.execute(
        text(
            "SELECT set_config('app.family_id', :fid, true), "
            "set_config('app.document_member_id', :mid, true)"
        ),
        {"fid": home_a.family_id, "mid": home_a.member_id},
    )
    assert raw_sql.scalar(text("SELECT count(*) FROM transaction_allocations")) == 1
    raw_sql.execute(
        text("SELECT set_config('app.document_member_id', :mid, true)"),
        {"mid": child.member_id},
    )
    assert raw_sql.scalar(text("SELECT count(*) FROM transaction_allocations")) == 0
    raw_sql.execute(
        text("SELECT set_config('app.document_member_id', :mid, true)"),
        {"mid": other_adult.member_id},
    )
    assert raw_sql.scalar(text("SELECT count(*) FROM transaction_allocations")) == 1
    raw_sql.execute(
        text("UPDATE members SET membership_state='suspended' WHERE id=:id"),
        {"id": other_adult.member_id},
    )
    assert raw_sql.scalar(text("SELECT count(*) FROM transaction_allocations")) == 0
    raw_sql.execute(
        text(
            "SELECT set_config('app.family_id', :fid, true), "
            "set_config('app.document_member_id', :mid, true)"
        ),
        {"fid": home_b.family_id, "mid": home_b.member_id},
    )
    assert raw_sql.scalar(text("SELECT count(*) FROM transaction_allocations")) == 0
    raw_sql.rollback()

    foreign_vehicle = create_vehicle(client, home_b)
    foreign_try = create_transaction(
        client,
        home_a,
        allocations=[allocation("vehicle", foreign_vehicle["id"], "1000")],
    )
    assert foreign_try.status_code == 422
    assert foreign_try.json()["error"] == "ALLOCATION_ASSET_NOT_FOUND"
    assert rows(client, home_b) == []


def test_resource_sync_uses_canonical_allocations_and_stale_expected(client, home_a):
    from app.services.resource_sync import FIELDS

    vehicle = create_vehicle(client, home_a)
    equipment = create_equipment(client, home_a)
    body = transaction_body(
        home_a,
        amount="1000",
        allocations=[
            allocation("vehicle", vehicle["id"], "600"),
            allocation("equipment", equipment["id"], "400"),
        ],
    )
    payload = resource_command("transactions", body)
    first = send_resource(client, home_a, payload).json()
    row = next(item for item in first["value"] if item["id"] == payload["entity_id"])
    assert len(row["allocations"]) == 2
    expected = {key: row.get(key) for key in FIELDS["transactions"].split() + ["revision"]}
    assert "allocations" in expected and expected["allocations"] == row["allocations"]

    note_only = transaction_body(home_a, amount="1000", note="یادداشت")
    edit = resource_command(
        "transactions",
        note_only,
        method="PATCH",
        entity_id=row["id"],
        expected=expected,
    )
    updated = send_resource(client, home_a, edit).json()["value"]
    updated_row = next(item for item in updated if item["id"] == row["id"])
    assert updated_row["note"] == "یادداشت"
    assert updated_row["allocations"] == row["allocations"]

    stale = resource_command(
        "transactions",
        {**note_only, "note": "کهنه"},
        method="PATCH",
        entity_id=row["id"],
        expected=expected,
    )
    send_resource(client, home_a, stale, 409)
    assert by_id(client, home_a, row["id"])["note"] == "یادداشت"

    current_expected = {
        key: updated_row.get(key) for key in FIELDS["transactions"].split() + ["revision"]
    }
    review = resource_command(
        "transactions",
        transaction_body(home_a, amount="1200", note="یادداشت"),
        method="PATCH",
        entity_id=row["id"],
        expected=current_expected,
    )
    review_response = send_resource(client, home_a, review, 422)
    assert review_response.json()["error"] == "ALLOCATION_REVIEW_REQUIRED"
    assert by_id(client, home_a, row["id"])["amount"] == "1000"

    replace = resource_command(
        "transactions",
        transaction_body(
            home_a,
            amount="1200",
            note="یادداشت",
            allocations=[allocation("vehicle", vehicle["id"], "1200")],
        ),
        method="PATCH",
        entity_id=row["id"],
        expected=current_expected,
    )
    replaced = send_resource(client, home_a, replace).json()["value"]
    replaced_row = next(item for item in replaced if item["id"] == row["id"])
    assert replaced_row["amount"] == "1200"
    assert len(replaced_row["allocations"]) == 1
    assert replaced_row["allocations"][0]["amount"] == "1200"


def test_resource_sync_concurrent_allocated_edits_serialize(client, home_a):
    from app.services.resource_sync import FIELDS

    vehicle = create_vehicle(client, home_a)
    equipment = create_equipment(client, home_a)
    body = transaction_body(
        home_a, allocations=[allocation("vehicle", vehicle["id"], "1000")]
    )
    created = send_resource(client, home_a, resource_command("transactions", body)).json()
    row = created["value"][0]
    expected = {key: row.get(key) for key in FIELDS["transactions"].split() + ["revision"]}
    payloads = [
        resource_command(
            "transactions",
            transaction_body(
                home_a,
                allocations=[allocation("vehicle", vehicle["id"], str(part)),
                             allocation("equipment", equipment["id"], str(1000 - part))],
            ),
            method="PATCH",
            entity_id=row["id"],
            expected=expected,
        )
        for part in (400, 700)
    ]
    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(
            pool.map(
                lambda payload: client.post(
                    API + "/household/mutations", headers=home_a.h, json=payload
                ),
                payloads,
            )
        )
    assert sorted(response.status_code for response in responses) == [200, 409]
    winner = next(response.json()["value"][0] for response in responses if response.status_code == 200)
    assert len(winner["allocations"]) == 2
    assert by_id(client, home_a, row["id"])["allocations"] == winner["allocations"]


def test_family_wallet_shares_do_not_double_count_or_change_on_replay(client, home_a):
    from tests.test_family_savings import funded, wallet, write

    _, aid, *_ = funded(client, home_a)
    item = create_equipment(client, home_a)
    response, request = write(client, home_a, aid, transaction_body(home_a, amount="40.25",
        account_id=aid, allocations=[allocation("equipment", item["id"], "40.25")]))
    receipt = expect_status(response, 200).json()
    assert by_id(client, home_a, receipt["transaction_id"])["allocations"][0]["amount"] == "40.25"
    again = client.post(f"{API}/family-wallets/{aid}/transactions", headers=home_a.h, json=request)
    assert expect_status(again, 200).json()["replayed"]
    assert wallet(client, home_a, aid)["balance"] == "159.75"


def test_database_triggers_reject_direct_unbalanced_and_locked_allocation_writes(
    client, raw_sql, home_a
):
    vehicle = create_vehicle(client, home_a)
    expense = expect_status(
        create_transaction(
            client,
            home_a,
            allocations=[allocation("vehicle", vehicle["id"], "1000")],
        ),
        201,
    ).json()
    tax_vehicle = create_vehicle(client, home_a, title="مالیات")
    raw_sql.execute(
        text(
            "SELECT set_config('app.family_id', :fid, true), "
            "set_config('app.document_member_id', :mid, true)"
        ),
        {"fid": home_a.family_id, "mid": home_a.member_id},
    )
    raw_sql.execute(
        text(
            "UPDATE transaction_allocations SET amount = 900 WHERE transaction_id = :tid"
        ),
        {"tid": expense["id"]},
    )
    with pytest.raises(IntegrityError, match="must equal"):
        raw_sql.commit()
    raw_sql.rollback()

    raw_sql.execute(
        text(
            "SELECT set_config('app.family_id', :fid, true), "
            "set_config('app.document_member_id', :mid, true)"
        ),
        {"fid": home_a.family_id, "mid": home_a.member_id},
    )
    income_id = expect_status(
        create_transaction(client, home_a, type="income", category="salary"), 201
    ).json()["id"]
    with pytest.raises(IntegrityError, match="require an expense"):
        raw_sql.execute(
            text(
                "INSERT INTO transaction_allocations "
                "(family_id,transaction_id,asset_kind,asset_id,asset_title,amount) "
                "VALUES (:fid,:tid,'vehicle',:aid,:title,1000)"
            ),
            {
                "fid": home_a.family_id,
                "tid": income_id,
                "aid": tax_vehicle["id"],
                "title": tax_vehicle["title"],
            },
        )
    raw_sql.rollback()
    assert len(by_id(client, home_a, expense["id"])["allocations"]) == 1
    expect_status(add_service(client, home_a, vehicle, service_body(vehicle, cost_amount="100")), 200)
    scope(raw_sql, home_a, home_a.member_id)
    with pytest.raises(IntegrityError, match="locked"):
        raw_sql.execute(text("DELETE FROM transaction_allocations WHERE amount=100"))
    raw_sql.rollback()


def test_only_settled_occurrence_gets_shares(client, home_a):
    car = create_vehicle(client, home_a)
    shares = [allocation("vehicle", car["id"], "1000")]
    plan = dict(repeat="weekly", repeat_end="2026-12-31")
    expect_status(create_transaction(client, home_a, **plan, allocations=shares), 422)
    parent = expect_status(create_transaction(client, home_a, **plan), 201).json()
    url = f"{TRANSACTIONS}/{parent['id']}/settle"
    body = {"due_date": "2026-11-27", "revision": 0,
            "transaction": transaction_body(home_a, allocations=shares)}
    paid = expect_status(client.post(url, headers=home_a.h, json=body), 200).json()
    assert paid["allocations"][0]["amount"] == "1000"
    assert client.post(url, headers=home_a.h, json=body).json() == paid
    assert by_id(client, home_a, parent["id"])["allocations"] == []


def test_migration_downgrade_and_upgrade_backfills_service_allocation(client, home_a, database):
    from alembic import command
    from tests.conftest import grant_test_application_access
    from tests.test_wallet_migration import config

    vehicle = create_vehicle(client, home_a, title="خودروی مهاجرت")
    expect_status(
        add_service(client, home_a, vehicle, service_body(vehicle, cost_amount="777.25")),
        200,
    )
    expense = finance(client, home_a)[0]
    assert len(expense["allocations"]) == 1
    account = sms_wallet(client, home_a)
    sms = expect_status(create_transaction(client, home_a, bank_sms=RAW, account_id=account), 201).json()
    assert sms["entry_source"] == "bank_sms" and expense["entry_source"] == "system"
    with database.connect() as conn:
        revision = conn.scalar(text("SELECT balance_revision FROM accounts WHERE id=:a"), {"a": account})
    try:
        command.downgrade(config(), "0047_meal_images")
        with database.connect() as conn:
            assert conn.scalar(
                text("SELECT to_regclass('public.transaction_allocations')")
            ) is None
        command.upgrade(config(), "head")
    finally:
        command.upgrade(config(), "head")
        grant_test_application_access(database)
    with database.connect() as conn:
        assert conn.scalar(text("SELECT balance_revision FROM accounts WHERE id=:a"), {"a": account}) == revision
    assert by_id(client, home_a, sms["id"])["allocation_excluded"] is True
    assert by_id(client, home_a, sms["id"])["entry_source"] == "unknown"
    expect_status(edit_expense(client, home_a, sms, allocations=[allocation("vehicle", vehicle["id"], "1000")]), 422)
    restored = by_id(client, home_a, expense["id"])
    assert restored["id"] == expense["id"] and restored["amount"] == "777.25"
    assert len(restored["allocations"]) == 1
    assert restored["allocations"][0]["asset_id"] == vehicle["id"]
    assert restored["allocations"][0]["asset_title"] == "خودروی مهاجرت"
    assert restored["allocations"][0]["amount"] == "777.25"
