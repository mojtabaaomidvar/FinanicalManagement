"""Identity-scoped, voluntary referral codes. No change to signup or invitations."""
import secrets
from datetime import timedelta
from typing import Literal

from fastapi import APIRouter, Depends, Response
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.api.deps import get_current_member
from app.core.errors import AppError
from app.db.session import get_db
from app.models.family import Family, Member
from app.services import ratelimit
from app.services.clock import utcnow
from app.services.weekly_growth import TEHRAN, eligible

router = APIRouter(prefix='/referrals', tags=['referrals'])
WINDOW = timedelta(days=30)


class Action(BaseModel):
    model_config = ConfigDict(extra='forbid')
    action: Literal['issue', 'revoke', 'confirm', 'withdraw']
    code: str = Field(default='', max_length=32)


def status(db, member):
    now = utcnow()
    adult = eligible(member, now.astimezone(TEHRAN).date())
    family = db.get(Family, member.family_id)
    creator = family.created_by == member.id and member.role == 'owner'
    params = {'member': member.id, 'family': family.id}
    code = db.scalar(text('SELECT code FROM family_referral_codes WHERE member_id=:member'), params)
    count = db.scalar(text('SELECT count(*) FROM family_referrals WHERE sender_id=:member'), params) if code and adult else 0
    record = db.execute(text('SELECT sender_id IS NOT NULL FROM family_referrals WHERE family_id=:family'), params).first() if creator else None
    return dict(eligible=adult, code=code if adult else None, issued=bool(code), count=count,
                confirmed=bool(record and record[0]),
                can_confirm=adult and creator and not record and family.created_at <= now < family.created_at + WINDOW)


@router.get('')
def read(response: Response, member: Member = Depends(get_current_member), db: Session = Depends(get_db)):
    response.headers['Cache-Control'] = 'private, no-store'
    return status(db, member)


@router.post('')
def change(body: Action, response: Response, member: Member = Depends(get_current_member), db: Session = Depends(get_db)):
    response.headers['Cache-Control'] = 'private, no-store'
    ratelimit.hit(db, 'referral', str(member.id), limit=12)
    db.refresh(member, with_for_update=True)
    family = db.get(Family, member.family_id)
    params = {'member': member.id, 'family': family.id}
    creator = member.role == 'owner' and family.created_by == member.id
    day = utcnow().astimezone(TEHRAN).date()
    if body.action == 'revoke':
        db.execute(text('DELETE FROM family_referral_codes WHERE member_id=:member'), params)
    elif body.action == 'withdraw' and creator:
        # Retain only the fact this family already used its one introduction.
        db.execute(text('UPDATE family_referrals SET sender_id=NULL, sender_family_id=NULL WHERE family_id=:family'), params)
    elif not eligible(member, day):
        raise AppError('FORBIDDEN', 'این گزینه فقط برای بزرگسالان در دسترس است.', 403)
    elif body.action == 'issue':
        db.execute(text('''INSERT INTO family_referral_codes(member_id, family_id, code)
            VALUES (:member, :family, :code) ON CONFLICT (member_id) DO NOTHING'''),
            {**params, 'code': 'KY-' + secrets.token_hex(6).upper()})
    elif body.action == 'confirm' and creator:
        # No lookup endpoint, no disclosure of the other household. The sender
        # must have opted in before this household existed. Lock against revocation.
        row = db.execute(text('''SELECT member_id FROM family_referral_codes
            WHERE code=:code AND family_id<>:family AND issued_at < :created FOR SHARE'''),
            {**params, 'code': body.code.strip().upper(), 'created': family.created_at}).first()
        sender = db.get(Member, row[0]) if row else None
        if not sender or not eligible(sender, day) or not status(db, member)['can_confirm']:
            raise AppError('REFERRAL_UNAVAILABLE', 'ثبت این معرفی ممکن نیست.', 409)
        inserted = db.scalar(text('''INSERT INTO family_referrals(family_id, sender_id, sender_family_id)
            VALUES (:family, :sender, :source) ON CONFLICT (family_id) DO NOTHING RETURNING 1'''),
            {**params, 'sender': sender.id, 'source': sender.family_id})
        if not inserted:
            raise AppError('REFERRAL_UNAVAILABLE', 'ثبت این معرفی ممکن نیست.', 409)
    else:
        raise AppError('FORBIDDEN', 'فقط سازندهٔ خانواده می‌تواند معرفی را ثبت یا لغو کند.', 403)
    db.commit()
    return status(db, member)
