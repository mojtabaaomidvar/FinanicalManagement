"""KY026/027: actual permissions/SQL/RLS with synthetic inference and fixtures."""
from datetime import date, timedelta
from decimal import Decimal

import pytest
from sqlalchemy import text

from app.services import assistant_catalog, household_context
from app.services.assistant_catalog_access import validate_catalog
from app.services.household_ai_protocol import ContextPlanIn, build_context_messages
from tests.conftest import API, expect_status
from tests.test_household_context import contextual_provider as _contextual_provider, report, seed_breakfast
from tests.test_shopping import check, complete, new_item, new_list, new_stock

contextual_provider = _contextual_provider


def feed(client, home):
    return expect_status(client.get(API + "/assistant/suggestions", headers=home.h), 200).json()


def feedback(client, home, item, outcome="dismissed"):
    return client.post(API + "/assistant/suggestions/feedback", headers=home.h, json={
        "suggestion_token": item["suggestion_token"], "outcome": outcome,
    })


def policy(monkeypatch, tmp_path, **flags):
    path = tmp_path / "runtime.json"
    import json
    path.write_text(json.dumps(flags), encoding="utf-8")
    monkeypatch.setenv("KHANEYAR_RUNTIME_FILE", str(path))


def test_catalog_handlers_and_new_reader_do_not_require_prompt_edits(
    client, home_a, contextual_provider, monkeypatch,
):
    validate_catalog(household_context.READERS)
    _, plan = contextual_provider
    original = build_context_messages(ContextPlanIn(text="بررسی کن", reference_date="2026-12-06"))[0]["content"].split("\n")[0]
    capability = assistant_catalog.Capability(
        "garden", "inventory", "inventory", "باغچه", fields="id title", source="زمان آب‌دادن گل‌ها",
    )
    monkeypatch.setitem(assistant_catalog.CAPABILITIES, "garden", capability)
    monkeypatch.setitem(household_context.READERS, "garden", lambda *_: [{"id": "plant", "title": "گلدان نمونه"}])
    plan.update(sections=["garden"], terms=[])
    value = expect_status(report(client, home_a, "گل‌هامون رو بررسی کن"), 200).json()
    assert value["sections"][0]["rows"][0]["title"] == "گلدان نمونه"
    assert "گلدان نمونه" in " ".join(value["answer"])
    catalog = client.get(API + "/assistant/catalog", headers=home_a.h).json()
    assert "garden" in {item["id"] for item in catalog["capabilities"]}
    updated = build_context_messages(ContextPlanIn(text="بررسی کن", reference_date="2026-12-06",
        capabilities=[capability.metadata()]))[0]["content"].split("\n")[0]
    assert original == updated
    validate_catalog(household_context.READERS)


def test_unknown_model_tool_or_reader_never_executes(client, home_a, contextual_provider):
    calls, plan = contextual_provider
    plan.update(sections=["run_sql"], terms=[])
    assert report(client, home_a, "اطلاعات رو بررسی کن").status_code == 502
    assert len(calls) == 1
    assert client.get(API + "/tasks", headers=home_a.h).json() == []


def test_metadata_without_real_reader_fails_validation(monkeypatch):
    monkeypatch.setitem(assistant_catalog.CAPABILITIES, "unimplemented", assistant_catalog.Capability(
        "unimplemented", "inventory", "inventory", "آزمایش", fields="id title", source="قرارداد آزمایش",
    ))
    with pytest.raises(AssertionError, match="registered reader"):
        validate_catalog(household_context.READERS)


def test_empty_house_gets_honest_examples_without_inference_or_business_write(
    client, home_a, monkeypatch,
):
    from app.services import contextual_assistant
    monkeypatch.setattr(contextual_assistant, "_infer", lambda *_: pytest.fail("Suggestions must not bill"))
    value = feed(client, home_a)
    assert value["mode"] == "starter" and value["knowledge"] == "empty"
    assert value["inferences"] == 0 and len(value["suggestions"]) == 3
    assert all(item["kind"] == "starter" and "evidence" not in item for item in value["suggestions"])
    assert client.get(API + "/shopping/lists", headers=home_a.h).json() == []
    assert client.get(API + "/assistant/suggestions").status_code == 401
    response = client.get(API + "/assistant/suggestions", headers=home_a.h)
    assert response.headers["cache-control"] == "no-store"


