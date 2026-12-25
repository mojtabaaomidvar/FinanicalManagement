"""Explicit family savings, one existing money ledger and one commit per command."""
from __future__ import annotations

import hashlib
import json
import uuid
from decimal import Decimal

from cryptography.exceptions import InvalidTag
from sqlalchemy import delete, func, select, text
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.errors import AppError
from app.core.feature_policy import feature_state, require_feature
from app.db.document_scope import bind_member
from app.db.financial_lock import lock_financial_family
from app.models.account import Account
from app.models.family import Member
from app.models.family_savings import (
    FamilySavingsGoal as Goal, FamilySavingsMember as Participant, FamilySavingsAccount as Selection,
    FamilySavingsTransfer as Link, FamilySavingsTransferSide as Side,
    FamilyWalletAccess as Access, FamilySavingsOperation as Operation,
)
from app.models.transaction import Transaction
from app.schemas.wallet import decimal_text
from app.services.common import is_admin
from app.services.encrypted_payload import cipher_from_key, decrypt_payload, encrypt_payload

_PREFIX = b"KYSAVE1"


def active(actor):
    if actor.status != "active" or actor.membership_state != "active":
        raise AppError("MEMBERSHIP_INACTIVE", "عضویت فعال لازم است.", 403)


def scope(db, actor, *, write=False, module="goals"):
    require_feature(module, write=write)
    bind_member(db, actor.id)
    lock_financial_family(db, actor.family_id)
    # Reload after the family lock; an authenticated session is not a cached ACL.
    current = db.scalar(select(Member).where(Member.id == actor.id).execution_options(populate_existing=True))
    if current is None:
        raise AppError("SESSION_EXPIRED", "نشست منقضی شده است.", 401)
    active(current)


def allowed_goal(db, gid, manage=False):
    return bool(db.scalar(text("SELECT public.savings_goal_access(:g,:m)"), {"g": gid, "m": manage}))


def allowed_wallet(db, aid, manage=False):
    return bool(db.scalar(text("SELECT public.savings_wallet_access(:a,:m)"), {"a": aid, "m": manage}))


def hidden_wallets(db):
    return set(db.scalars(text("SELECT public.savings_hidden_wallets()")))


def visible_wallet_ids(db):
    return set(db.scalars(select(Account.id).where(Account.ownership_scope == "family")))


def _goal(db, actor, gid, *, manage=False, revision=None, open_only=False):
    query = select(Goal).where(Goal.id == gid, Goal.family_id == actor.family_id).execution_options(populate_existing=True)
    if manage:
        query = query.with_for_update()
    row = db.scalar(query)
    if row is None or not allowed_goal(db, gid, manage):
        raise AppError("NOT_FOUND", "هدف یافت نشد.", 404)
    if revision is not None and revision != row.revision:
        raise AppError("SAVINGS_CONFLICT", "اطلاعات هدف تغییر کرده است؛ دوباره بررسی کنید.", 409)
    if open_only and row.status != "active":
        raise AppError("SAVINGS_ARCHIVED", "هدف آرشیو شده است.", 409)
    return row


def _cipher():
    try:
        return cipher_from_key(settings.document_encryption_key)
    except ValueError:
        raise AppError("SAVINGS_UNAVAILABLE", "پس‌انداز خانوادگی اکنون در دسترس نیست.", 503) from None


def _aad(row):
    return f"khaneyar-savings-v1:{row.family_id}:{row.id}:content".encode("ascii")


def _seal(row, title, note):
    title = title.strip()
    if not title:
        raise AppError("INVALID_TITLE", "عنوان هدف را وارد کنید.", 422)
    row.encrypted_content = encrypt_payload(_cipher(), json.dumps(
        {"title": title, "note": (note or "").strip() or None}, ensure_ascii=False).encode(), prefix=_PREFIX, aad=_aad(row))


