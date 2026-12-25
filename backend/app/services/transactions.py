"""تراکنش‌ها: خواندن (فاز ۶) + نوشتن با قواعد سمت سرور (فاز ۷).

نوشتن‌ها معادل RPCهای قدیمی add/update/delete_transaction،
mark_recurring_occurrence و add/update_caption/delete_tx_photo هستند و «همان»
کدهای خطا را می‌دهند تا نگاشت خطای کلاینت پایدار بماند. رفع D-7: انتقال وجه یک
ردیف با account_id (مبدأ) + to_account_id (مقصد) + category='transfer' است.

مرز خانواده در لایهٔ اپ (فیلتر family_id) هم اعمال می‌شود در کنار RLS — کمربند و
ساسپندر. همهٔ روت‌های این دامنه get_tenant_member می‌گیرند تا GUC RLS ست شود.
"""

from __future__ import annotations

import re
import uuid
from datetime import date as _date, timedelta
from decimal import Decimal
from typing import Literal

from sqlalchemy import delete as sa_delete, func, or_, select, text, update as sa_update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from sqlalchemy.dialects.postgresql import insert

from app.core.errors import AppError
from app.core.feature_policy import require_feature
from app.db.financial_lock import lock_financial_family
from app.models.account import Account
from app.models.category import CustomCategory, Subcategory
from app.models.equipment import Equipment
from app.models.family import Member
from app.models.transaction import Transaction, TransactionAllocation, TransactionPhoto
from app.models.vehicle import Vehicle
from app.schemas.data import (
    AllocationOut,
    AllocationWrite,
    OccurrenceSettle,
    PhotoCreate,
    RecurringUpdate,
    TransactionOut,
    TransactionWrite,
)
from app.services.common import is_admin, to_uuid, to_uuid_opt
from app.services.member_age import document_age_restricted, today_tehran
from app.services.transfer_fees import TRANSFER_METHODS, calculate_transfer_fee_rial
from app.services.transaction_categories import CATEGORY_TYPES

_TIME_RE = re.compile(r"(?:[01][0-9]|2[0-3]):[0-5][0-9](?::[0-5][0-9])?")
_REPEATS = {"none", "weekly", "monthly", "yearly"}
_TYPES = {"expense", "income", "transfer"}
_ENTRY_SOURCES = {"manual", "bank_sms", "system", "imported", "unknown"}

# دسته‌های ثابت برنامه (هم‌سان با add_transaction قدیمی)
_FIXED_CATEGORIES = frozenset(CATEGORY_TYPES)


# ── خواندن (فاز ۶) ───────────────────────────────────────────
def _visible_query(family_id, actor):
    query = select(Transaction).where(Transaction.family_id == family_id)
    if actor is not None and document_age_restricted(actor):
        query = query.where(Transaction.source_kind.is_distinct_from("vehicle_service"))
    return query


def assistant_month_summary(db: Session, actor: Member, day: _date) -> dict:
    """Exact visible transactions, no account fields/photos or display-row cap.

    Compare elapsed days of the Solar Hijri month with the same elapsed window
    of the previous month. Transfers are neither spending nor income.
    """
    import jdatetime

    require_feature("transactions")
    current = jdatetime.date.fromgregorian(date=day)
    start = jdatetime.date(current.year, current.month, 1).togregorian()
    year, month = (current.year - 1, 12) if current.month == 1 else (current.year, current.month - 1)
    previous = jdatetime.date(year, month, 1).togregorian()
    end = day + timedelta(days=1)
    previous_end = min(start, previous + (end - start))

    def totals(left, right):
        rows = _visible_query(actor.family_id, actor).where(
            Transaction.date >= left, Transaction.date < right,
            Transaction.type.in_(("expense", "income")),
        ).subquery()
        grouped = db.execute(select(rows.c.type, rows.c.category,
                                    func.sum(rows.c.amount), func.count(rows.c.id))
                             .group_by(rows.c.type, rows.c.category)).all()
        return {
            "expense": str(sum((amount for kind, _, amount, _ in grouped
                                if kind == "expense"), Decimal(0))),
            "income": str(sum((amount for kind, _, amount, _ in grouped
                               if kind == "income"), Decimal(0))),
            "count": sum(count for _, _, _, count in grouped),
            "categories": sorted([
                {"category": category, "amount": str(amount), "count": count}
                for kind, category, amount, count in grouped if kind == "expense"
            ], key=lambda item: (-Decimal(item["amount"]), item["category"])),
        }

    value, old = totals(start, end), totals(previous, previous_end)
    return {**value, "period_start": start.isoformat(), "period_end": end.isoformat(),
            "previous_start": previous.isoformat(), "previous_end": previous_end.isoformat(),
            "previous_expense": old["expense"], "previous_count": old["count"],
            "scope": "visible_family_transactions", "money_unit": "toman"}


def list_for_family(
    db: Session, family_id: uuid.UUID, actor: Member | None = None
) -> list[tuple[Transaction, list[TransactionPhoto]]]:
    """تراکنش‌های خانواده (نزولی بر created_at) به‌همراه عکس‌های هر تراکنش."""
    query = _visible_query(family_id, actor)
    txs = list(db.scalars(query.order_by(Transaction.created_at.desc())))
    photos = list(
        db.execute(
            select(TransactionPhoto)
            .where(
                TransactionPhoto.family_id == family_id,
                TransactionPhoto.transaction_id.in_([tx.id for tx in txs]),
            )
            .order_by(TransactionPhoto.created_at.asc())
        ).scalars()
    )
    by_tx: dict[uuid.UUID, list[TransactionPhoto]] = {}
    for photo in photos:
        by_tx.setdefault(photo.transaction_id, []).append(photo)
    return [(tx, by_tx.get(tx.id, [])) for tx in txs]


def _require_source_access(actor: Member, row: Transaction) -> None:
    if row.source_kind == "vehicle_service" and (
        document_age_restricted(actor)
        or actor.status != "active"
        or actor.membership_state != "active"
    ):
        raise AppError("NOT_FOUND", "تراکنش یافت نشد.", 404)


def _adult_active(actor: Member) -> bool:
    return (
        actor.status == "active"
        and actor.membership_state == "active"
        and not document_age_restricted(actor)
    )