def test_grounded_feed_is_family_private_and_does_not_invent_thresholds(client, home_a, home_b):
    new_stock(client, home_a, title="نان", quantity="0", unit="عدد")
    new_stock(client, home_a, title="شیر", quantity="0.1", unit="لیتر")
    new_stock(client, home_b, title="PRIVATE-OTHER-FAMILY", quantity="0")
    value = feed(client, home_a)
    assert value["mode"] == "grounded" and value["inferences"] == 0
    assert "نان" in value["suggestions"][0]["evidence"]
    assert "شیر" not in value["suggestions"][0]["evidence"]
    assert "PRIVATE-OTHER-FAMILY" not in str(value)


def test_dismissal_is_durable_but_never_a_permanent_topic_preference(client, home_a, member_a):
    new_stock(client, home_a, title="نان", quantity="0", unit="عدد")
    item = feed(client, home_a)["suggestions"][0]
    expect_status(feedback(client, home_a, item), 200)
    value = feed(client, home_a)
    assert item["id"] not in {row["id"] for row in value["suggestions"]}
    assert value["preferences"]["hidden_topics"] == []
    assert feed(client, member_a)["mode"] == "grounded"
    expect_status(client.patch(API + "/assistant/preferences", headers=home_a.h, json={"reset": True}), 200)
    assert feed(client, home_a)["mode"] == "grounded"


@pytest.mark.parametrize("case", ["member", "family", "expired", "changed", "disabled"])
def test_feedback_revalidates_identity_expiration_evidence_and_policy(
    client, home_a, home_b, member_a, monkeypatch, tmp_path, case,
):
    from app.services import assistant_actions
    stock = new_stock(client, home_a, title="نان", quantity="0", unit="عدد")
    item = feed(client, home_a)["suggestions"][0]
    who, expected = home_a, 409
    if case == "member":
        who, expected = member_a, 422
    elif case == "family":
        who, expected = home_b, 422
    elif case == "expired":
        now = assistant_actions.time.time()
        monkeypatch.setattr(assistant_actions.time, "time", lambda: now + 901)
    elif case == "changed":
        expect_status(client.patch(API + "/inventory/" + stock["id"], headers=home_a.h,
                                  json={"title": "نان", "quantity": "2", "unit": "عدد"}), 200)
    else:
        policy(monkeypatch, tmp_path, feature_inventory="disabled")
    assert feedback(client, who, item).status_code == expected


def test_explicit_topic_preferences_are_correctable_member_scoped_and_bounded(
    client, home_a, member_a,
):
    new_stock(client, home_a, title="نان", quantity="0", unit="عدد")
    path = API + "/assistant/preferences"
    expect_status(client.patch(path, headers=home_a.h, json={"hidden_topics": ["inventory"]}), 200)
    assert feed(client, home_a)["mode"] == "starter"
    assert feed(client, member_a)["mode"] == "grounded"
    assert client.patch(path, headers=home_a.h, json={"hidden_topics": ["execute_sql"]}).status_code == 422
    assert client.patch(path, headers=home_a.h, json={"hidden_topics": [], "member_id": member_a.member_id}).status_code == 422
    expect_status(client.patch(path, headers=home_a.h, json={"hidden_topics": []}), 200)
    assert feed(client, home_a)["mode"] == "grounded"


def test_disabled_capabilities_are_not_read_and_readonly_tools_are_not_offered(
    client, home_a, monkeypatch, tmp_path,
):
    policy(monkeypatch, tmp_path, feature_inventory="disabled", feature_tasks="read_only", feature_calendar="disabled")
    monkeypatch.setitem(household_context.READERS, "inventory", lambda *_: pytest.fail("Disabled reader"))
    catalog = client.get(API + "/assistant/catalog", headers=home_a.h).json()
    assert not {"inventory", "events"}.intersection(item["id"] for item in catalog["capabilities"])
    assert "task" not in {item["id"] for item in catalog["tools"]}
    assert all(item["topic"] != "inventory" for item in feed(client, home_a)["suggestions"])


