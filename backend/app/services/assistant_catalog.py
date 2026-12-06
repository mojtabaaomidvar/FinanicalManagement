"""Versioned, database-free capability metadata. Model output never names a callable."""
from __future__ import annotations

import hashlib
import json
from dataclasses import asdict, dataclass

CATALOG_VERSION = 1


@dataclass(frozen=True)
class Capability:
    id: str
    feature: str
    route: str
    label: str
    fields: str
    source: str
    related: tuple[str, ...] = ()
    prerequisites: tuple[str, ...] = ("active_membership", "same_family")
    access: str = "existing_service_permissions"
    version: int = 1
    freshness_seconds: int = 300

    def metadata(self):
        metadata = asdict(self)
        metadata["description"] = metadata.pop("source")
        return {**metadata, "operation": "read", "input_schema": {
            "type": "object", "properties": {"terms": {"type": "array", "maxItems": 8}},
            "additionalProperties": False,
        }, "output_fields": self.fields.split(), "handler": self.id,
                "risk": "read_only", "confirmation": False}


# Descriptions are semantic retrieval material, not display copy or permissions.
CAPABILITIES = {
    item.id: item for item in (
        Capability("inventory", "inventory", "inventory",
                   ( # @copy-text assistant.catalog.inventory
                       "انبار خانه"),
                   fields="id title quantity unit category revision",
                   source="موجودی مواد خانه، چه داریم، چه تمام شده؛ حداقل موجودی و نرخ مصرف نامعلوم است"),
        Capability("shopping", "shopping", "shopping",
                   ( # @copy-text assistant.catalog.shopping
                       "خرید خانه"),
                   fields="id title items", related=("inventory", "shopping_history"),
                   source="چه بخریم، خریدهای باز، اقلام نخریده و مقصد لیست خرید"),
        Capability("shopping_history", "shopping", "shopping",
                   ( # @copy-text assistant.catalog.shopping-history
                       "خریدهای قبلی"),
                   fields="id title qty unit bought_at trip_id", related=("inventory", "shopping"),
                   source="سوابق خرید بسته‌شده در نود روز؛ تکرار خرید مشاهده است نه ترجیح یا مصرف قطعی"),
        Capability("meals", "meals", "meals",
                   ( # @copy-text assistant.catalog.meals
                       "غذاهای خانه"),
                   fields="id title ingredients planned revision", related=("inventory", "shopping"),
                   source="صبحونه صبحانه ناهار شام چی بپزیم؛ مواد و مقدار دستور و برنامه غذا"),
        Capability("tasks", "tasks", "tasks",
                   ( # @copy-text assistant.catalog.tasks
                       "کارهای خانه"),
                   fields="id title description due_date completed assignee_id revision",
                   source="کار انجام‌نشده، تمیزکاری آشپزخانه، مسئول و موعد کار خانه"),
        Capability("events", "calendar", "calendar",
                   ( # @copy-text assistant.catalog.events
                       "تقویم خانه"),
                   fields="id title date kind", source="قرار، رویداد، تولد، برنامه این هفته و روزهای آینده"),
        Capability("equipment", "equipment", "equipment",
                   ( # @copy-text assistant.catalog.equipment
                       "وسایل خانه"),
                   fields="id title brand model warranty_until service_due_date services revision",
                   source="سرویس وسیله، تعمیر و نگهداری، ضمانت دستگاه و موعد بعدی"),
        Capability("vehicles", "vehicles", "vehicles",
                   ( # @copy-text assistant.catalog.vehicles
                       "خودروها"),
                   fields="id title brand model odometer insurance_until inspection_until "
                          "service_due_date service_due_odometer services revision",
                   source="ماشین کی سرویس می‌خواد، بیمه، معاینه فنی، روغن و کارکرد"),
        Capability("bills", "bills", "bills",
                   ( # @copy-text assistant.catalog.bills
                       "قبض‌ها"),
                   fields="id title kind amount due_date state paid_at",
                   source="قبض پرداخت‌نشده، هزینه دوره‌ای و موعد پرداخت؛ پرداخت خودکار نیست"),
        Capability("finance", "transactions", "transactions",
                   ( # @copy-text assistant.catalog.finance
                       "ثبت‌های مالی مجاز"),
                   fields="id title type amount initial_balance kind category date note", related=("finance_summary",),
                   source="جزئیات هزینه و درآمد ثبت‌شده خود عضو؛ حساب دیگران وارد مدل نمی‌شود"),
        Capability("finance_summary", "transactions", "reports",
                   ( # @copy-text assistant.catalog.finance-summary
                       "خرج این ماه"),
                   fields="period_start period_end previous_start previous_end expense income count "
                          "previous_expense previous_count categories scope money_unit", related=("bills",),
                   source="این ماه چقدر خرج کردیم، بیشترین دسته هزینه، تغییر نسبت به ماه قبل؛ "
                          "جمع دقیق ماه شمسی از تراکنش‌های قابل مشاهده، بدون مانده یا حساب دیگران"),
        Capability("goals", "goals", "goals",
                   ( # @copy-text assistant.catalog.goals
                       "هدف‌های من"),
                   fields="id title note kind target_date status",
                   source="هدف شخصی و آرزو و پیشرفت و موعد هدف؛ همان دسترسی خدمت هدف‌ها"),
        Capability("activities", "activities", "activities",
                   ( # @copy-text assistant.catalog.activities
                       "برنامه‌های خانوادگی"),
                   fields="id title date location status participant_ids",
                   source="تفریح و فعالیت خانوادگی، برنامه هفته، شرکت‌کنندگان و وضعیت"),
        Capability("children", "children", "children",
                   ( # @copy-text assistant.catalog.children
                       "فرزندان"),
                   fields="child tasks activities birthday",
                   source="برنامه و کارهای فرزند، تولد و اطلاعات مجاز کودک؛ بدون تشخیص پزشکی"),
        Capability("pets", "pets", "pets",
                   ( # @copy-text assistant.catalog.pets
                       "حیوانات خانگی"),
                   fields="pet care_tasks", source="مراقبت حیوان خانگی و کارهای ثبت‌شده؛ بدون تشخیص پزشکی"),
        Capability("documents", "documents", "documents",
                   ( # @copy-text assistant.catalog.documents
                       "اسناد خانه"),
                   fields="id title category expiry_date revision", access="adult_and_document_service",
                   source="موعد و عنوان سند مجاز؛ محتوای فایل، شماره و مسیر ذخیره خوانده نمی‌شود"),
        Capability("holdings", "market", "market",
                   ( # @copy-text assistant.catalog.holdings
                       "دارایی‌های ثبت‌شده"),
                   fields="id name kind quantity unit symbol",
                   source="دارایی مالی مجاز و مقدار ثبت‌شده؛ بدون توصیه سرمایه‌گذاری"),
        Capability("market", "market", "market",
                   ( # @copy-text assistant.catalog.market
                       "اطلاعات ذخیره‌شدهٔ بازار"),
                   fields="symbol name price unit cached_at stale",
                   source="قیمت ذخیره‌شده بازار همراه زمان و کهنگی؛ قیمت تازه دریافت نمی‌شود"),
    )
}