def map_integrity_error(exc: IntegrityError) -> AppError | None:
    diag = getattr(getattr(exc, "orig", None), "diag", None)
    message = (getattr(diag, "message_primary", None) or "").lower()
    constraint = getattr(diag, "constraint_name", None) or ""
    if "vehicle service allocation" in message:
        return AppError("SOURCE_IMMUTABLE", "تخصیص هزینهٔ سرویس خودرو قفل است.", 422)
    if "allocation" in message:
        if "require an expense" in message or "cannot carry allocation" in message:
            return AppError("ALLOCATION_EXPENSE_ONLY", "تخصیص سهم دارایی فقط برای هزینهٔ دستی مجاز است.", 422)
        if any(
            part in message
            for part in (
                "must equal",
                "must match",
                "must target",
                "requires exactly one",
            )
        ):
            return AppError(
                "INVALID_ALLOCATION", "تخصیص هزینه معتبر نیست؛ سهم‌ها و دارایی‌ها را بررسی کنید.", 422
            )
        return AppError(
            "SYNC_CONFLICT", "تخصیص هزینه تغییر کرده است؛ اطلاعات را تازه کنید و دوباره تلاش کنید.", 409
        )
    if constraint.startswith("transaction_allocation") or constraint == "uq_transaction_allocations_destination":
        return AppError("INVALID_ALLOCATION", "تخصیص هزینه معتبر نیست؛ سهم‌ها و دارایی‌ها را بررسی کنید.", 422)
    return None


def _commit(db: Session) -> None:
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        mapped = map_integrity_error(exc)
        if mapped is not None:
            raise mapped from None
        raise


def has_allocations(db: Session, family_id: uuid.UUID, tx_id: uuid.UUID) -> bool:
    return bool(
        db.execute(
            text("SELECT public.transaction_has_allocations(:tid, :fid)"),
            {"tid": tx_id, "fid": family_id},
        ).scalar_one()
    )


def _legacy_generated(db: Session, family_id: uuid.UUID) -> set[uuid.UUID]:
    return set(db.scalars(text("""
        SELECT transaction_id FROM sms_messages WHERE family_id=:fid AND transaction_id IS NOT NULL
        UNION ALL SELECT transaction_id FROM bills WHERE family_id=:fid AND transaction_id IS NOT NULL
        UNION ALL SELECT transaction_id FROM shopping_items WHERE family_id=:fid AND transaction_id IS NOT NULL
    """), {"fid": family_id}))


def _normalize_allocations(
    db: Session,
    actor: Member | None,
    family_id: uuid.UUID,
    entries: list[AllocationWrite],
    *,
    tx_type: str,
    amount: Decimal,
    source_kind: str | None,
    repeat: str,
) -> list[dict]:
    from app.db.document_scope import bind_member

    if not entries:
        return []
    if repeat != "none":
        raise AppError(
            "INVALID_ALLOCATION",
            "برای تراکنش تکرارشونده تخصیص ذخیره نمی‌شود؛ هنگام تسویهٔ هر نوبت ثبت کنید.",
            422,
        )
    if tx_type != "expense" or source_kind is not None:
        raise AppError(
            "ALLOCATION_EXPENSE_ONLY", "تخصیص سهم دارایی فقط برای هزینهٔ دستی مجاز است.", 422
        )
    if actor is None or not _adult_active(actor):
        raise AppError(
            "ALLOCATION_FORBIDDEN",
            "مدیریت تخصیص هزینه فقط برای عضو بزرگسال و فعال مجاز است.",
            403,
        )
    bind_member(db, actor.id)
    parsed: list[tuple[str, uuid.UUID, Decimal]] = []
    seen: set[tuple[str, uuid.UUID]] = set()
    total = Decimal("0")
    for entry in entries:
        kind = (entry.asset_kind or "").strip()
        if kind not in ("vehicle", "equipment"):
            raise AppError("INVALID_ALLOCATION", "نوع دارایی تخصیص معتبر نیست.", 422)
        try:
            asset_id = uuid.UUID(str(entry.asset_id))
        except (ValueError, TypeError, AttributeError):
            raise AppError("INVALID_ALLOCATION", "شناسهٔ دارایی تخصیص معتبر نیست.", 422) from None
        share = entry.amount
        if (
            share is None
            or not share.is_finite()
            or share <= 0
            or share > Decimal("999999999999")
            or share != share.quantize(Decimal('0.01'))
        ):
            raise AppError(
                "INVALID_ALLOCATION",
                "سهم هر دارایی باید مبلغی مثبت با حداکثر دو رقم اعشار باشد.",
                422,
            )
        key = (kind, asset_id)
        if key in seen:
            raise AppError("INVALID_ALLOCATION", "مقصد تخصیص تکراری است.", 422)
        seen.add(key)
        parsed.append((kind, asset_id, share))
        total += share
    if total != amount:
        raise AppError(
            "INVALID_ALLOCATION", "جمع سهم‌های تخصیص باید دقیقاً برابر مبلغ تراکنش باشد.", 422
        )
    titles: dict[tuple[str, uuid.UUID], str] = {}
    for kind, model in (("vehicle", Vehicle), ("equipment", Equipment)):
        ids = [asset_id for entry_kind, asset_id, _ in parsed if entry_kind == kind]
        if not ids:
            continue
        rows = list(
            db.scalars(
                select(model)
                .where(model.family_id == family_id, model.id.in_(ids))
                .order_by(model.id)
                .with_for_update(read=True)
            )
        )
        if len(rows) != len(set(ids)):
            raise AppError(
                "ALLOCATION_ASSET_NOT_FOUND",
                "دارایی انتخاب‌شده در این خانواده پیدا نشد؛ ممکن است حذف شده باشد.",
                422,
            )
        for asset in rows:
            titles[(kind, asset.id)] = asset.title
    return [
        {
            "asset_kind": kind,
            "asset_id": asset_id,
            "asset_title": titles[(kind, asset_id)],
            "amount": share,
        }
        for kind, asset_id, share in parsed
    ]


def _insert_allocations(db: Session, row: Transaction, prepared: list[dict]) -> None:
    for item in prepared:
        db.add(
            TransactionAllocation(
                family_id=row.family_id,
                transaction_id=row.id,
                **item,
            )
        )
    db.flush()