def test_incomplete_inventory_never_becomes_fake_personalization(client, home_a, monkeypatch):
    seed_breakfast(client, home_a, 2)
    monkeypatch.setattr(household_context, "MAX_ROWS", 1)
    value = feed(client, home_a)
    assert value["incomplete"] is True and value["mode"] == "starter"
    assert all(item["kind"] == "starter" for item in value["suggestions"])


def test_minor_catalog_and_feed_preserve_document_restriction(client, home_a, member_a, raw_sql):
    raw_sql.execute(text("UPDATE members SET birth_date='2015-01-01', relation='فرزند' WHERE id=:id"),
                    {"id": member_a.member_id})
    raw_sql.commit()
    value = feed(client, member_a)
    assert "documents" not in {item["id"] for item in value["topics"]}


def test_preference_table_enforces_family_and_member_rls(client, home_a, home_b, member_a, raw_sql):
    from app.db.session import SessionLocal
    expect_status(client.patch(API + "/assistant/preferences", headers=home_a.h,
                               json={"hidden_topics": ["inventory"]}), 200)
    protection = raw_sql.execute(text("SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname='assistant_preferences'" )).one()
    assert all(protection)
    for who, expected in [(home_a, 1), (member_a, 0), (home_b, 0)]:
        with SessionLocal() as db:
            db.execute(text("SELECT set_config('app.family_id', :family, true), set_config('app.document_member_id', :member, true)"),
                       {"family": who.family_id, "member": who.member_id})
            assert db.execute(text("SELECT count(*) FROM assistant_preferences")).scalar_one() == expected


def test_month_summary_is_exact_beyond_40_rows_and_uses_solar_month_boundaries(
    client, home_a, home_b, raw_sql, contextual_provider, monkeypatch,
):
    from app.services import contextual_assistant
    fixed = date(2026, 12, 6)
    monkeypatch.setattr(contextual_assistant, "today_tehran", lambda: fixed)
    _, plan = contextual_provider
    plan.update(sections=["finance_summary"], terms=[])
    insert = text("INSERT INTO transactions (family_id, member_id, type, amount, category, date) VALUES (:family, :member, :type, :amount, :category, :day)")
    rows = [{"family": home_a.family_id, "member": home_a.member_id, "type": "expense", "amount": Decimal("1250.25"), "category": "food", "day": date(2026, 11, 22)} for _ in range(45)]
    rows += [{"family": home_a.family_id, "member": home_a.member_id, "type": "expense", "amount": Decimal("999.99"), "category": "food", "day": date(2026, 11, 21)},
             {"family": home_a.family_id, "member": home_a.member_id, "type": "income", "amount": Decimal("40.01"), "category": "salary", "day": fixed},
             {"family": home_b.family_id, "member": home_b.member_id, "type": "expense", "amount": Decimal("8000000"), "category": "food", "day": fixed}]
    for who in (home_a, home_b):
        raw_sql.execute(text("SELECT set_config('app.family_id', :family, true)"), {"family": who.family_id})
        raw_sql.execute(insert, [row for row in rows if row["family"] == who.family_id])
    raw_sql.commit()
    value = expect_status(report(client, home_a, "این ماه چقدر خرج کردیم؟"), 200).json()
    summary = next(source for source in value["sections"] if source["section"] == "finance_summary")
    assert summary["status"] == "ok"
    row = summary["rows"][0]
    assert row["period_start"] == "2026-11-22" and row["period_end"] == "2026-12-07"
    assert Decimal(row["expense"]) == Decimal("56261.25") and Decimal(row["income"]) == Decimal("40.01")
    assert row["count"] == 46 and row["money_unit"] == "toman"
    assert "۵۶,۲۶۱.۲۵" in " ".join(value["answer"])
    assert "۱۴۰۵/۰۹/۰۱" in " ".join(value["answer"])
    assert not value["actions"]


