"""Finite, host-owned feature access policy shared by API and management."""

import hashlib
import hmac
import json
import re
from datetime import datetime, timezone

AI_ENV_DEFAULTS = {
    "AI_CONNECTION_MODE": "auto", "AI_SMS_MODEL": "deepseek-flash",
    "AI_SMS_TIMEOUT_SECONDS": "25", "AI_MAX_OUTPUT_TOKENS": "1800",
    "AI_REQUESTS_PER_DAY": "0", "AI_FAMILY_REQUESTS_PER_DAY": "0", "AI_MAX_CONCURRENT": "0",
    "DEEPSEEK_API_KEY": "", "AI_SMS_GATEWAY_URL": "", "AI_SMS_GATEWAY_TOKEN": "",
}


def ai_configuration_revision(values: dict[str, str], secret: str) -> str:
    """A keyed acknowledgement of loaded configuration; no values or keys leave the API."""
    if not secret:
        return ""
    projection = {
        key: str(values.get(key, default)).strip() for key, default in AI_ENV_DEFAULTS.items()
    }
    try:
        projection["AI_SMS_TIMEOUT_SECONDS"] = str(float(projection["AI_SMS_TIMEOUT_SECONDS"]))
        for key in (
            "AI_MAX_OUTPUT_TOKENS", "AI_REQUESTS_PER_DAY",
            "AI_FAMILY_REQUESTS_PER_DAY", "AI_MAX_CONCURRENT",
        ):
            projection[key] = str(int(projection[key]))
    except ValueError:
        return ""
    return hmac.new(
        secret.encode(), json.dumps(projection, sort_keys=True).encode(), hashlib.sha256,
    ).hexdigest()

FEATURES = (
    "transactions", "accounts", "budgets", "bills", "calendar", "shopping", "inventory",
    "tasks", "documents", "meals", "equipment", "vehicles", "goals", "activities",
    "children", "pets", "market", "assistant",
)
FEATURE_KEYS = frozenset("feature_" + name for name in FEATURES)
NOTICE_KEYS = frozenset("notice_" + name for name in FEATURES)
BLOCKED_STATES = frozenset({"disabled", "restricted", "premium"})
FEATURE_STATES = BLOCKED_STATES | {"enabled", "read_only"}
RESOURCE_FEATURE = {
    "transactions": "transactions", "photos": "transactions", "accounts": "accounts", "category-budgets": "budgets",
    "bills": "bills", "events": "calendar", "shopping": "shopping", "inventory": "inventory",
    "tasks": "tasks", "documents": "documents", "meals": "meals", "equipment": "equipment",
    "vehicles": "vehicles", "goals": "goals", "activities": "activities", "children": "children",
    "pets": "pets", "holdings": "market", "market": "market", "assistant": "assistant",
}


_TEXT_LIMITS = {"title": 80, "message": 400, "primary": 48, "secondary": 48}
_OPTIONS = {
    "tone": {"info", "warning", "maintenance", "premium"},
    "icon": {"info", "lock", "clock", "star"},
    "destination": {"close", "home", "settings"},
}


def _timestamp(value: str) -> datetime:
    if not isinstance(value, str) or not re.fullmatch(
        r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2}(\.[0-9]{1,6})?)?Z", value
    ):
        raise ValueError("Expected UTC timestamp")
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def parse_notice(raw: str) -> dict:
    """Bounded JSON in the existing string-valued management operation. No URLs or markup."""
    if not isinstance(raw, str) or len(raw) > 2048:
        raise ValueError("Invalid feature notice")
    try:
        notice = json.loads(raw)
    except RecursionError as exc:
        raise ValueError("Invalid feature notice") from exc
    if not isinstance(notice, dict):
        raise ValueError("Invalid feature notice")
    for key, value in notice.items():
        if key in _TEXT_LIMITS:
            valid = (isinstance(value, str) and bool(value.strip()) and len(value) <= _TEXT_LIMITS[key]
                     and not re.search(r"[<>\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069\ud800-\udfff]", value))
        elif key in _OPTIONS:
            valid = isinstance(value, str) and value in _OPTIONS[key]
        elif key in {"show_in_menu", "primary_enabled"}:
            valid = type(value) is bool
        elif key in {"starts_at", "ends_at"}:
            _timestamp(value)
            valid = True
        else:
            valid = False
        if not valid:
            raise ValueError("Invalid feature notice field")
    if "starts_at" in notice and "ends_at" in notice:
        if _timestamp(notice["starts_at"]) >= _timestamp(notice["ends_at"]):
            raise ValueError("Invalid feature notice interval")
    return notice


def feature_access(module: str, flags: dict | None = None, *, now: datetime | None = None) -> dict:
    """Host restriction only. An enabled module still requires normal member and data permissions."""
    if flags is None:
        from app.core.managed_runtime import read_flags

        flags = read_flags()
    state = flags.get("feature_" + module, "enabled")
    notice = parse_notice(flags.get("notice_" + module, "{}"))
    now = now or datetime.now(timezone.utc)
    if ("starts_at" in notice and now < _timestamp(notice["starts_at"])) or (
        "ends_at" in notice and now >= _timestamp(notice["ends_at"])
    ):
        state = "enabled"
    if module == "assistant" and flags.get("assistant_enabled") is False:
        state, notice = "disabled", {}
    return {"feature": module, "state": state, "notice": notice if state != "enabled" else {}}


def feature_state(module: str, flags: dict | None = None) -> str:
    # Older internal readers (offline snapshots, household summaries, assistant)
    # consume the three-state contract. Every blocked reason must suppress reads.
    state = feature_access(module, flags)["state"]
    return "disabled" if state in BLOCKED_STATES else state


def require_feature(module: str, *, write: bool = False, flags: dict | None = None) -> None:
    from app.core.errors import AppError

    access = feature_access(module, flags)
    state = access["state"]
    if state in BLOCKED_STATES or (state == "read_only" and write):
        defaults = {
            "disabled": "این بخش موقتاً توسط مدیر سامانه غیرفعال شده است؛ اطلاعات قبلی حفظ می‌شود.",
            "restricted": "دسترسی به این بخش در حال حاضر محدود است.",
            "premium": "این بخش به دسترسی ویژه نیاز دارد.",
            "read_only": "این بخش موقتاً فقط‌خواندنی است؛ تغییر شما هنوز روی سرور اعمال نشده است.",
        }
        code = "FEATURE_READ_ONLY" if state == "read_only" else "FEATURE_DISABLED"
        raise AppError(code, access["notice"].get("message", defaults[state]), 503, access=access)