def allocation_outs(
    db: Session, family_id: uuid.UUID, tx_ids: list[uuid.UUID]
) -> dict[uuid.UUID, list[AllocationOut]]:
    wanted = list(dict.fromkeys(tx_ids))
    result: dict[uuid.UUID, list[AllocationOut]] = {tx_id: [] for tx_id in wanted}
    if not wanted:
        return result
    rows = list(
        db.scalars(
            select(TransactionAllocation)
            .where(
                TransactionAllocation.family_id == family_id,
                TransactionAllocation.transaction_id.in_(wanted),
            )
            .order_by(TransactionAllocation.created_at, TransactionAllocation.id)
        )
    )
    if not rows:
        return result
    vehicle_ids = {row.asset_id for row in rows if row.asset_kind == "vehicle"}
    equipment_ids = {row.asset_id for row in rows if row.asset_kind == "equipment"}
    existing_vehicles = (
        set(
            db.scalars(
                select(Vehicle.id).where(
                    Vehicle.family_id == family_id, Vehicle.id.in_(vehicle_ids)
                )
            )
        )
        if vehicle_ids
        else set()
    )
    existing_equipment = (
        set(
            db.scalars(
                select(Equipment.id).where(
                    Equipment.family_id == family_id, Equipment.id.in_(equipment_ids)
                )
            )
        )
        if equipment_ids
        else set()
    )
    for row in rows:
        exists = row.asset_id in (
            existing_vehicles if row.asset_kind == "vehicle" else existing_equipment
        )
        result[row.transaction_id].append(
            AllocationOut(
                id=str(row.id),
                asset_kind=row.asset_kind,
                asset_id=str(row.asset_id),
                asset_title=row.asset_title,
                amount=row.amount,
                asset_exists=exists,
            )
        )
    return result


def list_outputs(db: Session, actor: Member) -> list[TransactionOut]:
    from app.services.family_savings import hidden_wallets, visible_wallet_ids

    rows = list_for_family(db, actor.family_id, actor)
    hidden, visible = hidden_wallets(db), visible_wallet_ids(db)
    shares = allocation_outs(db, actor.family_id, [row.id for row, _ in rows])
    legacy = _legacy_generated(db, actor.family_id) if any(row.allocation_excluded is None for row, _ in rows) else set()
    return [TransactionOut.of(row, photos, hidden_accounts=hidden, family_accounts=visible,
                              allocations=shares[row.id], legacy_excluded=row.id in legacy)
            for row, photos in rows]


def out(
    db: Session,
    family_id: uuid.UUID,
    tx: Transaction,
    photos: list[TransactionPhoto],
) -> TransactionOut:
    allocations = allocation_outs(db, family_id, [tx.id]).get(tx.id, [])
    return TransactionOut.of(
        tx,
        photos,
        legacy_excluded=tx.allocation_excluded is None and tx.id in _legacy_generated(db, family_id),
        allocations=allocations,
    )


