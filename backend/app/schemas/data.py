"""قرارداد خروجی اندپوینت‌های خواندن داده (Pydantic v2) — فاز ۶.

اصول (هم‌راستا با schemas/auth.py):
- سازندهٔ صریح `.of(model)` هر فیلد را دستی می‌سازد؛ هرگز ستون ناخواسته‌ای درز نمی‌کند.
- نام فیلدها دقیقاً snake_case ستون‌های دیتابیس‌اند تا با ردیف‌های `mappers.ts`
  فرانت (فاز ۹) مو‌به‌مو بخوانند و نگاشت بدون تغییر بماند.
 - موجودی حساب، مبلغ تراکنش و برنامهٔ تکرار رشتهٔ اعشاری دقیق‌اند؛
   دیگر خروجی‌های قدیمی در مرزهای جداگانهٔ خود باقی می‌مانند.
- تاریخ‌های «فقط-تاریخ» (میلادی) به رشتهٔ 'YYYY-MM-DD' و `created_at` به ISO سریال می‌شوند.
"""

from __future__ import annotations

from datetime import date as _date
from datetime import datetime
from decimal import Decimal
from typing import TYPE_CHECKING, Any

from pydantic import BaseModel, Field, field_serializer, model_validator
from app.schemas.wallet import decimal_text

if TYPE_CHECKING:  # فقط تایپ؛ وابستگی زمان‌اجرا به مدل‌ها ایجاد نمی‌کند
    from app.models.account import Account
    from app.models.category import CategoryBudget, CustomCategory, Subcategory
    from app.models.event import FamilyEvent
    from app.models.holding import Holding
    from app.models.messaging import SmsBridge, SmsMessage, SmsNumber, SmsSender
    from app.models.transaction import Transaction, TransactionPhoto


def _uuid(value: object) -> str:
    """UUID → str (غیر None)."""
    return str(value)


def _uuid_opt(value: object) -> str | None:
    """UUID اختیاری → str یا None."""
    return None if value is None else str(value)


def _isodate(value: _date | None) -> str | None:
    """Date میلادی → 'YYYY-MM-DD' یا None."""
    return value.isoformat() if isinstance(value, _date) else None


# ── حساب‌ها ──────────────────────────────────────────────────
class AccountTransferTargetOut(BaseModel):
    id: str
    family_id: str
    member_id: str
    kind: str

    @classmethod
    def of(cls, account: Account) -> AccountTransferTargetOut:
        return cls(id=str(account.id), family_id=str(account.family_id),
                   member_id=str(account.member_id), kind=account.kind)


class AccountOut(BaseModel):
    id: str
    family_id: str
    member_id: str
    title: str
    kind: str
    bank: str | None
    card_number: str | None
    initial_balance: Decimal
    created_at: datetime
    # رضایت صریح برای تشخیص تراکنش از پیامک — فقط همین حساب.
    sms_enabled: bool = False

    @field_serializer("initial_balance")
    def _ser_initial_balance(self, v: Decimal) -> str:
        return decimal_text(v)

    @classmethod
    def of(cls, a: Account) -> AccountOut:
        return cls(
            id=_uuid(a.id),
            family_id=_uuid(a.family_id),
            member_id=_uuid(a.member_id),
            title=a.title,
            kind=a.kind,
            bank=a.bank,
            card_number=a.card_number,
            initial_balance=a.initial_balance,
            created_at=a.created_at,
            sms_enabled=bool(a.sms_enabled),
        )


# ── تراکنش‌ها (+ عکس‌های تودرتو) ─────────────────────────────
class TransactionPhotoOut(BaseModel):
    """معادل آرایهٔ photos در list_transactions قدیمی: فقط id/url/caption."""

    id: str
    url: str
    caption: str | None

    @classmethod
    def of(cls, p: TransactionPhoto) -> TransactionPhotoOut:
        return cls(id=_uuid(p.id), url=p.url, caption=p.caption)


class RecurringPlanOut(BaseModel):
    amount: Decimal
    category: str
    note: str | None
    start_date: str | None
    revision: int

    @field_serializer("amount")
    def _ser_amount(self, value: Decimal) -> str:
        return decimal_text(value)