def _content(row):
    try:
        return json.loads(decrypt_payload(_cipher(), row.encrypted_content, prefix=_PREFIX, aad=_aad(row)))
    except (InvalidTag, ValueError, UnicodeError, TypeError):
        raise AppError("SAVINGS_UNAVAILABLE", "پس‌انداز خانوادگی اکنون در دسترس نیست.", 503) from None


def _wallet(db, actor, aid, *, manage=False):
    row = db.scalar(select(Account).where(Account.id == aid, Account.family_id == actor.family_id,
                    Account.ownership_scope == "family").with_for_update().execution_options(populate_existing=True))
    if row is None or not allowed_wallet(db, aid, manage):
        raise AppError("NOT_FOUND", "کیف خانوادگی یافت نشد.", 404)
    return row


def _out(db, actor, row):
    content = _content(row)
    manager = allowed_goal(db, row.id, True)
    available = all(feature_state(k) != "disabled" for k in ("accounts", "transactions"))
    progress = db.scalar(text("SELECT public.savings_total(:g,false)"), {"g": row.id}) if available else None
    mine = db.scalar(text("SELECT public.savings_total(:g,true)"), {"g": row.id}) if available else None
    wallet = db.get(Account, row.wallet_account_id) if row.wallet_account_id and available else None
    if row.wallet_account_id and wallet is None:
        progress = mine = None
    registrations = list(db.scalars(select(Selection).where(Selection.goal_id == row.id, Selection.member_id == actor.id))) if available else []
    participants = []
    if manager:
        participants = [{"member_id": str(p.member_id), "active": p.active} for p in db.scalars(
            select(Participant).where(Participant.goal_id == row.id))]
    return {"id": str(row.id), "title": content["title"], "note": content.get("note") if manager else None,
            "funding_mode": row.funding_mode, "target_amount": decimal_text(row.target_amount),
            "target_date": row.target_date.isoformat() if row.target_date else None, "status": row.status,
            "revision": row.revision, "can_manage": manager, "created_by_member_id": str(row.created_by_member_id),
            "wallet_account_id": str(row.wallet_account_id) if wallet else None,
            "wallet_revision": wallet.balance_revision if wallet else None,
            "progress_status": "ok" if progress is not None else "unavailable",
            "progress": decimal_text(progress) if progress is not None else None,
            "my_contribution": decimal_text(mine) if mine is not None else None,
            "remaining": decimal_text(max(row.target_amount-progress, Decimal(0))) if progress is not None else None,
            "surplus": decimal_text(max(progress-row.target_amount, Decimal(0))) if progress is not None else None,
            "participants": participants,
            "my_accounts": [{"account_id": str(a.account_id), "active": a.active} for a in registrations]}


def list_goals(db, actor):
    scope(db, actor)
    rows = list(db.scalars(select(Goal).where(Goal.family_id == actor.family_id).order_by(Goal.created_at, Goal.id)))
    return {"goals": [_out(db, actor, row) for row in rows], "can_create": feature_state("goals") == "enabled"}


def get_goal(db, actor, gid):
    scope(db, actor)
    return _out(db, actor, _goal(db, actor, gid))


def _receipt(db, actor, op, *, replay=False):
    if op.actor_id != actor.id or op.state != "saved":
        raise AppError("NOT_FOUND", "رسید یافت نشد.", 404)
    if op.goal_id:
        exists = db.scalar(select(Goal.id).where(Goal.id == op.goal_id))
        if exists is None:
            # A hidden extant goal must not be mistaken for a deleted resource.
            if db.scalar(text("SELECT EXISTS(SELECT 1 FROM public.savings_receipt_goal(:g))"), {"g": op.goal_id}):
                raise AppError("NOT_FOUND", "رسید یافت نشد.", 404)
        elif not allowed_goal(db, op.goal_id):
            raise AppError("NOT_FOUND", "رسید یافت نشد.", 404)
    for aid in op.account_ids:
        if not allowed_wallet(db, uuid.UUID(aid)):
            raise AppError("NOT_FOUND", "رسید یافت نشد.", 404)
    return {"operation_id": str(op.operation_id), "family_id": str(op.family_id), "actor_id": str(op.actor_id),
            "kind": op.kind, "status": "saved",
            **op.result, "replayed": replay}


