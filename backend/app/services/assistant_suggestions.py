"""Nonbilled server suggestions with explicit evidence, freshness and member scope."""
from __future__ import annotations

import hashlib
import json
from datetime import date, timedelta
from decimal import Decimal

from app.core.errors import AppError
from app.core.feature_policy import require_feature
from app.services import assistant_preferences
from app.services.assistant_actions import read_payload, sign_payload
from app.services.assistant_catalog import CAPABILITIES, revision
from app.services.assistant_catalog_access import available
from app.services.clock import utcnow
from app.services.household_context import build_facts, normalize_title, read_context
from app.services.member_age import today_tehran


def _hash(context, *, include_day=True):
    keys = ("section", "status", "rows", "reference_date") if include_day else ("section", "status", "rows")
    stable = [{key: item[key] for key in keys}
              for item in context]
    return hashlib.sha256(json.dumps(stable, ensure_ascii=False, sort_keys=True,
                                     default=str).encode()).hexdigest()


def _candidates(context, day):
    sources = {item["section"]: item for item in context}
    result = []

    def add(topic, label, prompt, evidence, score, sections=None):
        result.append({"topic": topic, "label": label, "prompt": prompt, "evidence": evidence,
                       "score": score, "sections": sections or [topic], "kind": "grounded"})

    stock = sources.get("inventory", {})
    if stock.get("status") == "ok":
        zero = [row for row in stock["rows"] if Decimal(row["quantity"]) == 0]
        if zero:
            titles = "، ".join(row["title"] for row in zero[:3])
            # @copy-text assistant.suggestion.zero-label
            label = f"خرید {titles} رو بررسی کنیم؟"
            # @copy-text assistant.suggestion.zero-prompt
            prompt = "برای کالاهایی که موجودی ثبت‌شده‌شون صفره، انبار و خریدهای باز و قبلی رو بررسی کن. هنوز چیزی ثبت نکن."
            # @copy-text assistant.suggestion.zero-evidence
            evidence = f"موجودی {titles} توی انبار صفر ثبت شده."
            add("inventory", label, prompt, evidence, 90, ["inventory", "shopping", "shopping_history"])
    dishes = [fact for fact in build_facts(context, []) if fact["kind"] == "dish"
              and fact["status"] == "available"]
    if dishes:
        title = dishes[0]["title"]
        # @copy-text assistant.suggestion.meal-label
        label = f"برای غذا، «{title}» رو بررسی کنیم؟"
        # @copy-text assistant.suggestion.meal-prompt
        prompt = "با مواد و غذاهای ثبت‌شدهٔ خونه چی می‌تونیم بپزیم؟ مقدار نامعلوم رو حدس نزن."
        # @copy-text assistant.suggestion.meal-evidence
        evidence = f"مقدار مواد ثبت‌شده برای دستور «{title}» کافیه."
        add("meals", label, prompt, evidence, 70, ["meals", "inventory"])

    for topic in ("tasks", "bills", "events", "equipment", "vehicles", "documents", "activities", "children", "pets"):
        source = sources.get(topic, {})
        if source.get("status") != "ok":
            continue
        due = []
        for row in source["rows"]:
            nested = row.get("tasks", []) + row.get("care_tasks", []) if topic in {"children", "pets"} else [row]
            for item in nested:
                if item.get("completed") or item.get("state") == "paid" or item.get("status") in {"cancelled", "done"}:
                    continue
                raw = item.get("due_date") or item.get("date") or item.get("service_due_date") or item.get("expiry_date")
                if raw:
                    try:
                        due_day = date.fromisoformat(str(raw)[:10])
                    except ValueError:
                        continue
                    if day - timedelta(days=31) <= due_day <= day + timedelta(days=7):
                        due.append(item)
        if due:
            label = source.get("label", CAPABILITIES[topic].label)
            # @copy-text assistant.suggestion.due-label
            text = f"موعدهای {label} رو مرور کنیم؟"
            # @copy-text assistant.suggestion.due-prompt
            prompt = f"موعدهای ثبت‌شدهٔ {label} رو برای این هفته بررسی کن؛ چیزی رو خودکار تغییر نده."
            title = due[0].get("title", "")
            # @copy-text assistant.suggestion.due-evidence
            evidence = f"«{title}» موعد ثبت‌شدهٔ نزدیک یا گذشته داره."
            add(topic, text, prompt, evidence, 80)

    summary = sources.get("finance_summary", {})
    if summary.get("status") == "ok" and summary.get("rows"):
        value = summary["rows"][0]
        old, current = Decimal(value["previous_expense"]), Decimal(value["expense"])
        if value["previous_count"] >= 3 and value["count"] >= 3 and old > 0 and current > old * Decimal("1.25"):
            # @copy-text assistant.suggestion.expense-label
            label = "خرج این ماه رو با ماه قبل مقایسه کنیم؟"
            # @copy-text assistant.suggestion.expense-prompt
            prompt = "هزینه‌های ثبت‌شدهٔ این ماه شمسی رو با بازهٔ هم‌اندازهٔ ماه قبل مقایسه کن و دسته‌های هزینه رو نشون بده."
            # @copy-text assistant.suggestion.expense-evidence
            evidence = "خرج ثبت‌شده در بازهٔ هم‌اندازه بیشتر از ماه قبله؛ این فقط یک مشاهده‌ست."
            add("finance_summary", label, prompt, evidence, 60)

    history = sources.get("shopping_history", {})
    if history.get("status") == "ok" and stock.get("status") == "ok":
        for row in stock["rows"]:
            if Decimal(row["quantity"]) != 0:
                continue
            matches = [item for item in history["rows"] if normalize_title(item["title"]) == normalize_title(row["title"])]
            if len({item["trip_id"] for item in matches}) >= 2:
                for item in result:
                    if item["topic"] == "inventory":
                        title = row["title"]
                        item["evidence"] += ( # @copy-text assistant.suggestion.repeat-evidence
                            f" «{title}» توی چند خرید جدا هم دیده شده؛ این به معنی مصرف ثابت نیست.")
                        item["score"] += 5
                break
    return result