# ── اعتبارسنجی مشترک افزودن/ویرایش ─────────────────────────
def _prepare(db: Session, family_id: uuid.UUID, req: TransactionWrite, *, replacing: Transaction | None = None) -> dict:
    """قواعد سمت سرور را اعمال و مقادیر نرمال‌شدهٔ ستون‌ها را برمی‌گرداند."""
    if req.type not in _TYPES:
        raise AppError("INVALID_TYPE", "نوع تراکنش نامعتبر است.", 422)
    if req.amount is None or not req.amount.is_finite() or req.amount <= 0 or req.amount > 999999999999 or req.amount * 100 != (req.amount * 100).to_integral_value():
        raise AppError("INVALID_AMOUNT", "مبلغ باید بزرگ‌تر از صفر باشد.", 422)
    category = (req.category or "").strip()
    if not category:
        raise AppError("INVALID_CATEGORY", "دسته نامعتبر است.", 422)
    if req.date is None:
        raise AppError("INVALID_DATE", "تاریخ نامعتبر است.", 422)
    if req.time is not None and not _TIME_RE.fullmatch(req.time):
        raise AppError("INVALID_TIME", "ساعت نامعتبر است.", 422)
    if req.repeat not in _REPEATS:
        raise AppError("INVALID_REPEAT", "دورهٔ تکرار نامعتبر است.", 422)
    if req.repeat != "none":
        if req.repeat_end is None:
            raise AppError("REPEAT_END_REQUIRED", "تاریخ پایان تکرار لازم است.", 422)
        if req.repeat_end < req.date:
            raise AppError("INVALID_REPEAT_END", "تاریخ پایان تکرار پیش از تاریخ تراکنش است.", 422)

    # عضو منتسب باید در همین خانواده باشد
    member_id = to_uuid(req.member_id, "INVALID_MEMBER", "عضو نامعتبر است.")
    if (
        db.execute(
            select(Member.id).where(Member.id == member_id, Member.family_id == family_id).limit(1)
        ).first()
        is None
    ):
        raise AppError("INVALID_MEMBER", "عضو نامعتبر است.", 422)

    # دسته: از لیست ثابت یا دستهٔ سفارشی همین خانواده با همین نوع
    if category in _FIXED_CATEGORIES:
        unchanged_history = replacing is not None and (replacing.type, replacing.category) == (req.type, category)
        if CATEGORY_TYPES[category] != req.type and not unchanged_history:
            raise AppError("INVALID_CATEGORY", "دسته‌بندی با نوع تراکنش سازگار نیست.", 422)
    else:
        try:
            custom_id = uuid.UUID(category)
        except ValueError:
            raise AppError("INVALID_CATEGORY", "دسته نامعتبر است.", 422) from None
        if (
            db.execute(
                select(CustomCategory.id)
                .where(
                    CustomCategory.id == custom_id,
                    CustomCategory.family_id == family_id,
                    CustomCategory.type == req.type,
                )
                .limit(1)
            ).first()
            is None
        ):
            raise AppError("INVALID_CATEGORY", "دسته نامعتبر است.", 422)

    # حساب منشا اختیاری؛ اگر داده شد باید مال همین خانواده باشد
    account_id = to_uuid_opt(req.account_id, "INVALID_ACCOUNT_ID", "حساب نامعتبر است.")
    if (
        account_id is not None
        and db.execute(
            select(Account.id)
            .where(Account.id == account_id, Account.family_id == family_id)
            .limit(1)
        ).first()
        is None
    ):
        raise AppError("INVALID_ACCOUNT_ID", "حساب نامعتبر است.", 422)

    # انتقال وجه: مبدأ و مقصد الزامی، متفاوت و متعلق به همین خانواده
    to_account_id = to_uuid_opt(req.to_account_id, "INVALID_ACCOUNT_ID", "حساب مقصد نامعتبر است.")
    if req.type == "transfer":
        if category != "transfer":
            raise AppError("INVALID_CATEGORY", "دستهٔ انتقال باید «transfer» باشد.", 422)
        if account_id is None or to_account_id is None or to_account_id == account_id:
            raise AppError("INVALID_TRANSFER", "انتقال به حساب مبدأ و مقصد متفاوت نیاز دارد.", 422)
        if (
            db.execute(
                select(Account.id)
                .where(Account.id == to_account_id, Account.family_id == family_id)
                .limit(1)
            ).first()
            is None
        ):
            raise AppError("INVALID_ACCOUNT_ID", "حساب مقصد نامعتبر است.", 422)

    if req.entry_label and req.type != "transfer":
        from app.services.categories import add_subcategory
        from app.schemas.data import SubcategoryCreate
        subcategory = add_subcategory(db, family_id, SubcategoryCreate(category=category, name=req.entry_label), commit=False)
        req = req.model_copy(update={"subcategory_id": str(subcategory.id)})
    # زیردسته باید متعلق به همین خانواده و همین دسته باشد
    subcategory_id = to_uuid_opt(req.subcategory_id, "INVALID_SUBCATEGORY", "زیردسته نامعتبر است.")
    if (
        subcategory_id is not None
        and db.execute(
            select(Subcategory.id)
            .where(
                Subcategory.id == subcategory_id,
                Subcategory.family_id == family_id,
                Subcategory.category == category,
            )
            .limit(1)
        ).first()
        is None
    ):
        raise AppError("INVALID_SUBCATEGORY", "زیردسته نامعتبر است.", 422)

    note = (req.note or "").strip() or None
    fee_method = req.transfer_fee_method
    payment_method = req.payment_method
    if payment_method is not None:
        if req.type != "expense" or payment_method not in ("card", "online", "bank_transfer"):
            raise AppError("INVALID_PAYMENT_METHOD", "روش پرداخت هزینه را انتخاب کنید.", 422)
        if payment_method in ("card", "online") and fee_method is not None:
            raise AppError("INVALID_TRANSFER_FEE", "پرداخت با کارت یا آنلاین کارمزد انتقال ندارد.", 422)
    fee_rial = None
    if fee_method is not None:
        if req.type not in ("expense", "transfer") or fee_method not in TRANSFER_METHODS:
            raise AppError("INVALID_TRANSFER_FEE", "نوع انتقال را انتخاب کنید.", 422)
        payment_accounts = [account_id, to_account_id] if req.type == "transfer" else [account_id]
        bank_accounts = list(db.scalars(select(Account).where(
            Account.family_id == family_id, Account.id.in_(payment_accounts))))
        if len(bank_accounts) != len(payment_accounts) or any(account.kind != "bank" for account in bank_accounts):
            raise AppError("INVALID_TRANSFER_FEE", "کارمزد فقط برای پرداخت یا انتقال از حساب بانکی است.", 422)
        rial = req.amount * 10
        if rial != rial.to_integral_value():
            raise AppError("INVALID_TRANSFER_FEE", "مبلغ پرداخت باید عدد صحیح مثبت به ریال باشد.", 422)
        fee_rial = calculate_transfer_fee_rial(fee_method, int(rial))
    return {
        "member_id": member_id,
        "type": req.type,
        "amount": req.amount,
        "category": category,
        "date": req.date,
        "time": req.time,
        "note": note,
        "account_id": account_id,
        "to_account_id": to_account_id,
        "subcategory_id": subcategory_id,
        "repeat": req.repeat,
        "repeat_end": req.repeat_end if req.repeat != "none" else None,
        "transfer_fee_method": fee_method,
        "payment_method": payment_method,
        "transfer_fee_rial": fee_rial,
    }


# ── افزودن / ویرایش / حذف ────────────────────────────────────
def create_uncommitted(
    db: Session,
    family_id: uuid.UUID,
    req: TransactionWrite,
    *,
    source_kind: Literal["vehicle_service", "wallet_correction"] | None = None,
    entry_source: Literal["manual", "bank_sms", "system", "imported", "unknown"] = "unknown",
    allocation_excluded: bool = False,
    actor: Member | None = None,
    transaction_id: uuid.UUID | None = None,
) -> Transaction:
    """تراکنش را می‌سازد و `flush` می‌کند — **بدون commit**.

    برای فراخوانی که باید تراکنش را داخلِ واحدِ کارِ خودش بسازد. امروز تنها
    مصرف‌کننده‌اش `services/bills.pay` است و دلیلش اتمیک‌بودن است: اگر پرداخت
    با `create()` (که خودش commit می‌کند) ساخته می‌شد، بینِ دو commit پنجره‌ای
    می‌ماند که تراکنشِ هزینه وجود دارد ولی قبض هنوز «پرداخت‌نشده» است. شکستِ
    commitِ دوم یعنی یک هزینهٔ یتیم در گزارش‌ها — همان شمارشِ دوبلی که کلِ
    تصمیمِ «پرداخت خودش تراکنش بسازد» برای پرهیز از آن گرفته شد.

    `flush` لازم است تا `row.id` پیش از بازگشت مقدار بگیرد (قبض باید آن را
    در `transaction_id` بنشاند).

    همهٔ اعتبارسنجی‌ها از `_prepare` می‌آید، پس هیچ قاعده‌ای دوباره نوشته
    نمی‌شود: یک موتورِ قاعده، یک commit.
    """
    require_feature("transactions", write=True)
    lock_financial_family(db, family_id)
    if allocation_excluded and req.allocations:
        raise AppError("ALLOCATION_EXPENSE_ONLY", "تخصیص سهم دارایی فقط برای هزینهٔ دستی مجاز است.", 422)
    if req.bank_sms or req.sms_id:
        if actor is None:
            raise AppError("FORBIDDEN", "ورود پیامک به هویت دریافت‌کننده نیاز دارد.", 403)
        from app.services.messaging import record_entry
        return record_entry(db, actor, req, transaction_id=transaction_id)
    if entry_source not in _ENTRY_SOURCES:
        raise AppError("INVALID_SOURCE", "منشأ ثبت معتبر نیست.", 422)
    if source_kind is not None:
        entry_source = "system"
    values = _prepare(db, family_id, req)
    prepared_allocations = (
        _normalize_allocations(
            db,
            actor,
            family_id,
            req.allocations,
            tx_type=values["type"],
            amount=values["amount"],
            source_kind=source_kind,
            repeat=values["repeat"],
        )
        if req.allocations is not None
        else None
    )
    if actor is not None:
        _check_payment_account(db, actor, values, req.require_available_balance or values["transfer_fee_method"] is not None)
    row = Transaction(id=transaction_id or uuid.uuid4(), family_id=family_id, source_kind=source_kind,
                      entry_source=entry_source,
                      allocation_excluded=allocation_excluded, **values)
    db.add(row)
    db.flush()
    _sync_transfer_fee(db, row)
    if prepared_allocations:
        _insert_allocations(db, row, prepared_allocations)
    return row


