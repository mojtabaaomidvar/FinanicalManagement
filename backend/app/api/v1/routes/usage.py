"""Authenticated navigation counters and the current member's opt-in preference."""

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, ConfigDict, StrictBool
from sqlalchemy.orm import Session

from app.api.deps import get_current_member
from app.core.config import settings
from app.core.errors import AppError
from app.db.session import get_db
from app.models.family import Member
from app.schemas.support import UsageOpen
from app.services import usage, ratelimit
from app.services import weekly_growth as growth

router = APIRouter(prefix="/usage", tags=["usage"])


class Consent(BaseModel):
    model_config = ConfigDict(extra='forbid')
    enabled: StrictBool


@router.get('/weekly-consent')
def weekly_consent(member: Member = Depends(get_current_member)):
    now = growth.utcnow()
    allowed = growth.eligible(member, now.astimezone(growth.TEHRAN).date())
    start = member.weekly_growth_from if allowed else None
    return {'eligible': allowed, 'enabled': start is not None,
            'scheduled': start is not None and start > growth.saturday(now)}


@router.put('/weekly-consent')
def change_consent(body: Consent, request: Request, member: Member = Depends(get_current_member),
                   db: Session = Depends(get_db)):
    db.refresh(member, with_for_update=True)
    now = growth.utcnow()
    start = growth.saturday(now)
    previous = member.weekly_growth_from
    if body.enabled:
        if not growth.eligible(member, now.astimezone(growth.TEHRAN).date()):
            raise AppError('FORBIDDEN', 'مشارکت فقط برای حساب بزرگسال مجاز است.', 403)
        if member.weekly_growth_from is None:
            member.weekly_growth_from = start + growth.WEEK
    else:
        member.weekly_growth_from = None
    db.commit()
    if not body.enabled and previous is not None and previous <= start:
        request.app.state.weekly_growth.exclude(member.family_id)
    return weekly_consent(member)


@router.post("/open", status_code=204)
def opened(body: UsageOpen, member: Member = Depends(get_current_member), db: Session = Depends(get_db)) -> None:
    ratelimit.hit(db, "usage_open", str(member.id), limit=settings.rl_usage_open_per_member)
    usage.record(body.module, "open")