class AllocationOut(BaseModel):
    id: str
    asset_kind: str
    asset_id: str
    asset_title: str
    amount: Decimal
    asset_exists: bool

    @field_serializer("amount")
    def _ser_amount(self, value: Decimal) -> str:
        return decimal_text(value)


class TransactionOut(BaseModel):
    id: str
    family_id: str
    member_id: str
    type: str
    amount: Decimal
    category: str
    date: str  # میلادی 'YYYY-MM-DD'
    time: str | None
    note: str | None
    account_id: str | None
    to_account_id: str | None
    account_reference_state: dict[str, str] | None = None
    family_wallet_ids: list[str] | None = None
    subcategory_id: str | None
    repeat: str
    repeat_end: str | None  # میلادی 'YYYY-MM-DD'
    handled_occurrences: list[str]
    photos: list[TransactionPhotoOut]
    created_at: datetime
    source_kind: str | None = None
    entry_source: str = "unknown"
    payment_method: str | None = None
    transfer_fee_method: str | None = None
    transfer_fee_rial: int | None = None
    transfer_fee_for_id: str | None = None
    recurring_plan: RecurringPlanOut | None = None
    recurring_source_id: str | None = None
    recurring_due_date: str | None = None
    allocations: list[AllocationOut] = Field(default_factory=list)
    allocation_excluded: bool = False

    @field_serializer("amount")
    def _ser_amount(self, v: Decimal) -> str:
        return decimal_text(v)

    @classmethod
    def of(cls, t: Transaction, photos: list[TransactionPhoto], *, hidden_accounts: set | None = None,
           family_accounts: set | None = None, allocations: list[AllocationOut] | None = None,
           legacy_excluded: bool = False) -> TransactionOut:
        hidden = hidden_accounts or set()
        return cls(
            id=_uuid(t.id),
            family_id=_uuid(t.family_id),
            member_id=_uuid(t.member_id),
            type=t.type,
            amount=t.amount,
            category=t.category,
            date=t.date.isoformat(),
            time=t.time,
            note=t.note,
            account_id=None if t.account_id in hidden else _uuid_opt(t.account_id),
            to_account_id=None if t.to_account_id in hidden else _uuid_opt(t.to_account_id),
            family_wallet_ids=sorted(str(a) for a in (family_accounts or set()) & {t.account_id, t.to_account_id} - hidden) or None,
            account_reference_state={"source": "restricted" if t.account_id in hidden else "visible" if t.account_id else "none",
                                     "destination": "restricted" if t.to_account_id in hidden else "visible" if t.to_account_id else "none"}
                                    if hidden & {t.account_id, t.to_account_id} else None,
            subcategory_id=_uuid_opt(t.subcategory_id),
            repeat=t.repeat,
            repeat_end=_isodate(t.repeat_end),
            handled_occurrences=list(t.handled_occurrences or []),
            photos=[TransactionPhotoOut.of(p) for p in photos],
            created_at=t.created_at,
            source_kind=t.source_kind,
            entry_source=t.entry_source,
            payment_method=t.payment_method,
            transfer_fee_method=t.transfer_fee_method,
            transfer_fee_rial=t.transfer_fee_rial,
            transfer_fee_for_id=_uuid_opt(t.transfer_fee_for_id),
            recurring_plan=RecurringPlanOut(
                amount=t.recurring_amount if t.recurring_amount is not None else t.amount,
                category=t.recurring_category or t.category,
                note=t.recurring_note if t.recurring_note is not None else t.note,
                start_date=_isodate(t.recurring_start_date),
                revision=t.recurring_revision,
            )
            if t.repeat != "none"
            else None,
            recurring_source_id=_uuid_opt(t.recurring_source_id),
            recurring_due_date=_isodate(t.recurring_due_date),
            allocations=allocations or [],
            allocation_excluded=bool(t.allocation_excluded) or legacy_excluded,
        )


# ── زیردسته‌ها / دسته‌های سفارشی / بودجهٔ دسته‌ها ────────────
class SubcategoryOut(BaseModel):
    id: str
    family_id: str
    category: str
    name: str
    created_at: datetime

    @classmethod
    def of(cls, s: Subcategory) -> SubcategoryOut:
        return cls(
            id=_uuid(s.id),
            family_id=_uuid(s.family_id),
            category=s.category,
            name=s.name,
            created_at=s.created_at,
        )