@pytest.mark.parametrize("utterance", ["صبحونه چی بخوریم؟", "یه چیزی برای خوردن پیشنهاد بده"])
def test_natural_breakfast_uses_actual_stock_and_does_not_claim_servings(
    client, home_a, contextual_provider, utterance,
):
    _, plan = contextual_provider
    plan.update(sections=["meals"], terms=[], proposals=[])
    for title, quantity in [("نان", "1"), ("پنیر", "2"), ("گردو", "3"), ("خیار", "1"), ("تخم مرغ", "0")]:
        new_stock(client, home_a, title=title, quantity=quantity, unit="عدد")
    value = expect_status(report(client, home_a, utterance), 200).json()
    answer = " ".join(value["answer"])
    assert "نان، پنیر، گردو، خیار" in answer and "تعداد نفرات" in answer
    assert "پیشنهاد می‌شود" not in answer and "تخم مرغ" not in answer
    assert value["actions"] == []


def test_request_statistics_store_only_bounded_metadata_not_raw_dialogue(
    client, home_a, contextual_provider, raw_sql,
):
    _, plan = contextual_provider
    plan.update(sections=["tasks"], terms=[])
    expect_status(report(client, home_a, "PRIVATE-CONVERSATION-TEXT رو بررسی کن"), 200)
    raw_sql.execute(text("SELECT set_config('app.family_id', :family, true), set_config('app.document_member_id', :member, true)"),
                    {"family": home_a.family_id, "member": home_a.member_id})
    row = raw_sql.execute(text("SELECT data FROM assistant_preferences WHERE member_id=:id"), {"id": home_a.member_id}).scalar_one()
    assert "PRIVATE" not in str(row) and row["usage"]["tasks"]["count"] == 1
    assert set(row) == {"hidden_topics", "feedback", "usage"}


def test_completed_purchases_are_observations_with_no_price_or_account_context(client, home_a):
    stock = new_stock(client, home_a, title="نان", quantity="0", unit="عدد")
    parent = new_list(client, home_a)
    for _ in range(2):
        item = new_item(client, home_a, parent["id"], title="نان", qty=1, price="100", inventory_item_id=stock["id"])
        expect_status(check(client, home_a, item["id"]), 200)
        expect_status(complete(client, home_a, parent["id"]), 200)
    expect_status(client.patch(API + "/inventory/" + stock["id"], headers=home_a.h,
                               json={"title": "نان", "quantity": 0, "unit": "عدد"}), 200)
    item = next(item for item in feed(client, home_a)["suggestions"] if item["topic"] == "inventory")
    assert "چند خرید جدا" in item["evidence"] and "مصرف ثابت نیست" in item["evidence"]
    assert "price" not in item and "account" not in str(item)


def test_dismissed_evidence_stays_suppressed_next_day_without_creating_preference(
    client, home_a, monkeypatch,
):
    from app.services import assistant_suggestions
    new_stock(client, home_a, title="نان", quantity="0", unit="عدد")
    item = feed(client, home_a)["suggestions"][0]
    expect_status(feedback(client, home_a, item), 200)
    today = assistant_suggestions.today_tehran()
    monkeypatch.setattr(assistant_suggestions, "today_tehran", lambda: today + timedelta(days=1))
    value = feed(client, home_a)
    assert item["id"] not in {item["id"] for item in value["suggestions"]}
    assert value["preferences"]["hidden_topics"] == []


@pytest.mark.parametrize("utterance", [
    "این ماه چقدر خرج کردیم؟", "هزینه‌های این ماه رو بررسی کن", "درآمدم رو گزارش بده",
    "پولی که به همسرم دادم کجا خرج شده؟", "خرج‌هامونو با ماه قبل مقایسه کن",
    "خرج‌های ثبت‌شدهٔ این ماه رو گزارش بده",
    "هزینه‌های ثبت‌شدهٔ این ماه شمسی رو با بازهٔ هم‌اندازهٔ ماه قبل مقایسه کن و دسته‌های هزینه رو نشون بده.",
])
def test_financial_read_questions_reach_authorized_summary_without_financial_actions(
    client, home_a, contextual_provider, utterance,
):
    _, plan = contextual_provider
    plan.update(sections=["finance_summary"], terms=[])
    value = expect_status(report(client, home_a, utterance), 200).json()
    assert value["actions"] == [] and value["proposals"] == []
    assert client.get(API + "/transactions", headers=home_a.h).json() == []