def create_vehicle_service_uncommitted(
    db: Session,
    actor: Member,
    amount: Decimal,
    performed_on: _date,
    account_id: uuid.UUID | None,
    description: str,
    *,
    vehicle_id: uuid.UUID,
    vehicle_title: str,
) -> Transaction:
    """Finance owns the generated expense's origin; the caller commits its unit of work."""
    expense = create_uncommitted(
        db,
        actor.family_id,
        TransactionWrite(
            member_id=str(actor.id),
            type="expense",
            category="transport",
            amount=amount,
            date=performed_on,
            note=description[:200],
            account_id=str(account_id) if account_id else None,
            repeat="none",
        ),
        source_kind="vehicle_service",
    )
    _insert_allocations(db, expense, [dict(asset_kind="vehicle", asset_id=vehicle_id,
                                           asset_title=vehicle_title, amount=expense.amount)])
    return expense


def create(
    db: Session, family_id: uuid.UUID, req: TransactionWrite, *, actor: Member | None = None
) -> Transaction:
    row = create_uncommitted(db, family_id, req, actor=actor, entry_source="manual")
    _commit(db)
    db.refresh(row)
    return row


def update_uncommitted(db: Session, actor: Member, tx_id: uuid.UUID, req: TransactionWrite) -> None:
    """ویرایش: مدیر هر تراکنش خانواده؛ عضو فقط تراکنش خودش، بدون تغییر عضو منتسب."""
    lock_financial_family(db, actor.family_id)
    is_family_admin = is_admin(actor)
    stmt = select(Transaction).where(
        Transaction.id == tx_id, Transaction.family_id == actor.family_id
    )
    if not is_family_admin:
        stmt = stmt.where(Transaction.member_id == actor.id)
    # مالکیت ردیف تا پایان ویرایش ثابت می‌ماند، حتی اگر مدیر هم‌زمان آن را تغییر دهد.
    row = db.execute(stmt.with_for_update()).scalar_one_or_none()
    if row is None:
        raise AppError("NOT_FOUND", "تراکنش یافت نشد.", 404)

    _require_source_access(actor, row)
    _require_no_correction_link(db, row)
    if row.source_kind == "transfer_fee":
        raise AppError("SOURCE_IMMUTABLE", "کارمزد همراه پرداخت مدیریت می‌شود؛ پرداخت اصلی را ویرایش یا حذف کنید.", 422)
    if row.source_kind == "vehicle_service" and req.allocations is not None:
        raise AppError(
            "SOURCE_IMMUTABLE",
            "تخصیص هزینهٔ سرویس خودرو قفل است و از مبلغ هزینه پیروی می‌کند.",
            422,
        )
    if "transfer_fee_method" not in req.model_fields_set and req.type in ("expense", "transfer"):
        req = req.model_copy(update={"transfer_fee_method": row.transfer_fee_method})
    if "payment_method" not in req.model_fields_set and req.type == "expense":
        req = req.model_copy(update={"payment_method": row.payment_method})
    values = _prepare(db, actor.family_id, req, replacing=row)
    if all(values[key] == getattr(row, key) for key in ("amount", "type", "account_id", "to_account_id", "transfer_fee_method")):
        values["transfer_fee_rial"] = row.transfer_fee_rial
    prepared_allocations = None
    if req.allocations is not None:
        if req.allocations and (row.allocation_excluded or req.bank_sms or req.sms_id
                                or (row.allocation_excluded is None and row.id in _legacy_generated(db, actor.family_id))):
            raise AppError("ALLOCATION_EXPENSE_ONLY", "تخصیص سهم دارایی فقط برای هزینهٔ دستی مجاز است.", 422)
        if req.allocations == [] and not _adult_active(actor):
            if has_allocations(db, actor.family_id, row.id):
                raise AppError(
                    "ALLOCATION_FORBIDDEN",
                    "مدیریت تخصیص هزینه فقط برای عضو بزرگسال و فعال مجاز است.",
                    403,
                )
        prepared_allocations = _normalize_allocations(
            db,
            actor,
            actor.family_id,
            req.allocations,
            tx_type=values["type"],
            amount=values["amount"],
            source_kind=row.source_kind,
            repeat=values["repeat"],
        )
    elif row.source_kind != "vehicle_service" and (
        values["amount"] != row.amount
        or values["type"] != row.type
        or (values["repeat"] != row.repeat and values["repeat"] != "none")
    ) and has_allocations(db, actor.family_id, row.id):
        if values["amount"] != row.amount:
            raise AppError(
                "ALLOCATION_REVIEW_REQUIRED",
                "مبلغ تراکنش تغییر کرده است؛ سهم‌های تخصیص دارایی‌ها را بازبینی و دوباره ارسال کنید.",
                422,
            )
        if values["type"] != row.type:
            raise AppError(
                "ALLOCATION_EXPENSE_ONLY",
                "تخصیص فقط برای هزینهٔ دستی مجاز است؛ برای تغییر نوع، تخصیص‌ها را صریحاً پاک کنید.",
                422,
            )
        raise AppError(
            "INVALID_ALLOCATION",
            "تراکنش تکرارشونده نمی‌تواند تخصیص دارایی داشته باشد؛ تخصیص‌ها را صریحاً پاک کنید.",
            422,
        )
    _check_payment_account(db, actor, values, req.require_available_balance or values["transfer_fee_method"] is not None, replacing=row)
    if row.source_kind == "vehicle_service" and (
        any(
            values[key] != getattr(row, key)
            for key in (
                "type",
                "category",
                "date",
                "member_id",
                "repeat",
                "repeat_end",
                "to_account_id",
            )
        )
        or req.repeat_end != row.repeat_end
    ):
        raise AppError(
            "SOURCE_IMMUTABLE", "نوع، دسته، تاریخ، عضو و تکرار هزینهٔ سرویس ثابت‌اند.", 422
        )
    if not is_family_admin and values["member_id"] != actor.id:
        raise AppError("FORBIDDEN", "نمی‌توانید تراکنش خود را به عضو دیگری نسبت دهید.", 403)
    if (row.repeat, row.repeat_end) != (values["repeat"], values["repeat_end"]):
        row.recurring_revision += 1
    old_amount = row.amount
    for key, value in values.items():
        setattr(row, key, value)
    _sync_transfer_fee(db, row)
    if row.source_kind == "vehicle_service":
        db.flush()
        if row.amount != old_amount:
            db.execute(
                sa_update(TransactionAllocation)
                .where(
                    TransactionAllocation.family_id == row.family_id,
                    TransactionAllocation.transaction_id == row.id,
                )
                .values(amount=row.amount)
            )
        db.flush()
    else:
        if prepared_allocations is not None:
            db.execute(
                sa_delete(TransactionAllocation).where(
                    TransactionAllocation.family_id == row.family_id,
                    TransactionAllocation.transaction_id == row.id,
                )
            )
        db.flush()
        if prepared_allocations:
            _insert_allocations(db, row, prepared_allocations)