class CustomCategoryOut(BaseModel):
    id: str
    family_id: str
    type: str
    name: str
    created_at: datetime

    @classmethod
    def of(cls, c: CustomCategory) -> CustomCategoryOut:
        return cls(
            id=_uuid(c.id),
            family_id=_uuid(c.family_id),
            type=c.type,
            name=c.name,
            created_at=c.created_at,
        )


class CategoryBudgetOut(BaseModel):
    id: str
    family_id: str
    category: str
    amount: Decimal
    created_at: datetime

    @field_serializer("amount")
    def _ser_amount(self, v: Decimal) -> float:
        return float(v)

    @classmethod
    def of(cls, b: CategoryBudget) -> CategoryBudgetOut:
        return cls(
            id=_uuid(b.id),
            family_id=_uuid(b.family_id),
            category=b.category,
            amount=b.amount,
            created_at=b.created_at,
        )


# ── پیامک‌های بانکی ──────────────────────────────────────────
class SmsOut(BaseModel):
    id: str
    family_id: str
    member_id: str | None
    raw_text: str
    bank: str | None
    type: str | None
    amount: Decimal | None
    balance: Decimal | None
    date: str | None  # میلادی 'YYYY-MM-DD'
    time: str | None = None
    received_at: datetime | None = None
    transport_id: str | None = None
    parser_version: str | None = None
    transaction_id: str | None = None
    status: str
    created_at: datetime
    sender: str | None = None
    # NULL یعنی «نیازمند بررسی» — پذیرفته شده ولی حسابش قطعی نیست.
    account_id: str | None = None

    @field_serializer("amount", "balance")
    def _ser_money(self, v: Decimal | None) -> float | None:
        return None if v is None else float(v)

    @classmethod
    def of(cls, s: SmsMessage) -> SmsOut:
        return cls(
            id=_uuid(s.id),
            family_id=_uuid(s.family_id),
            member_id=_uuid_opt(s.member_id),
            raw_text=s.raw_text,
            bank=s.bank,
            type=s.type,
            amount=s.amount,
            balance=s.balance,
            date=_isodate(s.date),
            time=s.time,
            received_at=s.received_at,
            transport_id=s.transport_id,
            parser_version=s.parser_version,
            transaction_id=_uuid_opt(s.transaction_id),
            status=s.status,
            created_at=s.created_at,
            sender=s.sender,
            account_id=_uuid_opt(s.account_id),
        )


# ── پل پیامک (get_bridge: فقط token + member_id، یا null) ──
class BridgeOut(BaseModel):
    token: str
    member_id: str

    @classmethod
    def of(cls, b: SmsBridge) -> BridgeOut:
        return cls(token=b.token, member_id=_uuid(b.member_id))


# ── تنظیمات تشخیص پیامک (رضایتِ به‌ازای هر حساب) ────────────
class SmsSenderOut(BaseModel):
    id: str
    account_id: str
    sender: str

    @classmethod
    def of(cls, s: SmsSender) -> SmsSenderOut:
        return cls(id=_uuid(s.id), account_id=_uuid(s.account_id), sender=s.sender)


class SmsNumberOut(BaseModel):
    """شمارهٔ «اضافه». شمارهٔ ثبت‌نام اینجا نیست؛ فرانت آن را از عضو می‌خواند."""

    id: str
    member_id: str
    phone: str
    label: str
    verified: bool
    active: bool

    @classmethod
    def of(cls, n: SmsNumber) -> SmsNumberOut:
        return cls(
            id=_uuid(n.id),
            member_id=_uuid(n.member_id),
            phone=n.phone,
            label=n.label,
            verified=bool(n.verified),
            active=bool(n.active),
        )


# ── عکس کامل تراکنش (خروجی add_tx_photo؛ معادل to_jsonb(row) قدیمی) ──
class PhotoOut(BaseModel):
    """ردیف کامل عکس — خروجی نوشتن add_tx_photo (خواندن نمای کوتاه
    TransactionPhotoOut را دارد). فرانت خروجی را نادیده می‌گیرد، اما قرارداد
    را وفادار به RPC قدیمی (returns json) نگه می‌داریم."""

    id: str
    family_id: str
    transaction_id: str
    member_id: str
    url: str
    caption: str | None
    created_at: datetime

    @classmethod
    def of(cls, p: TransactionPhoto) -> PhotoOut:
        return cls(
            id=_uuid(p.id),
            family_id=_uuid(p.family_id),
            transaction_id=_uuid(p.transaction_id),
            member_id=_uuid(p.member_id),
            url=p.url,
            caption=p.caption,
            created_at=p.created_at,
        )


