"""No-store authenticated family savings and operation receipts."""
from collections.abc import Iterator
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.deps import get_tenant_member
from app.core.errors import AppError
from app.db.document_scope import bind_member, clear_member
from app.db.session import get_db
from app.models.family import Member
from app.schemas.family_savings import (
    GoalCreate, GoalEdit, GoalRevision, AccountSelection, TransferLink,
    GoalTransfer, WalletWrite, WalletAccessWrite,
)
from app.services import family_savings as service

router = APIRouter(tags=["family-savings"])


def tenant(response: Response, member: Annotated[Member, Depends(get_tenant_member)],
           db: Annotated[Session, Depends(get_db)]) -> Iterator[Member]:
    response.headers["Cache-Control"] = "no-store"
    response.headers["Pragma"] = "no-cache"
    bind_member(db, member.id)
    try:
        service.active(member)
        yield member
    finally:
        clear_member(db)


Actor = Annotated[Member, Depends(tenant)]
Database = Annotated[Session, Depends(get_db)]


def call(db, fn, *args, **kwargs):
    try:
        return fn(db, *args, **kwargs)
    except IntegrityError as error:
        db.rollback()
        detail = getattr(getattr(error.orig, "diag", None), "message_primary", "") or ""
        constraint = getattr(getattr(error.orig, "diag", None), "constraint_name", "") or ""
        if "overdrawn" in detail:
            raise AppError("INSUFFICIENT_BALANCE", "موجودی کیف کافی نیست.", 409) from None
        if constraint == "family_savings_transfers_pkey":
            raise AppError("SAVINGS_LINK_EXISTS", "انتقال قبلاً به هدف دیگری پیوند خورده است.", 409) from None
        raise AppError("SAVINGS_CONFLICT", "اطلاعات یا مجوز تغییر کرده است؛ دوباره بررسی کنید.", 409) from None


@router.get("/family-savings/operations/{operation_id}")
def receipt(operation_id: UUID, member: Actor, db: Database):
    return call(db, service.receipt, member, operation_id)


@router.get("/family-savings")
def list_goals(member: Actor, db: Database):
    return call(db, service.list_goals, member)


@router.post("/family-savings", status_code=201)
def create_goal(body: GoalCreate, member: Actor, db: Database):
    return call(db, service.create_goal, member, body)


@router.get("/family-savings/{goal_id}")
def goal(goal_id: UUID, member: Actor, db: Database):
    return call(db, service.get_goal, member, goal_id)


@router.patch("/family-savings/{goal_id}")
def edit_goal(goal_id: UUID, body: GoalEdit, member: Actor, db: Database):
    return call(db, service.edit_goal, member, goal_id, body)


@router.post("/family-savings/{goal_id}/archive")
def archive(goal_id: UUID, body: GoalRevision, member: Actor, db: Database):
    return call(db, service.set_state, member, goal_id, body, "archive")


@router.post("/family-savings/{goal_id}/reopen")
def reopen(goal_id: UUID, body: GoalRevision, member: Actor, db: Database):
    return call(db, service.set_state, member, goal_id, body, "reopen")


@router.delete("/family-savings/{goal_id}")
def remove(goal_id: UUID, body: GoalRevision, member: Actor, db: Database):
    return call(db, service.set_state, member, goal_id, body, "delete_goal")


@router.put("/family-savings/{goal_id}/members/{member_id}")
def invite(goal_id: UUID, member_id: UUID, body: GoalRevision, member: Actor, db: Database):
    return call(db, service.participant, member, goal_id, member_id, body, True)


@router.delete("/family-savings/{goal_id}/members/{member_id}")
def revoke(goal_id: UUID, member_id: UUID, body: GoalRevision, member: Actor, db: Database):
    return call(db, service.participant, member, goal_id, member_id, body, False)


@router.put("/family-savings/{goal_id}/accounts/{account_id}")
def account(goal_id: UUID, account_id: UUID, body: AccountSelection, member: Actor, db: Database):
    return call(db, service.select_account, member, goal_id, account_id, body)


@router.get("/family-savings/{goal_id}/eligible-transfers")
def eligible(goal_id: UUID, member: Actor, db: Database):
    return call(db, service.eligible, member, goal_id)


@router.get("/family-savings/{goal_id}/transfers")
def history(goal_id: UUID, member: Actor, db: Database, management: bool = Query(default=False)):
    return call(db, service.transfers, member, goal_id, management=management)


@router.post("/family-savings/{goal_id}/transfers", status_code=201)
def create_transfer(goal_id: UUID, body: GoalTransfer, member: Actor, db: Database):
    return call(db, service.create_transfer, member, goal_id, body)


@router.put("/family-savings/{goal_id}/transfers/{transaction_id}")
def link(goal_id: UUID, transaction_id: UUID, body: TransferLink, member: Actor, db: Database):
    return call(db, service.link_transfer, member, goal_id, transaction_id, body)


@router.delete("/family-savings/{goal_id}/transfers/{transaction_id}")
def unlink(goal_id: UUID, transaction_id: UUID, body: GoalRevision, member: Actor, db: Database):
    return call(db, service.link_transfer, member, goal_id, transaction_id, body, unlink=True)


@router.get("/family-wallets")
def wallets(member: Actor, db: Database):
    return call(db, service.list_wallets, member)


@router.get("/family-wallets/{account_id}/balance")
def balance(account_id: UUID, member: Actor, db: Database):
    values = call(db, service.list_wallets, member)
    result = next((value for value in values if value["id"] == str(account_id)), None)
    if result is None:
        raise AppError("NOT_FOUND", "کیف یافت نشد.", 404)
    return result


@router.post("/family-wallets/{account_id}/transactions")
def wallet_write(account_id: UUID, body: WalletWrite, member: Actor, db: Database):
    return call(db, service.wallet_write, member, account_id, body)


@router.put("/family-wallets/{account_id}/members/{member_id}")
def wallet_access(account_id: UUID, member_id: UUID, body: WalletAccessWrite, member: Actor, db: Database):
    return call(db, service.wallet_access, member, account_id, member_id, body)
