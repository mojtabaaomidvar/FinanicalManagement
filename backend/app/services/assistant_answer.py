"""Conversational Persian from computed evidence; never free model assertions."""
from __future__ import annotations

import re
from decimal import Decimal

import jdatetime

from app.services.household_context import normalize_title

_DIGITS_CODE = "۰۱۲۳۴۵۶۷۸۹"
_BREAKFAST_CODE = ("نان", "پنیر", "گردو", "خیار")
_LIST_SEPARATOR_CODE = "، "

def _fa(value):
    return str(value).translate(str.maketrans("0123456789", _DIGITS_CODE))


def _money(value):
    return _fa(format(Decimal(value), ",.2f").rstrip("0").rstrip("."))


def compose(text, context, facts, actions):
    answer = []
    sources = {item["section"]: item for item in context}
    food_request = "meals" in sources or bool(re.search(r"صبحونه|صبحانه|غذا|ناهار|شام", text))
    if food_request:
        dishes = [fact for fact in facts if fact["kind"] == "dish" and fact["status"] == "available"]
        if dishes:
            titles = _LIST_SEPARATOR_CODE.join(f"«{fact['title']}»" for fact in dishes[:3])
            answer.append(( # @copy-text assistant.answer.dishes
                f"می‌تونی {titles} درست کنی؛ مقدار مواد ثبت‌شده برای دستور این غذاها کافیه."))
        else:
            source = sources.get("inventory", {})
            known = source.get("status") == "ok"
            def positive(name):
                matches = [row for row in source.get("rows", []) if normalize_title(row["title"]) == name]
                return known and len(matches) == 1 and Decimal(matches[0]["quantity"]) > 0
            if all(positive(name) for name in _BREAKFAST_CODE[:2]):
                names = _LIST_SEPARATOR_CODE.join(next(row["title"] for row in source["rows"]
                    if normalize_title(row["title"]) == name) for name in _BREAKFAST_CODE if positive(name))
                answer.append(( # @copy-text assistant.answer.simple-breakfast
                    f"یه ترکیب ساده می‌تونه {names} باشه؛ موجودی ثبت‌شدهٔ این‌ها مثبته، ولی مقدار لازم برای تعداد نفراتتون رو نمی‌دونم."))
            else:
                answer.append(( # @copy-text assistant.answer.food-unknown
                    "هنوز از روی مواد و مقدارهای ثبت‌شده نمی‌تونم بگم چه غذایی حتماً قابل تهیه‌ست. موجودی یا مقدار مواد غذا رو کامل‌تر می‌کنی؟"))
        missing = [fact["title"] for fact in facts if fact["kind"] == "stock" and fact["status"] == "missing"]
        if missing:
            titles = _LIST_SEPARATOR_CODE.join(missing[:3])
            answer.append(( # @copy-text assistant.answer.food-missing
                f"موجودی ثبت‌شدهٔ {titles} صفره؛ اگر لازم‌شون داری، می‌تونیم خریدشون رو با هم آماده کنیم."))

    summary_source = sources.get("finance_summary", {})
    if summary_source.get("status") in {"ok", "empty"} and summary_source.get("rows"):
        summary = summary_source["rows"][0]
        from datetime import date
        first = jdatetime.date.fromgregorian(date=date.fromisoformat(summary["period_start"]))
        amount = _money(summary["expense"])
        start = _fa(f"{first.year:04}/{first.month:02}/{first.day:02}")
        answer.append(( # @copy-text assistant.answer.month-expense
            f"از اول این ماه شمسی، یعنی {start}، تا امروز {amount} تومان هزینه ثبت شده. این جمع فقط تراکنش‌هاییه که اجازهٔ دیدن‌شون رو داری."))
        if summary["previous_count"]:
            old = _money(summary["previous_expense"])
            answer.append(( # @copy-text assistant.answer.month-comparison
                f"برای همین تعداد روز از ماه قبل، هزینهٔ ثبت‌شده {old} تومان بوده؛ این مقایسه دربارهٔ خرج‌های ثبت‌شده‌ست."))

    if re.search(r"چی.*بخر|چه.*بخر|خرید|انبار|موجودی", text) and not food_request:
        source = sources.get("inventory", {})
        if source.get("status") == "ok":
            zero = [row["title"] for row in source["rows"] if Decimal(row["quantity"]) == 0]
            if zero:
                titles = _LIST_SEPARATOR_CODE.join(zero[:5])
                answer.append(( # @copy-text assistant.answer.zero-stock
                    f"توی انبار، موجودی {titles} صفر ثبت شده؛ اول می‌تونیم همین‌ها رو برای خرید بررسی کنیم."))
            answer.append(( # @copy-text assistant.answer.no-threshold
                "برای بقیهٔ کالاها هنوز حداقل موجودی یا میزان مصرفی ثبت نشده؛ از روی عدد موجودی نمی‌گم رو به اتمامن."))

    for section, source in sources.items():
        if section in {"inventory", "meals", "finance_summary", "finance", "shopping_history"}:
            continue
        if not source or source["status"] not in {"ok", "empty"}:
            continue
        rows = source["rows"]
        if section == "tasks":
            rows = [row for row in rows if not row.get("completed")]
        elif section == "bills":
            rows = [row for row in rows if row.get("state") == "unpaid"]
        if not rows:
            continue
        label = source.get("label", section)
        titles = _LIST_SEPARATOR_CODE.join(f"«{row['title']}»" for row in rows[:3] if row.get("title"))
        answer.append(( # @copy-text assistant.answer.records
            f"توی {label}، {titles or _fa(len(rows))} رو پیدا کردم. موعد و جزئیات ثبت‌شده‌شون پایین هست."))

    if any(fact.get("conflicts_with_request") for fact in facts):
        answer.append(( # @copy-text assistant.answer.conflict
            "یه نکته: گفتی ندارین، ولی موجودی ثبت‌شده مثبته. الان واقعاً چه مقداری مونده؟"))
    if any(item["status"] in {"limited", "unavailable", "forbidden", "disabled"} for item in context):
        answer.append(( # @copy-text assistant.answer.partial
            "بخشی از اطلاعات کامل یا در دسترس نبود؛ از اون بخش‌ها نتیجهٔ قطعی نمی‌گیرم."))
    if not answer:
        if actions:
            answer.append(( # @copy-text assistant.answer.action
                "می‌تونیم این کار رو آماده کنیم. جزئیاتش رو انتخاب کن تا قبل از ثبت با هم بررسی‌شون کنیم."))
        else:
            answer.append(( # @copy-text assistant.answer.no-data
                "هنوز توی اطلاعات قابل دسترسم چیزی برای جواب دقیق پیدا نکردم. می‌گی دقیق‌تر دنبال چی هستی؟"))
    return answer[:8]