# ── رویدادهای خانواده ────────────────────────────────────────
class EventOut(BaseModel):
    id: str
    family_id: str
    member_id: str | None
    for_member_id: str | None
    title: str
    date: str  # میلادی 'YYYY-MM-DD'
    note: str | None
    created_at: datetime
    kind: str = "event"
    activity_status: str | None = None
    reminder_enabled: bool = True
    revision: int = 1

    @classmethod
    def of(cls, e: FamilyEvent) -> EventOut:
        return cls(
            id=_uuid(e.id),
            family_id=_uuid(e.family_id),
            member_id=_uuid_opt(e.member_id),
            for_member_id=_uuid_opt(e.for_member_id),
            title=e.title,
            date=e.date.isoformat(),
            note=e.note,
            created_at=e.created_at,
            kind=e.kind or "event",
            activity_status=e.activity_status,
            reminder_enabled=e.reminder_enabled if e.reminder_enabled is not None else True,
            revision=e.revision or 1,
        )


# ═══════════════════════════════════════════════════════════════
# بدنه‌های ورودی نوشتن (فاز ۷)
# ───────────────────────────────────────────────────────────────
# عمداً «سهل‌گیر» (فیلدها Optional با پیش‌فرض None): همهٔ اعتبارسنجی
# تجاری در لایهٔ سرویس با کدهای خطای پایدار (INVALID_TYPE، INVALID_AMOUNT،
# BANK_MISMATCH، …) انجام می‌شود تا نگاشت خطای کلاینت (RPC_ERROR_MAP) بی‌تغییر
# بماند. اگر اینجا اعتبارسنجی سخت بگذاریم، خطاها به‌جای کد دامنه، 422 Pydantic
# می‌شوند و قرارداد می‌شکند. تاریخ‌ها 'YYYY-MM-DD' و مبالغ عدد/رشته → Decimal.
# ═══════════════════════════════════════════════════════════════


class AllocationWrite(BaseModel):
    asset_kind: str | None = None
    asset_id: str | None = None
    amount: Decimal | None = None


class TransactionWrite(BaseModel):
    bank_sms: str | None = Field(default=None, min_length=1, max_length=32000)
    sms_id: str | None = None
    entry_label: str | None = Field(default=None, max_length=30)
    payment_method: str | None = None
    allocations: list[AllocationWrite] | None = None
    """ورودی افزودن/ویرایش تراکنش (هزینه/درآمد/انتقال)."""

    member_id: str | None = None
    type: str | None = None
    amount: Decimal | None = None
    category: str | None = None
    date: _date | None = None
    note: str | None = None
    account_id: str | None = None
    subcategory_id: str | None = None
    time: str | None = None
    to_account_id: str | None = None
    repeat: str = "none"
    repeat_end: _date | None = None
    require_available_balance: bool = False
    transfer_fee_method: str | None = None

    @model_validator(mode="before")
    @classmethod
    def source_is_server_owned(cls, value):
        if isinstance(value, dict) and any(key in value for key in ("source_kind", "entry_source", "transfer_fee_rial", "transfer_fee_for_id")):
            raise ValueError("Transaction source is set by the server.")
        return value


class OccurrenceMark(BaseModel):
    """ثبت رسیدگی به یک سررسید تراکنش تکرارشونده."""

    due_date: _date | None = None


class RecurringUpdate(BaseModel):
    amount: Decimal
    category: str
    note: str | None = None
    start_date: _date
    repeat: str
    repeat_end: _date | None
    revision: int


class OccurrenceSettle(BaseModel):
    due_date: _date
    revision: int
    account_id: str | None = None
    to_account_id: str | None = None
    transaction: TransactionWrite | None = None


class PhotoCreate(BaseModel):
    url: str | None = None
    caption: str | None = None


class CaptionUpdate(BaseModel):
    caption: str | None = None