def _start(db, actor, kind, body, *, target=None, resource=None, gid=None, accounts=()):
    payload = body.model_dump(mode="json", exclude={"operation_id"})
    # Preserve receipts created before transaction shares were introduced.
    transaction = payload.get("transaction")
    if isinstance(transaction, dict) and transaction.get("allocations") is None:
        transaction.pop("allocations", None)
    fingerprint = hashlib.sha256(json.dumps({"kind": kind, "target": str(target) if target else None,
        "goal": str(gid) if gid and kind in {"member", "account", "link", "unlink"} else None,
        "body": payload}, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
    existing = db.get(Operation, (actor.family_id, body.operation_id))
    if existing is not None:
        if existing.actor_id != actor.id or existing.request_hash != fingerprint:
            raise AppError("OPERATION_CONFLICT", "شناسهٔ عملیات برای درخواست دیگری استفاده شده است.", 409)
        return existing, _receipt(db, actor, existing, replay=True)
    op = Operation(family_id=actor.family_id, operation_id=body.operation_id, actor_id=actor.id,
                   kind=kind, request_hash=fingerprint, resource_id=resource or target or uuid.uuid4(),
                   goal_id=gid, account_ids=[str(a) for a in accounts], state="prepared", result={})
    db.add(op)
    db.flush()
    db.execute(text("SELECT set_config('app.savings_operation_id',:o,true)"), {"o": str(body.operation_id)})
    return op, None


def _finish(db, actor, op, **result):
    # Persist effects while their operation is still prepared. ORM flush ordering
    # must not turn the receipt into saved before link/financial guards run.
    db.flush()
    op.result = {"entity_id": str(op.resource_id), **result}
    op.state = "saved"
    db.flush()
    db.commit()
    db.refresh(op)
    return _receipt(db, actor, op)


def receipt(db, actor, oid):
    bind_member(db, actor.id)
    lock_financial_family(db, actor.family_id)
    active(actor)
    op = db.get(Operation, (actor.family_id, oid))
    if op is None:
        raise AppError("NOT_FOUND", "رسید یافت نشد.", 404)
    require_feature("transactions" if op.kind.endswith("transaction") else "accounts" if op.kind == "wallet_access" else "goals")
    return _receipt(db, actor, op, replay=True)


def create_goal(db, actor, body):
    scope(db, actor, write=True)
    gid, aid = uuid.uuid4(), uuid.uuid4() if body.funding_mode == "family_wallet" else None
    if aid:
        require_feature("accounts", write=True)
    op, previous = _start(db, actor, "create_goal", body, resource=gid, gid=gid, accounts=[aid] if aid else [])
    if previous:
        return previous
    if aid:
        wallet = Account(id=aid, family_id=actor.family_id, member_id=None, ownership_scope="family",
                         created_by_member_id=actor.id, title="کیف خانوادگی", kind="wallet", initial_balance=Decimal(0))
        db.add(wallet)
        db.flush()
    row = Goal(id=gid, family_id=actor.family_id, created_by_member_id=actor.id, funding_mode=body.funding_mode,
               target_amount=body.target_amount, target_date=body.target_date, wallet_account_id=aid)
    _seal(row, body.title, body.note)
    db.add(row)
    db.flush()
    return _finish(db, actor, op, goal_id=str(gid), wallet_account_id=str(aid) if aid else None)


def edit_goal(db, actor, gid, body):
    scope(db, actor, write=True)
    row = _goal(db, actor, gid, manage=True)
    op, previous = _start(db, actor, "edit_goal", body, target=gid, gid=gid)
    if previous:
        return previous
    _goal(db, actor, gid, manage=True, revision=body.base_revision)
    _seal(row, body.title, body.note)
    row.target_amount, row.target_date = body.target_amount, body.target_date
    return _finish(db, actor, op, goal_id=str(gid))


def set_state(db, actor, gid, body, action):
    scope(db, actor, write=True)
    op, previous = _start(db, actor, action, body, target=gid, gid=gid)
    if previous:
        return previous
    row = _goal(db, actor, gid, manage=True, revision=body.base_revision)
    if action == "delete_goal":
        db.delete(row)
    else:
        row.status = "archived" if action == "archive" else "active"
    return _finish(db, actor, op, goal_id=str(gid))


def participant(db, actor, gid, mid, body, enabled):
    scope(db, actor, write=True)
    row = _goal(db, actor, gid, manage=True)
    target = db.get(Member, mid)
    if target is None or target.family_id != actor.family_id or target.membership_state != "active" or target.status != "active":
        raise AppError("NOT_FOUND", "عضو فعال یافت نشد.", 404)
    op, previous = _start(db, actor, "member", body, target=mid, resource=gid, gid=gid)
    # The enabled flag belongs to the HTTP method and must be part of idempotency.
    if previous:
        if previous.get("active") is not enabled:
            raise AppError("OPERATION_CONFLICT", "عملیات متفاوت است.", 409)
        return previous
    _goal(db, actor, gid, manage=True, revision=body.base_revision, open_only=enabled)
    item = db.get(Participant, (gid, mid))
    if item is None:
        item = Participant(goal_id=gid, member_id=mid, family_id=actor.family_id, active=enabled)
        db.add(item)
    else:
        item.active = enabled
    if row.wallet_account_id:
        access = db.get(Access, (row.wallet_account_id, mid))
        if access is None:
            db.add(Access(account_id=row.wallet_account_id, member_id=mid, family_id=actor.family_id, active=enabled))
        else:
            access.active = enabled
    row.revision += 1
    return _finish(db, actor, op, goal_id=str(gid), active=enabled)


def select_account(db, actor, gid, aid, body):
    scope(db, actor, write=True)
    require_feature("accounts")
    row = _goal(db, actor, gid, open_only=True)
    if row.funding_mode != "personal_accounts":
        raise AppError("SAVINGS_MODE", "این هدف از کیف خانوادگی استفاده می‌کند.", 422)
    account = db.scalar(select(Account).where(Account.id == aid, Account.family_id == actor.family_id,
                      Account.member_id == actor.id, Account.ownership_scope == "member"))
    if account is None:
        raise AppError("NOT_FOUND", "حساب شخصی یافت نشد.", 404)
    op, previous = _start(db, actor, "account", body, target=aid, resource=gid, gid=gid)
    if previous:
        return previous
    _goal(db, actor, gid, revision=body.base_revision)
    item = db.get(Selection, (gid, aid))
    if item is None:
        db.add(Selection(goal_id=gid, account_id=aid, member_id=actor.id, family_id=actor.family_id, active=body.active))
    else:
        item.active = body.active
    # A constrained helper advances the goal version without granting metadata edits.
    db.flush()
    db.execute(text("SELECT public.savings_touch_goal(:g)"), {"g": gid})
    return _finish(db, actor, op, goal_id=str(gid))


def transaction_fingerprint(row):
    fields = {name: str(getattr(row, name)) for name in
              ("id", "type", "amount", "date", "account_id", "to_account_id", "member_id", "source_kind", "repeat")}
    return hashlib.sha256(json.dumps(fields, sort_keys=True).encode()).hexdigest()


def eligible(db, actor, gid):
    scope(db, actor)
    require_feature("transactions")
    require_feature("accounts")
    _goal(db, actor, gid, open_only=True)
    rows = db.scalars(select(Transaction).where(Transaction.family_id == actor.family_id,
                     func.public.savings_can_link(gid, Transaction.id)).order_by(Transaction.date.desc(), Transaction.id).limit(100))
    return [{"id": str(t.id), "amount": decimal_text(t.amount), "date": t.date.isoformat(),
             "transaction_fingerprint": transaction_fingerprint(t)} for t in rows]


def link_transfer(db, actor, gid, tid, body, *, unlink=False):
    scope(db, actor, write=True)
    require_feature("transactions")
    require_feature("accounts")
    _goal(db, actor, gid, open_only=not unlink)
    op, previous = _start(db, actor, "unlink" if unlink else "link", body, target=tid, resource=tid, gid=gid)
    if previous:
        return previous
    _goal(db, actor, gid, revision=body.base_revision)
    tx = db.scalar(select(Transaction).where(Transaction.id == tid, Transaction.family_id == actor.family_id).with_for_update())
    if tx is None or (tx.member_id != actor.id and not is_admin(actor)):
        raise AppError("NOT_FOUND", "انتقال یافت نشد.", 404)
    if unlink:
        link = db.scalar(select(Link).where(Link.transaction_id == tid, Link.goal_id == gid))
        if link is None:
            raise AppError("NOT_FOUND", "پیوند یافت نشد.", 404)
        db.delete(link)
    else:
        if body.transaction_fingerprint != transaction_fingerprint(tx):
            raise AppError("SAVINGS_CONFLICT", "انتقال تغییر کرده است؛ دوباره بررسی کنید.", 409)
        if db.get(Link, tid) is not None:
            raise AppError("SAVINGS_LINK_EXISTS", "انتقال قبلاً به یک هدف پیوند خورده است.", 409)
        if not db.scalar(text("SELECT public.savings_can_link(:g,:t)"), {"g": gid, "t": tid}):
            raise AppError("SAVINGS_ACCOUNT_REQUIRED", "حساب مشارکت را انتخاب کنید.", 422)
        db.add(Link(transaction_id=tid, goal_id=gid, family_id=actor.family_id,
                    created_by_member_id=actor.id, structure_hash="pending"))
    return _finish(db, actor, op, goal_id=str(gid), transaction_id=str(tid))


def transfers(db, actor, gid, *, management=False):
    scope(db, actor)
    require_feature("transactions")
    require_feature("accounts")
    row = _goal(db, actor, gid, manage=management)
    if row.funding_mode == "personal_accounts":
        statement = select(Side, Transaction).join(Transaction, Transaction.id == Side.transaction_id).where(Side.goal_id == gid)
        if not management:
            statement = statement.where(Side.member_id == actor.id)
        return [{"transaction_id": str(t.id), "member_id": str(s.member_id), "direction": s.direction,
                 "amount": decimal_text(t.amount), "date": t.date.isoformat()} for s, t in db.execute(
                     statement.order_by(Transaction.date.desc(), Transaction.id).limit(200))]
    statement = select(Transaction).where(Transaction.family_id == actor.family_id,
                (Transaction.account_id == row.wallet_account_id) | (Transaction.to_account_id == row.wallet_account_id))
    if not management:
        statement = statement.where(Transaction.member_id == actor.id)
    return [{"transaction_id": str(t.id), "member_id": str(t.member_id), "direction":
             "credit" if t.to_account_id == row.wallet_account_id or t.type == "income" else "debit",
             "amount": decimal_text(t.amount), "date": t.date.isoformat()} for t in db.scalars(
                 statement.order_by(Transaction.date.desc(), Transaction.id).limit(200))]


def list_wallets(db, actor):
    scope(db, actor, module="accounts")
    rows = db.scalars(select(Account).where(Account.family_id == actor.family_id, Account.ownership_scope == "family")
                      .order_by(Account.created_at, Account.id))
    result = []
    for a in rows:
        gid = db.scalar(select(Goal.id).where(Goal.wallet_account_id == a.id)) if feature_state("goals") != "disabled" else None
        balance = db.scalar(text("SELECT public.wallet_ledger_balance(:a,NULL)"), {"a": a.id}) if feature_state("transactions") != "disabled" else None
        result.append({"id": str(a.id), "title": a.title, "ownership_scope": "family", "kind": "wallet",
                       "balance": decimal_text(balance) if balance is not None else None, "revision": a.balance_revision,
                       "goal_id": str(gid) if gid else None, "can_manage": allowed_wallet(db, a.id, True), "archived": a.archived})
    return result


def check_financial_context(db, actor, account_ids):
    bind_member(db, actor.id)
    ids = {a for a in account_ids if a is not None}
    if not ids:
        return
    if ids & hidden_wallets(db):
        raise AppError("ACCOUNT_FORBIDDEN", "حساب مجاز نیست.", 403)
    family_ids = list(db.scalars(select(Account.id).where(Account.id.in_(ids), Account.ownership_scope == "family")))
    if family_ids and not db.scalar(text("SELECT public.savings_operation()")):
        raise AppError("SAVINGS_REVIEW_REQUIRED", "کیف خانوادگی به تأیید و رسید اختصاصی نیاز دارد.", 422)
    for aid in family_ids:
        if not allowed_wallet(db, aid):
            raise AppError("ACCOUNT_FORBIDDEN", "حساب مجاز نیست.", 403)


def create_transfer(db, actor, gid, body):
    from app.services import transactions
    scope(db, actor, write=True)
    require_feature("accounts")
    require_feature("transactions", write=True)
    row = _goal(db, actor, gid, open_only=True)
    if row.funding_mode != "personal_accounts":
        raise AppError("SAVINGS_MODE", "برای این هدف کیف خانوادگی را انتخاب کنید.", 422)
    tid = uuid.uuid4()
    op, previous = _start(db, actor, "create_transaction", body, target=gid, resource=tid, gid=gid)
    if previous:
        return previous
    _goal(db, actor, gid, revision=body.base_revision)
    values = body.transaction.model_copy(update={"member_id": str(actor.id)})
    if values.type != "transfer":
        raise AppError("INVALID_TRANSFER", "مشارکت شخصی به انتقال واقعی نیاز دارد.", 422)
    if values.repeat != "none":
        raise AppError("SAVINGS_ONE_OFF", "مشارکت به انتقال بدون تکرار نیاز دارد.", 422)
    ids = [uuid.UUID(v) for v in (values.account_id, values.to_account_id) if v]
    if db.scalar(select(Account.id).where(Account.id.in_(ids), Account.ownership_scope == "family").limit(1)):
        raise AppError("SAVINGS_MODE", "حساب شخصی را انتخاب کنید.", 422)
    saved = transactions.create_uncommitted(db, actor.family_id, values, actor=actor, transaction_id=tid, entry_source="system")
    if not db.scalar(text("SELECT public.savings_can_link(:g,:t)"), {"g": gid, "t": saved.id}):
        raise AppError("SAVINGS_ACCOUNT_REQUIRED", "حساب مشارکت را انتخاب کنید.", 422)
    db.add(Link(transaction_id=tid, goal_id=gid, family_id=actor.family_id,
                created_by_member_id=actor.id, structure_hash="pending"))
    return _finish(db, actor, op, goal_id=str(gid), transaction_id=str(tid))


def wallet_write(db, actor, aid, body):
    from app.services import transactions
    scope(db, actor, module="accounts")
    require_feature("transactions", write=True)
    wallet = _wallet(db, actor, aid)
    existing = db.get(Operation, (actor.family_id, body.operation_id))
    if existing is not None:
        _, previous = _start(db, actor, body.action + "_transaction", body, target=aid,
                             gid=existing.goal_id, resource=existing.resource_id, accounts=existing.account_ids)
        return previous
    current = None
    if body.action != "create":
        if body.transaction_id is None:
            raise AppError("INVALID_TRANSACTION", "شناسهٔ تراکنش لازم است.", 422)
        current = db.scalar(select(Transaction).where(Transaction.id == body.transaction_id,
                    Transaction.family_id == actor.family_id).with_for_update())
        if current is None or aid not in (current.account_id, current.to_account_id):
            raise AppError("NOT_FOUND", "تراکنش کیف یافت نشد.", 404)
    elif body.transaction_id is not None:
        raise AppError("INVALID_TRANSACTION", "شناسهٔ تراکنش از سرور می‌آید.", 422)
    if body.action != "delete" and body.transaction is None:
        raise AppError("INVALID_TRANSACTION", "اطلاعات تراکنش لازم است.", 422)
    values = None
    ids = {aid}
    if current:
        ids.update(x for x in (current.account_id, current.to_account_id) if x)
    if body.transaction is not None:
        if body.transaction.repeat != "none":
            raise AppError("SAVINGS_ONE_OFF", "پرداخت کیف خانوادگی در این نسخه بدون تکرار است.", 422)
        if body.action == "create" and body.transaction.member_id not in (None, str(actor.id)):
            raise AppError("FORBIDDEN", "عامل پرداخت باید عضو جاری باشد.", 403)
        values = body.transaction.model_copy(update={"member_id": str(current.member_id if current else actor.id)})
        for value in (values.account_id, values.to_account_id):
            if value:
                try:
                    ids.add(uuid.UUID(value))
                except ValueError:
                    raise AppError("INVALID_ACCOUNT_ID", "حساب نامعتبر است.", 422) from None
        if aid not in {uuid.UUID(v) for v in (values.account_id, values.to_account_id) if v}:
            raise AppError("SAVINGS_WALLET_REQUIRED", "کیف انتخاب‌شده باید در تراکنش باشد.", 422)
    families = list(db.scalars(select(Account.id).where(Account.id.in_(ids), Account.family_id == actor.family_id,
                         Account.ownership_scope == "family")))
    for key in families:
        _wallet(db, actor, key)
    gid = db.scalar(select(Goal.id).where(Goal.wallet_account_id == aid))
    tid = current.id if current else uuid.uuid4()
    op, previous = _start(db, actor, body.action + "_transaction", body, target=aid, resource=tid,
                           gid=gid, accounts=families)
    if previous:
        return previous
    if wallet.balance_revision != body.base_revision:
        raise AppError("SAVINGS_CONFLICT", "ماندهٔ کیف تغییر کرده است؛ دوباره بررسی کنید.", 409)
    if body.action == "create":
        transactions.create_uncommitted(db, actor.family_id, values, actor=actor, transaction_id=tid, entry_source="system")
    elif body.action == "update":
        transactions.update_uncommitted(db, actor, tid, values)
    else:
        transactions.delete_uncommitted(db, actor, tid)
    return _finish(db, actor, op, wallet_account_id=str(aid), transaction_id=str(tid))


def wallet_access(db, actor, aid, mid, body):
    scope(db, actor, module="accounts", write=True)
    account = _wallet(db, actor, aid, manage=True)
    if db.scalar(select(Goal.id).where(Goal.wallet_account_id == aid)):
        raise AppError("SAVINGS_USE_GOAL_INVITATIONS", "دعوت را از خود هدف مدیریت کنید.", 409)
    member = db.get(Member, mid)
    if member is None or member.family_id != actor.family_id or member.membership_state != "active" or member.status != "active":
        raise AppError("NOT_FOUND", "عضو فعال یافت نشد.", 404)
    op, previous = _start(db, actor, "wallet_access", body, target=mid, resource=aid, accounts=[aid])
    if previous:
        return previous
    if account.balance_revision != body.base_revision:
        raise AppError("SAVINGS_CONFLICT", "اطلاعات کیف تغییر کرده است.", 409)
    item = db.get(Access, (aid, mid))
    if item is None:
        db.add(Access(account_id=aid, member_id=mid, family_id=actor.family_id, active=body.active))
    else:
        item.active = body.active
    account.balance_revision += 1
    return _finish(db, actor, op, wallet_account_id=str(aid), active=body.active)
