"""Idempotent authorized writes using the SAME services and existing receipt table.

The request Session owns the transaction. Service-local commits are joined in
rollback_only mode, so data and receipt cannot commit independently.
"""
from __future__ import annotations

import hashlib
import json
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.errors import AppError
from app.core.feature_policy import require_feature
from app.db.document_scope import bind_member
from app.db.financial_lock import lock_financial_family
from app.db.rls import bind_family_to_session
from app.models.family import Member
from app.models.shopping_sync import ShoppingSyncReceipt
from app.schemas.resource_sync import ResourceMutation
from app.schemas.data import BillWrite, EventCreate, EventOut, MemberProfileUpdate, TransactionWrite
from app.schemas.auth import MemberPublic
from app.schemas.activities import ActivityWrite, ActivityUpdate
from app.schemas.children import ChildWrite, ChildUpdate
from app.schemas.equipment import EquipmentWrite, EquipmentUpdate
from app.schemas.goals import GoalWrite, GoalUpdate
from app.schemas.pets import PetWrite, PetUpdate
from app.schemas.vehicles import VehicleWrite, VehicleUpdate
from app.services import activities, bills, children, equipment, events, family, goals, pets, transactions, vehicles
from app.services.shopping import _lock_operation

FIELDS = {
    "transactions": "member_id type amount category date time note account_id to_account_id subcategory_id repeat repeat_end payment_method transfer_fee_method allocations",
    "bills": "kind title amount due_date bill_no payment_no note",
    "events": "title date note member_id for_member_id",
    "vehicles": "title brand model plate purchase_date odometer insurance_until inspection_until document_id service_task_id service_due_date service_due_odometer service_reminder_enabled",
    "pets": "name species breed birth_date",
    "equipment": "title brand model purchase_date warranty_until warranty_document_id service_task_id service_due_date service_reminder_enabled",
    "activities": "title date note location status participant_ids reminder_enabled",
    "goals": "title kind target_date note status reminder_enabled",
    "children": "name birth_date",
    "profiles": "name gender birth_date avatar_url",
}
MODULES = {"vehicles": (vehicles, VehicleWrite, VehicleUpdate), "pets": (pets, PetWrite, PetUpdate),
           "equipment": (equipment, EquipmentWrite, EquipmentUpdate), "activities": (activities, ActivityWrite, ActivityUpdate),
           "goals": (goals, GoalWrite, GoalUpdate), "children": (children, ChildWrite, ChildUpdate)}


def _json(value):
    if hasattr(value, "model_dump"):
        return value.model_dump(mode="json")
    if isinstance(value, list):
        return [_json(item) for item in value]
    return value


def read(db: Session, actor: Member, resource: str):
    if resource != "profiles":
        require_feature("calendar" if resource == "events" else resource)
    if resource == "profiles":
        return [MemberPublic.of(db.get(Member, actor.id)).model_dump(mode="json")]
    if resource == "transactions":
        return _json(transactions.list_outputs(db, actor))
    if resource == "bills":
        return _json(bills.list_for_family(db, actor))
    if resource == "events":
        return _json([EventOut.of(row) for row in events.list_for_family(db, actor.family_id)])
    service = MODULES[resource][0]
    return _json(getattr(service, "list_" + resource)(db, actor))


def _rows(resource, value):
    return value if isinstance(value, list) else value.get(resource, [])


def _lock_row(db: Session, actor: Member, req: ResourceMutation):
    from app.models.transaction import Transaction
    from app.models.bill import Bill
    from app.models.event import FamilyEvent
    from app.models.vehicle import Vehicle
    from app.models.pet import Pet
    from app.models.equipment import Equipment
    from app.models.goal import Goal
    model = {"transactions": Transaction, "bills": Bill, "events": FamilyEvent, "activities": FamilyEvent,
              "vehicles": Vehicle, "pets": Pet, "equipment": Equipment, "goals": Goal, "children": Member, "profiles": Member}[req.resource]
    row = db.scalar(select(model).where(model.id == req.entity_id, model.family_id == actor.family_id)
                    .with_for_update().execution_options(populate_existing=True))
    if row is None:
        raise AppError("NOT_FOUND", "این مورد دیگر در دسترس نیست؛ تغییر محلی نگه داشته شد.", 404)