class AccountCreate(BaseModel):
    member_id: str | None = None
    title: str | None = None
    bank: str | None = None
    card_number: str | None = None
    kind: str = "bank"
    initial_balance: Decimal | None = None


class AccountUpdate(BaseModel):
    """ویرایش حساب: نوع (kind) و مالک تغییرناپذیرند؛ موجودی اینجا منفی هم می‌پذیرد."""

    title: str | None = None
    bank: str | None = None
    card_number: str | None = None
    initial_balance: Decimal | None = None
    confirm_card_change: bool = False


class AccountDelete(BaseModel):
    confirmation: str


class SubcategoryCreate(BaseModel):
    category: str | None = None
    name: str | None = None


class CustomCategoryCreate(BaseModel):
    type: str | None = None
    name: str | None = None


class CategoryBudgetSet(BaseModel):
    category: str | None = None
    amount: Decimal | None = None
    monthly_cap: Decimal | None = None
    expected_amount: Decimal | None = None
    expected_monthly_cap: Decimal | None = None
    expected_budget_total: Decimal | None = None


class SmsItem(BaseModel):
    raw_text: str | None = None
    bank: str | None = None
    type: str | None = None
    amount: Decimal | None = None
    balance: Decimal | None = None
    date: _date | None = None
    time: str | None = None
    sender: str | None = None
    received_at: datetime | None = None
    transport_id: str | None = Field(default=None, max_length=256)


class SmsBatch(BaseModel):
    items: list[SmsItem] = []


class SmsStatusUpdate(BaseModel):
    status: str | None = None


class SmsRecord(BaseModel):
    transaction: TransactionWrite | None = None
    existing_transaction_id: str | None = None


# ── ingest پیامک (فاز ۸): پارس «سمت سرور» ───────────────────
# برخلاف SmsItem/SmsBatch (که فیلدهای «پارس‌شده» را از کلاینت می‌گیرند)، این‌ها فقط
# متن خام را می‌گیرند و سرور خودش پارس می‌کند تا وب و اندروید یک نتیجهٔ یکسان بدهند.
class SmsIngestItem(BaseModel):
    """یک پیامک خام برای پارس سمت‌سرور (خواندن نیتیو اپ یا مسیر دستی آینده)."""

    raw_text: str | None = None
    sender: str | None = None  # فرستنده (اختیاری) — فقط کمکی برای تشخیص بانک
    received_at: datetime | None = None
    transport_id: str | None = Field(default=None, max_length=256)


class SmsIngestBatch(BaseModel):
    items: list[SmsIngestItem] = []


class BridgeIngest(BaseModel):
    """بدنهٔ webhook پل (جایگزین api/sms-webhook.js): {token, text, sender?}.

    احراز با «توکن پل» است، نه نشست کاربر؛ پس token در بدنه می‌آید (استثنای آگاهانه
    نسبت به قاعدهٔ «هویت فقط از Bearer»؛ این یک webhook ماشین-به-ماشین است)."""

    token: str | None = None
    text: str | None = None
    sender: str | None = None
    received_at: datetime | None = None
    transport_id: str | None = Field(default=None, max_length=256)


# ── ورودی‌های تنظیمات تشخیص پیامک ──────────────────────────
class SmsEnabledSet(BaseModel):
    """فعال/غیرفعال‌کردن تشخیص برای «یک» حساب. عمداً بولین صریح است، نه toggle:
    دکمهٔ toggle اگر درخواست دوباره ارسال شود وضعیت را برمی‌گرداند."""

    enabled: bool | None = None


class SmsSenderCreate(BaseModel):
    sender: str | None = None


class SmsNumberCreate(BaseModel):
    phone: str | None = None
    label: str | None = None


class SmsNumberUpdate(BaseModel):
    """خاموش/روشن‌کردن یک شماره بدون حذفش.

    جدا از حذف است چون کاربر ممکن است بخواهد موقتاً شماره‌ای را از مدار خارج
    کند و بعد برگرداند، بی‌آنکه دوباره واردش کند.
    """

    active: bool | None = None


class IngestResult(BaseModel):
    """خروجی bridge-ingest: تعداد پیامک واردشده (۰ یا ۱)."""

    ok: bool
    count: int


