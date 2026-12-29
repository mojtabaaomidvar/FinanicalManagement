"""روتر نسخهٔ ۱ — همهٔ روترهای زیرمجموعه اینجا جمع می‌شوند.

فاز ۴: احراز هویت. فاز ۶: خواندن داده (تراکنش‌ها، حساب‌ها، دسته‌ها، پیامک، رویدادها).
فاز ۷: نوشتن (افزودن/ویرایش/حذف) کنار همان منابع + تنظیمات خانواده/پروفایل عضو.

نکتهٔ مرز: روت‌های «داده» (transactions/accounts/categories/sms/events) تحت
get_tenant_member و RLS‌اند؛ روت‌های «هویتی» (members: تنظیمات خانواده/پروفایل)
بیرون از RLS با get_current_member/require_admin و مرز لایهٔ اپ کار می‌کنند.
"""

from __future__ import annotations

from fastapi import APIRouter
from app.api.v1.routes import referrals, usage

from app.api.v1.routes import (
    accounts,
    assistant,
    activities,
    auth,
    bills,
    categories,
    children,
    documents,
    equipment,
    events,
    files,
    goals,
    family_savings,
    health,
    holdings,
    household_changes,
    inventory,
    market,
    meals,
    members,
    notifications,
    resource_sync,
    pets,
    shopping,
    purchase_receipts,
    sms,
    support,
    tasks,
    transactions,
    uploads,
    vehicles,
    webhooks,
)

api_router = APIRouter()
api_router.include_router(referrals.router)
api_router.include_router(usage.router)
api_router.include_router(health.router)
api_router.include_router(household_changes.router)
api_router.include_router(resource_sync.router)
api_router.include_router(auth.router)
api_router.include_router(support.router)
# ── دادهٔ خانواده‌محور (فاز ۶/۷) — همه تحت get_tenant_member و RLS ──
api_router.include_router(transactions.router)
api_router.include_router(accounts.router)
api_router.include_router(categories.router)
api_router.include_router(sms.router)
api_router.include_router(events.router)
# ── §۱.۹ قبوض و شارژ — دادهٔ خانواده زیرِ RLS. «پرداخت» تراکنش هم می‌سازد،
#    پس هر دو جدول در یک زمینه و یک commit دست خورده می‌شوند. ──
api_router.include_router(bills.router)
# ── §۱.۸ خرید و انبار خانه — دادهٔ خانواده زیرِ RLS. «خرید انجام شد» هم
#    تراکنش می‌سازد و هم موجودیِ انبار را بالا می‌برد، پس سه جدول در یک
#    زمینه و یک commit دست خورده می‌شوند. ──
api_router.include_router(shopping.router)
api_router.include_router(purchase_receipts.router)
api_router.include_router(purchase_receipts.expense_router)
api_router.include_router(inventory.router)
api_router.include_router(tasks.router)
api_router.include_router(documents.router)
api_router.include_router(meals.router)
api_router.include_router(equipment.router)
api_router.include_router(vehicles.router)
api_router.include_router(goals.router)
api_router.include_router(family_savings.router)
api_router.include_router(activities.router)
api_router.include_router(children.router)
api_router.include_router(pets.router)
# ── دارایی‌های بازاری — دادهٔ خانواده (RLS)، ولی قیمتش از سرویس بازار می‌آید ──
api_router.include_router(holdings.router)
# ── هویتی (فاز ۷) — بیرون از RLS: get_current_member/require_admin ──
api_router.include_router(members.router)
# ── §۷ اعلان‌ها (مرحلهٔ C) — همه تحت get_tenant_member و RLS.
#    ترجیحات ستونِ members است (جدولِ RLS-مستثنا) ولی پاسخش فهرستِ
#    نادیده‌گرفته‌ها را هم دارد و آن جدول زیرِ RLS است؛ پس معیار «این درخواست
#    به کدام جدول‌ها دست می‌زند» بود، نه «این مفهوم کجا زندگی می‌کند». ──
api_router.include_router(notifications.router)
# ── بازار (BrsApi) — هویتی، دادهٔ عمومی بازار؛ کش/کلید در سرویس market ──
api_router.include_router(market.router)
# ── آپلود فایل (فاز ۸) — هویتی (Bearer)، بیرون از RLS: استوریج جدول DB نیست ──
api_router.include_router(uploads.router)
# ── سرو کردن فایل (فاز ۸) — بدون احراز هویت؛ مجوز در URL امضاشدهٔ HMAC است ──
api_router.include_router(files.router)
# ── webhook ماشین-به-ماشین (فاز ۸) — بیرون از وابستگی RLS: احراز با «توکن پل»
#    در بدنه، نه نشست؛ زمینهٔ خانواده را «دستی» ست می‌کند (ingest_via_bridge). ──
api_router.include_router(webhooks.router)

api_router.include_router(assistant.router, tags=["assistant"])