def update(db: Session, actor: Member, tx_id: uuid.UUID, req: TransactionWrite) -> None:
    update_uncommitted(db, actor, tx_id, req)
    _commit(db)


def delete_uncommitted(db: Session, actor: Member, tx_id: uuid.UUID) -> None:
    """مثل `delete` ولی **بدون commit** — برای فراخوانی که واحدِ کارِ خودش را دارد.

    قاعدهٔ مجوز (مدیر هر تراکنش، عضو فقط تراکنشِ خودش) این‌جاست و `delete`
    خودش از همین عبور می‌کند، تا دو نسخهٔ مجوز وجود نداشته باشد.
    امروز تنها مصرف‌کنندهٔ بیرونی‌اش `services/bills.unpay` است.
    """
    lock_financial_family(db, actor.family_id)
    stmt = select(Transaction).where(
        Transaction.id == tx_id, Transaction.family_id == actor.family_id
    )
    if not is_admin(actor):
        stmt = stmt.where(Transaction.member_id == actor.id)
    row = db.execute(stmt.with_for_update()).scalar_one_or_none()
    if row is None:
        raise AppError("NOT_FOUND", "تراکنش یافت نشد.", 404)
    from app.services.family_savings import check_financial_context
    check_financial_context(db, actor, [row.account_id, row.to_account_id])
    _require_source_access(actor, row)
    _require_no_correction_link(db, row)
    if not _adult_active(actor) and has_allocations(db, actor.family_id, row.id):
        raise AppError("ALLOCATION_FORBIDDEN", "حذف هزینهٔ دارای سهم فقط برای بزرگسال فعال مجاز است.", 403)
    if row.source_kind == "transfer_fee":
        raise AppError("SOURCE_IMMUTABLE", "کارمزد همراه پرداخت مدیریت می‌شود؛ پرداخت اصلی را ویرایش یا حذف کنید.", 422)
    if (
        db.scalar(
            select(Transaction.id)
            .where(
                Transaction.family_id == actor.family_id,
                Transaction.recurring_source_id == row.id,
            )
            .limit(1)
        )
        is not None
    ):
        raise AppError(
            "RECURRING_HISTORY_EXISTS",
            "این تراکنش نوبت تسویه‌شده دارد؛ تکرار را متوقف کنید تا سابقه حفظ شود.",
            409,
        )
    db.delete(row)
    db.flush()


def _sync_transfer_fee(db: Session, parent: Transaction) -> None:
    """One derived fee expense, in the parent's unit of work; never a second commit."""
    fee = db.scalar(select(Transaction).where(
        Transaction.family_id == parent.family_id, Transaction.transfer_fee_for_id == parent.id))
    amount = Decimal(parent.transfer_fee_rial or 0) / 10
    if amount == 0:
        if fee is not None:
            db.delete(fee)
        return
    # This is a stored system tag, distinct from editable display copy.
    tag_name = "کارمزد انتقال"
    db.execute(insert(Subcategory).values(family_id=parent.family_id, category="finance", name=tag_name)
               .on_conflict_do_nothing(index_elements=["family_id", "category", "name"]))
    tag = db.scalar(select(Subcategory.id).where(Subcategory.family_id == parent.family_id,
        Subcategory.category == "finance", Subcategory.name == tag_name))
    if fee is None:
        fee = Transaction(family_id=parent.family_id, transfer_fee_for_id=parent.id, source_kind="transfer_fee",
                          entry_source="system",
                          type="expense", category="finance", repeat="none")
        db.add(fee)
    fee.member_id = parent.member_id
    fee.account_id = parent.account_id
    fee.to_account_id = None
    fee.amount = amount
    fee.date = parent.date
    fee.time = parent.time
    fee.subcategory_id = tag
    fee.note = None


def _require_no_correction_link(db: Session, row: Transaction) -> None:
    if row.source_kind == "wallet_correction":
        raise AppError("SOURCE_IMMUTABLE", "تراکنش اصلاح موجودی بخشی از سابقهٔ اصلاح است؛ اصلاح تازه ثبت کنید.", 422)


def delete(db: Session, actor: Member, tx_id: uuid.UUID) -> None:
    """حذف: مدیر هر تراکنش خانواده؛ عضو فقط تراکنش خودش."""
    delete_uncommitted(db, actor, tx_id)
    _commit(db)


def mark_occurrence(db: Session, actor: Member, tx_id: uuid.UUID, due_date: _date | None) -> None:
    """ثبت رسیدگی توسط صاحب تراکنش یا مدیر، بدون ثبت پرداخت دوباره."""
    if due_date is None:
        raise AppError("INVALID_DATE", "تاریخ سررسید نامعتبر است.", 422)
    row = _recurring_row(db, actor, tx_id)
    if row is not None:
        _require_source_access(actor, row)
    if row is None or row.repeat == "none":
        raise AppError("NOT_FOUND", "تراکنش تکرارشونده یافت نشد.", 404)
    key = due_date.isoformat()
    occ = list(row.handled_occurrences or [])
    if key not in occ:
        occ.append(key)
        row.handled_occurrences = occ  # بازتخصیص لیست تازه تا تغییر JSONB ردیابی شود
        db.commit()