# ── آپلود فایل (فاز ۸): dataURL → استوریج خصوصی + URL امضاشده ──
# احراز با نشست Bearer است (نه توکن-در-بدنه مثل توابع سرورلس قبلی)؛ پس بدنه فقط
# خود تصویر را دارد. خروجی همان شکل قبلی {ok, url} است تا نگاشت کلاینت کم‌تغییر بماند.
class UploadIn(BaseModel):
    """بدنهٔ آپلود: تصویر به‌صورت dataURL base64 (png/jpeg/webp)."""

    image: str | None = None


class UploadOut(BaseModel):
    """خروجی آپلود: URL امضاشدهٔ قابل ذخیره در DB و رندر در <img>."""

    ok: bool
    url: str


class EventCreate(BaseModel):
    title: str | None = None
    date: _date | None = None
    note: str | None = None
    member_id: str | None = None
    for_member_id: str | None = None


class FamilySettingsUpdate(BaseModel):
    """فقط budget اعمال می‌شود؛ currency/dark برای سازگاری امضا پذیرفته و
    عمداً نادیده گرفته می‌شوند (واحد پول/تم اکنون شخصی‌اند)."""

    expected_budget: Decimal | None = None
    expected_budget_total: Decimal | None = None

    budget: Decimal | None = None
    currency: str | None = None
    dark: bool | None = None


class MemberProfileUpdate(BaseModel):
    name: str | None = None
    gender: str | None = None
    birth_date: _date | None = None
    # national_id حذف شد (درخواست مالک ۲۰۲۶-۰۹-۰۸): کدملی دیگر جمع‌آوری/ذخیره نمی‌شود.
    avatar_url: str | None = None
    theme: str | None = None


class ThemeUpdate(BaseModel):
    theme: str | None = None


class CurrencyUpdate(BaseModel):
    currency: str | None = None


class RelationUpdate(BaseModel):
    relation: str | None = None


# ── §۷ اعلان‌ها ──────────────────────────────────────────────
#
# دو بخشِ ترجیح عمداً در یک مدل‌اند ولی هر دو اختیاری: UI می‌تواند فقط کلیدِ
# کلی را بزند بی‌آنکه نقشهٔ دامنه‌ها را دوباره بفرستد، و برعکس. `None` یعنی
# «دست نزن»، نه «خالی کن» — بی این تفکیک، خاموش‌کردنِ کلیدِ کلی نقشهٔ
# دامنه‌ها را هم پاک می‌کرد.
class NotificationPrefsUpdate(BaseModel):
    enabled: bool | None = None
    domains: dict[str, bool] | None = None
    # ⚠️ عمداً `Any` و نه `int`: اعتبارسنجیِ عدد در سرویس انجام می‌شود
    # (`_clean_lead`)، نه این‌جا.
    #
    # دلیل: در پایتون `True` یک `int` است. اگر این فیلد `dict[str, int]` بود،
    # سرنوشتِ `{"event": true}` به رفتارِ نسخهٔ pydantic گره می‌خورد — یکی
    # ردش می‌کند و دیگری به `1` تبدیلش می‌کند، یعنی «یک روز پیش‌هنگام»ی که
    # کاربر هرگز نخواسته. با `Any`، تصمیم یک‌جا و قطعی است و به ارتقای
    # کتابخانه حساس نیست.
    lead_days: dict[str, Any] | None = None


class NotificationPrefsOut(BaseModel):
    enabled: bool
    domains: dict[str, bool]
    lead_days: dict[str, int]
    # شناسه‌های نادیده‌گرفته‌شده — همان‌جا برمی‌گردند تا کلاینت با یک
    # درخواست همه‌چیزِ لازم برای مشتق‌سازی را داشته باشد.
    dismissed: list[str]
    opened: list[str] = Field(default_factory=list)


class DismissalCreate(BaseModel):
    key: str


class NotificationOpeningCreate(BaseModel):
    model_config = {"extra": "forbid"}
    key: str = Field(min_length=1, max_length=200)