def _dispatch(db: Session, actor: Member, req: ResourceMutation):
    body, resource = req.body, req.resource
    if resource == "profiles":
        family.update_member_profile(db, actor, MemberProfileUpdate.model_validate(body))
    elif resource == "transactions":
        if req.method == "POST":
            row = transactions.create_uncommitted(db, actor.family_id, TransactionWrite.model_validate(body), actor=actor, transaction_id=req.entity_id, entry_source="manual")
            if row.id != req.entity_id:
                raise AppError("SYNC_CONFLICT", "این پیامک قبلاً به تراکنش تبدیل شده است؛ تراکنش موجود را در فهرست بررسی کنید.", 409)
        elif req.method == "PATCH":
            transactions.update_uncommitted(db, actor, req.entity_id, TransactionWrite.model_validate(body))
        else:
            transactions.delete_uncommitted(db, actor, req.entity_id)
    elif resource == "bills":
        if req.method == "POST":
            bills.create(db, actor, BillWrite.model_validate(body), entity_id=req.entity_id)
        elif req.method == "PATCH":
            bills.update(db, actor, req.entity_id, BillWrite.model_validate(body))
        else:
            bills.remove(db, actor, req.entity_id)
    elif resource == "events":
        if req.method == "POST":
            events.add_event(db, actor, EventCreate.model_validate(body), entity_id=req.entity_id)
        elif req.method == "DELETE":
            events.delete_event(db, actor, req.entity_id)
        else:
            raise AppError("INVALID_INPUT", "ویرایش این نوع رویداد پشتیبانی نمی‌شود.", 422)
    else:
        service, create_schema, update_schema = MODULES[resource]
        if req.method == "POST":
            service.create(db, actor, create_schema.model_validate(body), entity_id=req.entity_id)
        elif req.method == "PATCH":
            service.update(db, actor, req.entity_id, update_schema.model_validate(body))
        elif resource != "children":
            service.remove(db, actor, req.entity_id, int(req.expected.get("revision", 0)))
        else:
            raise AppError("FORBIDDEN", "حذف عضو به تأیید مستقیم سرور نیاز دارد.", 403)


def mutate(db: Session, actor: Member, req: ResourceMutation):
    if actor.status != "active" or actor.membership_state != "active":
        raise AppError("MEMBERSHIP_INACTIVE", "برای ادامه، عضویت فعال لازم است.", 403)
    bind_member(db, actor.id)
    request_hash = hashlib.sha256(json.dumps(req.model_dump(mode="json"), sort_keys=True, separators=(",", ":")).encode()).hexdigest()
    _lock_operation(db, actor, req.operation_id)
    receipt = db.get(ShoppingSyncReceipt, (actor.family_id, actor.id, req.operation_id))
    if req.resource == "profiles":
        if req.method != "PATCH" or req.entity_id != actor.id or any(key not in FIELDS["profiles"].split() for key in req.body):
            raise AppError("FORBIDDEN", "این تغییر هویت یا دسترسی به تأیید مستقیم سرور نیاز دارد.", 403)
    else:
        require_feature("calendar" if req.resource == "events" else req.resource, write=True)
    if receipt is not None:
        if receipt.request_hash != request_hash or receipt.entity_type != "resource:" + req.resource:
            raise AppError("OPERATION_REUSED", "شناسهٔ این عملیات با درخواست قبلی یکسان نیست.", 409)
        return {"operation_id": str(req.operation_id), "entity_id": str(req.entity_id), "resource": req.resource,
                "value": read(db, actor, req.resource), "replayed": True}
    if req.resource in ("transactions", "bills"):
        lock_financial_family(db, actor.family_id)
    if req.method != "POST":
        _lock_row(db, actor, req)
        row = next((row for row in _rows(req.resource, read(db, actor, req.resource)) if row["id"] == str(req.entity_id)), None)
        expected = {key: row.get(key) for key in [*FIELDS[req.resource].split(), "revision"]} if row else None
        # A pre-0048 offline edit is safe only if no shares have since been added.
        if expected and req.resource == "transactions" and not expected["allocations"] and "allocations" not in (req.expected or {}):
            expected.pop("allocations")
        if expected is None or req.expected != expected:
            raise AppError("SYNC_CONFLICT", "این مورد پس از بازشدن فرم تغییر کرده است؛ تغییر محلی را بررسی کنید.", 409)
    try:
        # The underlying connection transaction is owned exclusively by db.
        with Session(bind=db.connection(), join_transaction_mode="rollback_only", expire_on_commit=False) as work:
            bind_family_to_session(work, actor.family_id)
            bind_member(work, actor.id)
            local_actor = work.get(Member, actor.id)
            if 'weekly_inner' in db.info and req.method != 'DELETE':
                db.info['weekly_inner'](work, req.resource)
            _dispatch(work, local_actor, req)
            work.flush()
        db.add(ShoppingSyncReceipt(family_id=actor.family_id, member_id=actor.id, operation_id=req.operation_id,
                                  request_hash=request_hash, entity_type="resource:" + req.resource, entity_id=req.entity_id))
        db.commit()
        db.expire_all()
    except ValidationError:
        db.rollback()
        raise AppError("INVALID_INPUT", "اطلاعات معتبر نیست؛ تغییر محلی را اصلاح کنید.", 422) from None
    except IntegrityError as exc:
        db.rollback()
        mapped = transactions.map_integrity_error(exc)
        if mapped is not None:
            raise mapped from None
        raise AppError("SYNC_CONFLICT", "این تغییر با وضعیت فعلی سازگار نیست؛ دادهٔ محلی حفظ شد.", 409) from None
    return {"operation_id": str(req.operation_id), "entity_id": str(req.entity_id), "resource": req.resource,
            "value": read(db, actor, req.resource), "replayed": False}