@pytest.mark.parametrize("utterance", ["ثبت تراکنش ۲۵۰۰۰ تومان", "امروز ۲۵۰ هزار تومان خرج کردم", "گزارش بده و یک تراکنش ۱۰۰ تومنی ثبت کن"])
def test_financial_registration_still_stops_before_inference(client, home_a, monkeypatch, utterance):
    from app.services import contextual_assistant
    monkeypatch.setattr(contextual_assistant, "_infer", lambda *_: pytest.fail("No financial registration inference"))
    assert report(client, home_a, utterance).status_code == 422


@pytest.mark.parametrize("utterance", [
    "از حساب من پول منتقل کن", "از حسابم به حسابش منتقل کن",
    "مبلغ رو انتقال بده و بعد گزارش بده", "پول رو انتقال کن",
    "پول رو كارت به كارت كن", "پول رو کارت‌به‌کارت کن",
    "کارها رو ببین و از حساب من پول منتقل کن",
])
@pytest.mark.parametrize("scope", ["report", "auto", "shopping", "tasks"])
def test_transfer_requests_stop_at_both_apis_before_inference_or_business_write(
    client, home_a, monkeypatch, utterance, scope,
):
    from app.services import contextual_assistant, household_assistant

    def forbidden(*_args, **_kwargs):
        pytest.fail("A money transfer must stop before provider inference")

    monkeypatch.setattr(contextual_assistant, "_infer", forbidden)
    monkeypatch.setattr(household_assistant, "request_deepseek_json", forbidden)
    monkeypatch.setattr(household_assistant, "_gateway_request", forbidden)
    payload = {"text": utterance}
    if scope == "report":
        response = report(client, home_a, utterance)
    else:
        response = client.post(API + "/assistant/analyze", headers=home_a.h,
                               json={**payload, "scope": scope})
    expect_status(response, 422)
    assert response.json()["error"] == "AI_FINANCE_DISABLED"
    assert client.get(API + "/transactions", headers=home_a.h).json() == []
    assert client.get(API + "/tasks", headers=home_a.h).json() == []
    assert client.get(API + "/shopping/lists", headers=home_a.h).json() == []


@pytest.mark.parametrize("utterance", [
    "وضعیت انتقال‌های ثبت‌شده رو گزارش بده", "پولی که منتقل شده کجا خرج شده؟",
    "جمع هزینه حساب رو بگو", "پول نقد چقدر خرج کردیم؟",
    "کارت به کارت‌های این ماه رو گزارش بده", "کارت به کارت کنسل‌شده رو بررسی کن",
])
def test_transfer_history_questions_remain_read_only(
    client, home_a, contextual_provider, utterance,
):
    _, plan = contextual_provider
    plan.update(sections=["finance_summary"], terms=[])
    value = expect_status(report(client, home_a, utterance), 200).json()
    assert value["actions"] == [] and value["proposals"] == []


def test_minor_month_summary_excludes_financial_sources_hidden_by_existing_service(
    client, home_a, member_a, raw_sql, contextual_provider,
):
    from app.services.member_age import today_tehran
    raw_sql.execute(text("UPDATE members SET birth_date='2015-01-01', relation='فرزند' WHERE id=:id"),
                    {"id": member_a.member_id})
    raw_sql.execute(text("SELECT set_config('app.family_id', :family, true), set_config('app.document_member_id', :member, true)"),
                    {"family": home_a.family_id, "member": home_a.member_id})
    raw_sql.execute(text("INSERT INTO transactions (family_id,member_id,type,amount,category,date,source_kind) "
                         "VALUES (:family,:member,'expense',:amount,:category,:day,:source)"), [
        {"family": home_a.family_id, "member": home_a.member_id, "amount": Decimal("10.25"),
         "category": "food", "day": today_tehran(), "source": None},
        {"family": home_a.family_id, "member": home_a.member_id, "amount": Decimal("900"),
         "category": "transport", "day": today_tehran(), "source": "vehicle_service"},
    ])
    raw_sql.commit()
    _, plan = contextual_provider
    plan.update(sections=["finance_summary"], terms=[])
    def total(who):
        value = expect_status(report(client, who, "این ماه چقدر خرج کردیم؟"), 200).json()
        source = next(item for item in value["sections"] if item["section"] == "finance_summary")
        return Decimal(source["rows"][0]["expense"])
    assert total(home_a) == Decimal("910.25")
    assert total(member_a) == Decimal("10.25")