# ── §۱.۹ قبوض و شارژ ─────────────────────────────────────────
class BillWrite(BaseModel):
    """ورودیِ افزودن/ویرایشِ قبض.

    `state` این‌جا **نیست** و عمدی است: حالتِ قبض فقط از راهِ کنش عوض
    می‌شود (`/bills/{id}/pay` یا `/cancel`)، نه با یک PATCHِ آزاد. وگرنه
    کلاینت می‌توانست قبض را «پرداخت‌شده» کند بی‌آنکه تراکنشی ساخته شود —
    یعنی دقیقاً همان شمارشِ غلطی که کلِ طرح برای پرهیز از آن است.
    """

    kind: str | None = None
    title: str | None = None
    amount: Decimal | None = None
    due_date: _date | None = None
    bill_no: str | None = None
    payment_no: str | None = None
    note: str | None = None


class BillPay(BaseModel):
    """پرداختِ قبض → بستنِ قبض + ساختِ تراکنشِ هزینه.

    `account_id` اختیاری است چون در تراکنش هم اختیاری است (قبض ممکن است
    نقدی پرداخت شده باشد). `date` هم اختیاری: نبودش یعنی «امروز».
    """

    account_id: str | None = None
    date: _date | None = None


class BillOut(BaseModel):
    id: str
    kind: str
    title: str
    amount: Decimal
    due_date: str  # قالب 'YYYY-MM-DD' میلادی — جلالی در کلاینت
    bill_no: str | None
    payment_no: str | None
    state: str
    paid_at: datetime | None
    paid_by_member_id: str | None
    transaction_id: str | None
    note: str | None
    created_by: str | None
    created_at: datetime


# ── §۱.۸ خرید و انبار خانه ───────────────────────────────────
class ShoppingListWrite(BaseModel):
    title: str | None = None


class ShoppingItemWrite(BaseModel):
    """افزودن/ویرایشِ قلمِ لیست.

    `checked` و `bought_at` این‌جا **نیستند** و عمدی است — همان قاعدهٔ
    `BillWrite`: حالت فقط با کنش عوض می‌شود (`/check` و `/complete`)، وگرنه
    کلاینت می‌توانست قلم را «خریده‌شده» بنویسد بی‌آنکه خرجی ثبت شود یا
    موجودیِ انبار بالا برود.
    """

    title: str | None = None
    qty: Decimal | None = None
    unit: str | None = None
    price: Decimal | None = None
    note: str | None = None
    inventory_item_id: str | None = None


class ShoppingItemCheck(BaseModel):
    checked: bool


class ShoppingItemOut(BaseModel):
    id: str
    list_id: str
    title: str
    qty: Decimal
    unit: str | None
    price: Decimal | None
    checked: bool
    bought_at: datetime | None
    bought_by_member_id: str | None
    transaction_id: str | None
    inventory_item_id: str | None
    note: str | None
    created_by: str | None
    created_at: datetime


class ShoppingListOut(BaseModel):
    """لیست به‌همراهِ اقلامِ **نخریده‌اش**.

    اقلامِ خریده‌شده عمداً این‌جا نمی‌آیند: لیستِ خرید جایِ «چه بخریم»
    است و سابقهٔ خرید در خودِ تراکنشِ مالی می‌نشیند. ردیف‌هایشان در
    دیتابیس می‌مانند (پیوندِ `transaction_id`)، فقط از این پاسخ بیرون‌اند.
    """

    id: str
    title: str
    created_by: str | None
    created_at: datetime
    items: list[ShoppingItemOut]


class TripComplete(BaseModel):
    """«خرید انجام شد» — بستنِ اقلامِ تیک‌خوردهٔ یک لیست.

    `account_id` و `date` مثلِ `BillPay` اختیاری‌اند. `create_transaction`
    اجازه می‌دهد سفرِ بی‌خرج هم بسته شود (مثلاً خریدی که کسِ دیگری حساب
    کرده)؛ جمعِ صفر هم خودبه‌خود تراکنشی نمی‌سازد.
    """

    account_id: str | None = None
    date: _date | None = None
    create_transaction: bool = True


class TripResult(BaseModel):
    list: ShoppingListOut
    total: Decimal
    item_count: int
    transaction_id: str | None


class InventoryWrite(BaseModel):
    title: str | None = None
    unit: str | None = None
    quantity: Decimal | None = None
    category: str | None = None
    note: str | None = None