@dataclass(frozen=True)
class Tool:
    id: str
    feature: str
    capability: str
    required: tuple[str, ...]
    optional: tuple[str, ...]
    version: int = 1

    def metadata(self):
        properties = {
            "title": {"type": "string", "minLength": 1, "maxLength": 120},
            "list_id": {"type": "string", "format": "uuid"},
            "qty": {"type": "number", "minimum": 0.01, "maximum": 99999999},
            "unit": {"type": ["string", "null"], "maxLength": 20},
            "due_date": {"type": ["string", "null"], "format": "date"},
            "assignee_id": {"type": ["string", "null"], "format": "uuid"},
            "meal_type": {"type": "string", "enum": ["breakfast", "lunch", "dinner"]},
        }
        return {**asdict(self), "operation": "prepare_then_confirm", "handler": self.id,
                "input_schema": {"type": "object", "required": self.required,
                                 "properties": {key: properties[key] for key in (*self.required, *self.optional)},
                                 "additionalProperties": False},
                "output_schema": {"type": "object", "required": ["operation_id", "kind", "summary", "review_token", "expires_in"],
                                  "properties": {"operation_id": {"type": "string", "format": "uuid"},
                                      "kind": {"const": self.id}, "summary": {"type": "object"},
                                      "review_token": {"type": "string"}, "expires_in": {"const": 900}}},
                "risk": "household_write", "confirmation": True,
                "freshness": "current_permissions_and_signed_evidence", "receipt": True,
                "idempotency": "report_action_operation_id", "supports_undo": False}


TOOLS = {item.id: item for item in (
    Tool("shopping_list", "shopping", "shopping", ("title",), ()),
    Tool("shopping_item", "shopping", "shopping", ("list_id", "qty"), ("unit",)),
    Tool("task", "tasks", "tasks", (), ("due_date", "assignee_id")),
    Tool("meal_entry", "meals", "meals", ("due_date", "meal_type"), ()),
)}


def revision():
    value = [item.metadata() for item in CAPABILITIES.values()]
    value += [item.metadata() for item in TOOLS.values()]
    return hashlib.sha256(json.dumps(value, sort_keys=True).encode()).hexdigest()[:16]
