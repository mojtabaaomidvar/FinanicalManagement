"""روت تراکنش‌ها — خواندن (فاز ۶) + نوشتن (فاز ۷).

وابستگی get_tenant_member زمینهٔ RLS خانواده را روی تراکنش درخواست می‌گذارد؛ پس
کوئری‌ها و نوشتن‌ها هم در لایهٔ اپ و هم در دیتابیس به همان خانواده محدودند
(fail-closed).
"""

from __future__ import annotations

from collections.abc import Iterator
from typing import Annotated

from fastapi import APIRouter, Depends, Response, status
from sqlalchemy.orm import Session

from app.api.deps import get_tenant_member
from app.db.document_scope import bind_member, clear_member
from app.db.session import get_db
from app.models.family import Member
from app.schemas.data import (
    CaptionUpdate,
    OccurrenceMark,
    OccurrenceSettle,
    PhotoCreate,
    PhotoOut,
    RecurringUpdate,
    TransactionOut,
    TransactionWrite,
)
from app.services import transactions as tx_service
from app.services.common import to_uuid
from app.services.transfer_fees import calculate_transfer_fee_rial

router = APIRouter(tags=["transactions"])


def transaction_member(
    member: Annotated[Member, Depends(get_tenant_member)],
    db: Annotated[Session, Depends(get_db)],
) -> Iterator[Member]:
    bind_member(db, member.id)
    try:
        yield member
    finally:
        clear_member(db)


TenantMember = Annotated[Member, Depends(transaction_member)]
DbSession = Annotated[Session, Depends(get_db)]


@router.get("/transactions/transfer-fee")
def quote_transfer_fee(member: TenantMember, method: str, amount_rial: int, payment_count: int = 1) -> dict:
    return {"fee_rial": calculate_transfer_fee_rial(method, amount_rial, payment_count)}


@router.get("/transactions", response_model=list[TransactionOut])
def list_transactions(
    member: TenantMember,
    db: DbSession,
) -> list[TransactionOut]:
    rows = tx_service.list_for_family(db, member.family_id, member)
    from app.services.family_savings import hidden_wallets, visible_wallet_ids
    hidden = hidden_wallets(db)
    visible = visible_wallet_ids(db)
    return [TransactionOut.of(tx, photos, hidden_accounts=hidden, family_accounts=visible) for tx, photos in rows]


@router.post("/transactions", response_model=TransactionOut, status_code=status.HTTP_201_CREATED)
def add_transaction(
    body: TransactionWrite,
    member: TenantMember,
    db: DbSession,
) -> TransactionOut:
    row = tx_service.create(db, member.family_id, body, actor=member)
    return TransactionOut.of(row, [])


@router.patch("/transactions/{tx_id}", status_code=status.HTTP_204_NO_CONTENT)
def update_transaction(
    tx_id: str,
    body: TransactionWrite,
    member: TenantMember,
    db: DbSession,
) -> Response:
    tx_service.update(db, member, to_uuid(tx_id, "NOT_FOUND", "تراکنش یافت نشد.", 404), body)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.patch("/transactions/{tx_id}/recurring", response_model=TransactionOut)
def update_recurring(
    tx_id: str, body: RecurringUpdate, member: TenantMember, db: DbSession
) -> TransactionOut:
    row = tx_service.update_recurring(
        db, member, to_uuid(tx_id, "NOT_FOUND", "تراکنش یافت نشد.", 404), body
    )
    return TransactionOut.of(row, tx_service.photos_for_transaction(db, member.family_id, row.id))


@router.post("/transactions/{tx_id}/settle", response_model=TransactionOut)
def settle_recurring(
    tx_id: str, body: OccurrenceSettle, member: TenantMember, db: DbSession
) -> TransactionOut:
    row = tx_service.settle_occurrence(
        db, member, to_uuid(tx_id, "NOT_FOUND", "تراکنش یافت نشد.", 404), body
    )
    return TransactionOut.of(row, tx_service.photos_for_transaction(db, member.family_id, row.id))


@router.delete("/transactions/{tx_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_transaction(
    tx_id: str,
    member: TenantMember,
    db: DbSession,
) -> Response:
    tx_service.delete(db, member, to_uuid(tx_id, "NOT_FOUND", "تراکنش یافت نشد.", 404))
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/transactions/{tx_id}/occurrences", status_code=status.HTTP_204_NO_CONTENT)
def mark_recurring_occurrence(
    tx_id: str,
    body: OccurrenceMark,
    member: TenantMember,
    db: DbSession,
) -> Response:
    tx_service.mark_occurrence(
        db, member, to_uuid(tx_id, "NOT_FOUND", "تراکنش یافت نشد.", 404), body.due_date
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/transactions/{tx_id}/photos",
    response_model=PhotoOut,
    status_code=status.HTTP_201_CREATED,
)
def add_tx_photo(
    tx_id: str,
    body: PhotoCreate,
    member: TenantMember,
    db: DbSession,
) -> PhotoOut:
    row = tx_service.add_photo(
        db, member, to_uuid(tx_id, "NOT_FOUND", "تراکنش یافت نشد.", 404), body
    )
    return PhotoOut.of(row)


@router.patch("/photos/{photo_id}", status_code=status.HTTP_204_NO_CONTENT)
def update_tx_photo_caption(
    photo_id: str,
    body: CaptionUpdate,
    member: TenantMember,
    db: DbSession,
) -> Response:
    tx_service.update_photo_caption(
        db, member, to_uuid(photo_id, "NOT_FOUND", "تصویر یافت نشد.", 404), body.caption
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete("/photos/{photo_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_tx_photo(
    photo_id: str,
    member: TenantMember,
    db: DbSession,
) -> Response:
    tx_service.delete_photo(db, member, to_uuid(photo_id, "NOT_FOUND", "تصویر یافت نشد.", 404))
    return Response(status_code=status.HTTP_204_NO_CONTENT)