# ── عکس‌های تراکنش ───────────────────────────────────────────
def _check_payment_account(
    db: Session,
    actor: Member,
    values: dict,
    require_balance: bool,
    *,
    replacing: Transaction | None = None,
) -> None:
    from app.db.document_scope import bind_member
    bind_member(db, actor.id)
    from app.services.family_savings import check_financial_context
    check_financial_context(db, actor, [values.get("account_id"), values.get("to_account_id"),
        replacing.account_id if replacing else None, replacing.to_account_id if replacing else None])
    if not is_admin(actor) and values["member_id"] != actor.id:
        raise AppError("FORBIDDEN", "نمی‌توانید تراکنش را به عضو دیگری نسبت دهید.", 403)
    account_id = values["account_id"]
    if account_id is None:
        if (
            require_balance
            and db.scalar(
                select(Account.id)
                .where(
                    Account.family_id == actor.family_id,
                    Account.member_id == actor.id,
                )
                .limit(1)
            )
            is not None
        ):
            raise AppError("ACCOUNT_REQUIRED", "حساب پرداخت یا دریافت را انتخاب کنید.", 422)
        return
    ids = {account_id}
    if replacing is not None:
        ids.update(aid for aid in (replacing.account_id, replacing.to_account_id) if aid is not None)
    if values["to_account_id"] is not None:
        ids.add(values["to_account_id"])
    rows = list(
        db.scalars(
            select(Account)
            .where(
                Account.family_id == actor.family_id,
                Account.id.in_(ids),
            )
            .order_by(Account.id)
            .with_for_update()
        )
    )
    account = next((row for row in rows if row.id == account_id), None)
    owner_id = replacing.member_id if replacing is not None and is_admin(actor) else actor.id
    family_wallet = account is not None and account.ownership_scope == "family"
    if account is None or (not family_wallet and account.member_id != owner_id):
        raise AppError("ACCOUNT_FORBIDDEN", "فقط حساب‌های خودتان قابل انتخاب‌اند.", 403)
    if (not require_balance and not family_wallet) or values["type"] == "income":
        return
    from app.services.wallet_corrections import current_balance, ledger_balance
    ledger = ledger_balance(db, account, excluding=replacing.id if replacing else None)
    balance = current_balance(db, account, ledger)
    if balance < values["amount"] + Decimal(values.get("transfer_fee_rial") or 0) / 10:
        raise AppError("INSUFFICIENT_BALANCE", "موجودی این حساب برای مبلغ واردشده کافی نیست.", 409)


def _recurring_row(db: Session, actor: Member, tx_id: uuid.UUID) -> Transaction:
    lock_financial_family(db, actor.family_id)
    query = select(Transaction).where(
        Transaction.id == tx_id, Transaction.family_id == actor.family_id
    )
    if not is_admin(actor):
        query = query.where(Transaction.member_id == actor.id)
    row = db.scalar(query.with_for_update())
    if row is None:
        raise AppError("NOT_FOUND", "تراکنش تکرارشونده یافت نشد.", 404)
    _require_source_access(actor, row)
    return row


def _schedule_dates(row: Transaction):
    from datetime import timedelta

    import jdatetime

    if row.repeat == "none":
        return
    start = jdatetime.date.fromgregorian(date=row.recurring_start_date or row.date)
    for n in range(0 if row.recurring_start_date else 1, 1201):
        if row.repeat == "weekly":
            due = start.togregorian() + timedelta(days=7 * n)
        else:
            months = start.year * 12 + start.month - 1 + (n if row.repeat == "monthly" else 12 * n)
            year, month = divmod(months, 12)
            month += 1
            if not 1 <= year <= 9377:
                return
            day = start.day
            while True:
                try:
                    due = jdatetime.date(year, month, day).togregorian()
                    break
                except ValueError:
                    day -= 1
                    if day < 1:
                        return
        if row.repeat_end is not None and due > row.repeat_end:
            break
        yield due


def update_recurring(
    db: Session, actor: Member, tx_id: uuid.UUID, req: RecurringUpdate
) -> Transaction:
    row = _recurring_row(db, actor, tx_id)
    if row.repeat == "none" or row.source_kind is not None:
        raise AppError("NOT_FOUND", "تراکنش تکرارشونده یافت نشد.", 404)
    if row.recurring_revision != req.revision:
        raise AppError("RECURRING_CONFLICT", "برنامهٔ تکرار تغییر کرده؛ اطلاعات را تازه کنید.", 409)
    if req.repeat not in _REPEATS or (req.repeat != "none" and req.start_date < today_tehran()):
        raise AppError("INVALID_DATE", "موعد بعدی را از امروز به بعد انتخاب کنید.", 422)
    prepared = _prepare(
        db,
        actor.family_id,
        TransactionWrite(
            member_id=str(row.member_id),
            type=row.type,
            amount=req.amount,
            category=req.category,
            date=req.start_date,
            note=req.note,
            account_id=str(row.account_id) if row.account_id else None,
            to_account_id=str(row.to_account_id) if row.to_account_id else None,
            repeat=req.repeat,
            repeat_end=req.repeat_end,
        ),
    )
    # Only future plan columns change. The first actual transaction and all paid rows stay intact.
    row.recurring_amount = prepared["amount"]
    row.recurring_category = prepared["category"]
    row.recurring_note = prepared["note"] or ""
    row.recurring_start_date = req.start_date
    row.repeat = req.repeat
    row.repeat_end = req.repeat_end if req.repeat != "none" else None
    row.recurring_revision += 1
    db.commit()
    db.refresh(row)
    return row


