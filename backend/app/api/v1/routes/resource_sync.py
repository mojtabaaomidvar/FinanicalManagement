"""Shared durable-queue delivery. Identity and permissions are revalidated on delivery."""
from fastapi import APIRouter, Depends, Response
from sqlalchemy.orm import Session

from app.api.deps import get_tenant_member
from app.db.session import get_db
from app.models.family import Member
from app.schemas.resource_sync import ResourceMutation
from app.services import resource_sync

router = APIRouter(tags=["household-sync"])


@router.post("/household/mutations")
def mutate(body: ResourceMutation, response: Response, actor: Member = Depends(get_tenant_member), db: Session = Depends(get_db)):
    response.headers["Cache-Control"] = "no-store"
    return resource_sync.mutate(db, actor, body)