def suggestions(db, actor):
    require_feature("assistant")
    day = today_tehran()
    catalog = available(actor)
    context = read_context(db, actor, [item.id for item in catalog], [], day)
    prefs = assistant_preferences.read(db, actor)
    sources = {item["section"]: item for item in context}
    result = []
    for item in _candidates(context, day):
        if item["topic"] in prefs["hidden_topics"]:
            continue
        sections = [key for key in item.pop("sections") if key in sources]
        evidence = [sources[key] for key in sections]
        fingerprint = _hash(evidence)
        identity = _hash(evidence, include_day=False)
        key = hashlib.sha256(f"{item['topic']}/{identity}".encode()).hexdigest()
        previous = prefs["feedback"].get(key)
        if previous and date.fromisoformat(previous["date"]) >= day - timedelta(days=7):
            continue
        observed = prefs["usage"].get(item["topic"], {})
        if observed.get("date", "") >= (day - timedelta(days=90)).isoformat():
            item["score"] += min(5, observed.get("count", 0))
        item.update(id=key, reference_date=day.isoformat(), expires_in=900,
                    suggestion_token=sign_payload(actor, {"type": "suggestion", "key": key,
                        "topic": item["topic"], "sections": sections, "fingerprint": fingerprint,
                        "reference_date": day.isoformat(), "catalog_revision": revision()}))
        result.append(item)
    result.sort(key=lambda item: (-item["score"], item["id"]))
    grounded = result[:3]
    # Empty/hidden/dismissed feeds still offer clearly labelled examples. Examples
    # do not assert that we know the household or that any data source is empty.
    examples = []
    priorities = ["meals", "finance_summary", "shopping", "inventory", "tasks"]
    for key in priorities:
        if key not in sources or key in prefs["hidden_topics"]:
            continue
        label = CAPABILITIES[key].label
        # @copy-text assistant.suggestion.starter-label
        text = f"مثلاً: {label} رو بررسی کن"
        # @copy-text assistant.suggestion.starter-prompt
        prompt = f"می‌خوام {label} رو بررسی کنیم. از اطلاعات مجاز استفاده کن و اگر اطلاعات کافی نیست، بپرس."
        examples.append({"id": "starter-" + key, "kind": "starter", "topic": key,
                         "label": text, "prompt": prompt})
    complete = all(item["status"] in {"ok", "empty"} for item in context if item["section"] != "market")
    known = any(item["status"] == "ok" and item["rows"] for item in context if item["section"] != "market")
    return {"catalog_revision": revision(), "generated_at": utcnow().isoformat(),
            "mode": "grounded" if grounded else "starter", "incomplete": not complete,
            "knowledge": "recorded" if known else "empty" if complete else "unknown",
            "suggestions": grounded or examples[:3],
            "preferences": {"hidden_topics": prefs["hidden_topics"]},
            "topics": [{"id": item.id, "label": item.label} for item in catalog],
            "inferences": 0}


def give_feedback(db, actor, token, outcome):
    require_feature("assistant", write=True)
    payload = read_payload(actor, token, "suggestion")
    if payload["catalog_revision"] != revision() or payload["reference_date"] != today_tehran().isoformat():
        raise AppError("AI_CONTEXT_CHANGED", "پیشنهاد قدیمی شده؛ دوباره پیشنهادها رو بگیر.", 409)
    allowed = {item.id for item in available(actor)}
    if not set(payload["sections"]).issubset(allowed):
        raise AppError("AI_CONTEXT_CHANGED", "دسترسی به اطلاعات پیشنهاد تغییر کرده؛ دوباره بررسی کن.", 409)
    context = read_context(db, actor, payload["sections"], [], today_tehran())
    if _hash(context) != payload["fingerprint"]:
        raise AppError("AI_CONTEXT_CHANGED", "اطلاعات پیشنهاد تغییر کرده؛ دوباره پیشنهادها رو بگیر.", 409)
    return assistant_preferences.feedback(db, actor, payload["key"], payload["topic"], outcome)