def settle_occurrence(
    db: Session, actor: Member, tx_id: uuid.UUID, req: OccurrenceSettle
) -> Transaction:
    row = _recurring_row(db, actor, tx_id)
    existing = db.scalar(
        select(Transaction).where(
            Transaction.family_id == actor.family_id,
            Transaction.recurring_source_id == row.id,
            Transaction.recurring_due_date == req.due_date,
        )
    )
    if existing is not None:
        return existing
    if row.recurring_revision != req.revision:
        raise AppError("RECURRING_CONFLICT", "برنامهٔ تکرار تغییر کرده؛ اطلاعات را تازه کنید.", 409)
    pending = (
        day
        for day in _schedule_dates(row)
        if day.isoformat() not in (row.handled_occurrences or [])
    )
    available = (
        req.due_date in pending
        if req.transaction is not None
        else next(pending, None) == req.due_date
    )
    if not available:
        raise AppError(
            "OCCURRENCE_UNAVAILABLE", "این نوبت دیگر قابل تسویه نیست؛ برنامه را تازه کنید.", 409
        )
    source = req.transaction
    if source and source.allocations and (source.bank_sms or source.sms_id):
        raise AppError("ALLOCATION_EXPENSE_ONLY", "تخصیص سهم دارایی فقط برای هزینهٔ دستی مجاز است.", 422)
    if source is not None and (
        source.type != row.type
        or source.repeat != "none"
        or source.date is None
        or source.date > today_tehran()
    ):
        raise AppError("INVALID_OCCURRENCE", "نوع نوبت و تاریخ پرداخت را بررسی کنید.", 422)
    values = _prepare(
        db,
        actor.family_id,
        TransactionWrite(
            member_id=str(row.member_id),
            type=row.type,
            amount=source.amount if source else row.recurring_amount or row.amount,
            category=source.category if source else row.recurring_category or row.category,
            date=source.date if source else today_tehran(),
            time=source.time if source else None,
            payment_method=source.payment_method if source else row.payment_method,
            note=source.note
            if source
            else row.recurring_note
            if row.recurring_note is not None
            else row.note,
            account_id=source.account_id if source else req.account_id,
            to_account_id=source.to_account_id if source else req.to_account_id,
            subcategory_id=source.subcategory_id
            if source
            else (
                str(row.subcategory_id)
                if row.subcategory_id is not None
                and (row.recurring_category or row.category) == row.category
                else None
            ),
            repeat="none",
            transfer_fee_method=source.transfer_fee_method if source else row.transfer_fee_method,
        ),
    )
    prepared_allocations = (
        _normalize_allocations(
            db,
            actor,
            actor.family_id,
            source.allocations,
            tx_type=values["type"],
            amount=values["amount"],
            source_kind=None,
            repeat="none",
        )
        if source is not None and source.allocations is not None
        else None
    )
    _check_payment_account(db, actor, values, True)
    payment = Transaction(
        family_id=actor.family_id,
        recurring_source_id=row.id,
        recurring_due_date=req.due_date,
        entry_source="manual" if source is not None else row.entry_source,
        **values,
    )
    db.add(payment)
    db.flush()
    _sync_transfer_fee(db, payment)
    if prepared_allocations:
        _insert_allocations(db, payment, prepared_allocations)
    row.handled_occurrences = [*(row.handled_occurrences or []), req.due_date.isoformat()]
    _commit(db)
    db.refresh(payment)
    return payment


def photos_for_transaction(
    db: Session, family_id: uuid.UUID, tx_id: uuid.UUID
) -> list[TransactionPhoto]:
    return list(
        db.scalars(
            select(TransactionPhoto)
            .where(
                TransactionPhoto.family_id == family_id,
                TransactionPhoto.transaction_id == tx_id,
            )
            .order_by(TransactionPhoto.created_at)
        )
    )


def _photo_permitted(db: Session, actor: Member, photo: TransactionPhoto) -> bool:
    """مجاز: مدیر، آپلودر، یا سازندهٔ تراکنش همان عکس."""
    transaction = db.execute(
        select(Transaction)
        .where(Transaction.id == photo.transaction_id, Transaction.family_id == actor.family_id)
        .limit(1)
    ).scalar_one_or_none()
    if transaction is None:
        return False
    _require_source_access(actor, transaction)
    return is_admin(actor) or photo.member_id == actor.id or transaction.member_id == actor.id


def add_photo(db: Session, actor: Member, tx_id: uuid.UUID, req: PhotoCreate) -> TransactionPhoto:
    transaction = db.execute(
        select(Transaction)
        .where(Transaction.id == tx_id, Transaction.family_id == actor.family_id)
        .limit(1)
    ).scalar_one_or_none()
    if transaction is None:
        raise AppError("NOT_FOUND", "تراکنش یافت نشد.", 404)
    _require_source_access(actor, transaction)
    if transaction.source_kind == "vehicle_service":
        raise AppError(
            "SOURCE_ATTACHMENT_UNAVAILABLE",
            "رسید سرویس خودرو را از بخش اسناد خانه ثبت و به خودرو وصل کنید.",
            422,
        )
    url = (req.url or "").strip()
    if len(url) < 10 or len(req.url or "") > 500:
        raise AppError("INVALID_URL", "نشانی تصویر نامعتبر است.", 422)
    caption = (req.caption or "").strip()
    if len(caption) > 100:
        raise AppError("INVALID_CAPTION", "توضیح تصویر بیش از حد بلند است.", 422)
    row = TransactionPhoto(
        family_id=actor.family_id,
        transaction_id=tx_id,
        member_id=actor.id,
        url=url,
        caption=caption or None,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


def update_photo_caption(
    db: Session, actor: Member, photo_id: uuid.UUID, caption: str | None
) -> None:
    text = (caption or "").strip()
    if len(text) > 100:
        raise AppError("INVALID_CAPTION", "توضیح تصویر بیش از حد بلند است.", 422)
    photo = db.execute(
        select(TransactionPhoto).where(
            TransactionPhoto.id == photo_id, TransactionPhoto.family_id == actor.family_id
        )
    ).scalar_one_or_none()
    if photo is None or not _photo_permitted(db, actor, photo):
        raise AppError("NOT_FOUND", "تصویر یافت نشد.", 404)
    photo.caption = text or None
    db.commit()


def delete_photo(db: Session, actor: Member, photo_id: uuid.UUID) -> None:
    photo = db.execute(
        select(TransactionPhoto).where(
            TransactionPhoto.id == photo_id, TransactionPhoto.family_id == actor.family_id
        )
    ).scalar_one_or_none()
    if photo is None or not _photo_permitted(db, actor, photo):
        raise AppError("NOT_FOUND", "تصویر یافت نشد.", 404)
    db.delete(photo)
    db.commit()