class InventoryAdjust(BaseModel):
    """تغییرِ نسبیِ موجودی (+۱ / −۱).

    نسبی است نه مطلق، چون دو نفر هم‌زمان می‌توانند انبار را دست بزنند و
    «بگذار روی ۳» آخرین‌نویسنده-برنده است، ولی «یکی کم کن» نیست.
    """

    delta: Decimal


class InventoryOut(BaseModel):
    id: str
    title: str
    unit: str | None
    quantity: Decimal
    catalog_id: str | None = None
    category: str | None
    note: str | None
    created_by: str | None
    created_at: datetime
    updated_at: datetime


# ── دارایی‌های بازاری ────────────────────────────────────────
class HoldingCreate(BaseModel):
    """افزودن دارایی — کاربر «مقدار» می‌دهد، نه مبلغ.

    symbol/name/unit از همان ردیف قیمتی می‌آید که کاربر رویش زده، پس کلاینت
    آن‌ها را عیناً پس می‌فرستد؛ سرور دوباره اعتبارسنجی می‌کند.
    """

    kind: str | None = None  # gold | currency | crypto | stock
    symbol: str | None = None
    name: str | None = None
    unit: str | None = None
    quantity: Decimal | None = None


class HoldingUpdate(BaseModel):
    """فقط مقدار ویرایش می‌شود؛ نوع و نماد تغییرناپذیرند.

    اگر کاربر بخواهد دارایی دیگری ثبت کند ردیف تازه می‌سازد — تغییر نماد یعنی
    ردیف دیگر معنای قبلی‌اش را ندارد و تاریخچه‌اش گمراه‌کننده می‌شود.
    """

    quantity: Decimal | None = None


class HoldingOut(BaseModel):
    """یک دارایی به‌همراه ارزش امروزش.

    price/value عمداً «ذخیره‌شده» نیستند؛ هر بار از قیمت روز حساب می‌شوند.
    priced=false یعنی نماد این ردیف در دادهٔ امروز بازار پیدا نشد (حذف/تغییر
    نام در بالادست یا خطای موقت). در آن حالت value صفر است ولی این «صفر» با
    «ارزش صفر» فرق دارد — کلاینت باید به‌جای عدد، هشدار نشان دهد. برای همین
    پرچم صریح داریم و صفر خاموش برنمی‌گردانیم.
    """

    id: str
    family_id: str
    member_id: str
    kind: str
    symbol: str
    name: str
    unit: str
    quantity: Decimal
    created_at: datetime
    price: float  # قیمت واحد در آخرین اسنپ‌شات
    value: float  # quantity × price
    priced: bool  # false = قیمت امروز پیدا نشد

    @field_serializer("quantity")
    def _ser_quantity(self, v: Decimal) -> float:
        return float(v)

    @classmethod
    def of(cls, h: Holding, price: float, priced: bool, unit: str | None = None) -> HoldingOut:
        """unit از قیمت زنده می‌آید و فقط اگر نبود به عکس ذخیره‌شده برمی‌گردیم.

        اگر همیشه واحد ذخیره‌شده را نشان می‌دادیم، تغییر واحد در بالادست
        (مثلاً تومان → ریال) عدد تازه را کنار برچسب کهنه می‌گذاشت — یعنی
        دقیقاً همان دادهٔ بی‌صدا کهنه‌ای که این طراحی برای حذفش ساخته شده.
        """
        return cls(
            id=_uuid(h.id),
            family_id=_uuid(h.family_id),
            member_id=_uuid(h.member_id),
            kind=h.kind,
            symbol=h.symbol,
            name=h.name,
            unit=unit if unit else h.unit,
            quantity=h.quantity,
            created_at=h.created_at,
            price=price,
            value=float(h.quantity) * price if priced else 0.0,
            priced=priced,
        )


class HoldingListOut(BaseModel):
    """فهرست دارایی‌ها + جمع ارزش.

    total فقط ردیف‌های قیمت‌خورده را جمع می‌زند؛ پس اگر نمادی قیمت نداشت،
    جمع کم‌تر از واقعیت است نه غلط. unpriced تعدادشان را می‌گوید تا کلاینت
    بتواند بگوید «۱ مورد قیمت ندارد» به‌جای نمایش جمع گمراه‌کننده.
    """

    items: list[HoldingOut]
    total: float
    unpriced: int
    stale: bool  # true = قیمت‌ها از کش قدیمی آمده‌اند
