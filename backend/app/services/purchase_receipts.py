"""Reviewed checkout. Only explicitly matched pending shopping items may change."""
import hashlib
import json
from datetime import date, timedelta
from decimal import Decimal
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select, text

from app.core.errors import AppError
from app.core.feature_policy import feature_state, require_feature
from app.db.financial_lock import lock_financial_family
from app.models.shopping import InventoryItem, ShoppingItem
from app.models.transaction import Transaction
from app.schemas.data import InventoryWrite, TransactionWrite
from app.services import inventory, shopping, transactions
from app.services.clock import utcnow
from app.services.family_savings import hidden_wallets

Amount = Annotated[int, Field(strict=True, ge=0, le=9_999_999_999_999)]


class MatchQuery(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    day: date = Field(ge=date(1900, 1, 1), le=date(2200, 1, 1))
    unit: Literal['ریال', 'تومان']
    total: Amount = Field(gt=0)

    @property
    def toman(self):
        return Decimal(self.total) / (10 if self.unit == 'ریال' else 1)


class Pack(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    size: Decimal = Field(gt=0, max_digits=10, decimal_places=2)
    unit: str | None = Field(default=None, min_length=1, max_length=20)


class ListMatch(BaseModel):
    model_config = ConfigDict(extra='forbid')
    id: UUID
    title: str = Field(min_length=1, max_length=120)
    unit: str | None
    qty: Decimal = Field(gt=0, max_digits=10, decimal_places=2)
    bought: Decimal = Field(gt=0, max_digits=10, decimal_places=2)
    checked: bool = Field(strict=True)


class Line(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    title: str = Field(min_length=1, max_length=120)
    quantity: Decimal = Field(gt=0, max_digits=10, decimal_places=2)
    amount: Amount
    inventory_id: UUID | None = None
    inventory_unit: str | None = Field(default=None, max_length=20)
    create_stock: bool = Field(default=False, strict=True)
    pack: Pack | None = None
    match: ListMatch | None = None


def _measure(unit: str | None):
    key = (unit or '').lower().replace('ي', 'ی').replace('ك', 'ک').replace('\u200c', '').replace(' ', '')
    if key in ('گرم', 'g'):
        return 'mass', 1
    if key in ('کیلو', 'کیلوگرم', 'kg'):
        return 'mass', 1000
    if key in ('میلیلیتر', 'ml', 'سیسی'):
        return 'volume', 1
    if key in ('لیتر', 'l'):
        return 'volume', 1000
    return 'count:' + key, 1


def stock_increment(line: Line) -> Decimal:
    """Convert package contents only for inventory. Never rescale the receipt or its price."""
    if line.pack is None:
        return line.quantity
    source, scale = _measure(line.pack.unit)
    target, divisor = _measure(line.inventory_unit)
    delta = line.quantity * line.pack.size * scale / divisor
    if (source != target or line.quantity != int(line.quantity)
            or (target.startswith('count:') and line.pack.size != int(line.pack.size))
            or delta > inventory._MAX_QTY or delta != delta.quantize(Decimal('0.01'))):
        raise AppError('RECEIPT_PACK', 'محتوای بسته و واحد انبار را بررسی کنید.', 422)
    return delta


class Purchase(MatchQuery):
    list_id: UUID | None = None
    image_key: str = Field(pattern='^[a-f0-9]{64}$')
    mode: Literal['link', 'new', 'stock']
    transaction_id: UUID | None = None
    account_id: UUID | None = None
    category: str = Field(default='shopping', min_length=1, max_length=64)
    seen_matches: list[UUID] = Field(default_factory=list, max_length=100)
    rows: list[Line] = Field(min_length=1, max_length=100)
    discount: Amount = 0
    tax: Amount = 0
    confirmed: bool = Field(strict=True)


def conflict():
    raise AppError('RECEIPT_CHANGED', 'اطلاعات خرید تغییر کرده است. گزینه‌ها را دوباره بررسی کنید.', 409)


def matches(db, member, query, *, lock=False):
    require_feature('transactions')
    # Only the purchaser's own ordinary expenses. Do not reveal restricted wallets.
    statement = transactions._visible_query(member.family_id, member).where(
        Transaction.member_id == member.id, Transaction.type == 'expense',
        Transaction.source_kind.is_(None), Transaction.repeat == 'none',
        Transaction.amount == query.toman,
        Transaction.date.between(query.day - timedelta(days=1), query.day + timedelta(days=1)),
    ).order_by(Transaction.date.desc(), Transaction.created_at.desc(), Transaction.id)
    hidden = hidden_wallets(db)
    show_accounts = feature_state('accounts') != 'disabled'
    rows = db.scalars(statement.with_for_update() if lock else statement)
    result = []
    for row in rows:
        if row.account_id in hidden:
            continue
        linked = db.scalar(text('SELECT 1 FROM purchase_receipts WHERE transaction_id=:id'), {'id':row.id})
        if not linked:
            linked = db.scalar(select(ShoppingItem.id).where(ShoppingItem.transaction_id == row.id).limit(1))
        result.append(dict(id=row.id, day=row.date, time=row.time,
                           account_id=row.account_id if show_accounts else None, linked=bool(linked)))
        if len(result)>100:
            raise AppError('RECEIPT_LIMIT', 'تعداد هزینه‌های مشابه بیش از حد است.', 409)
    return result


def reviewed_items(db, member, body):
    requested = [line for line in body.rows if line.match]
    ids = {line.match.id for line in requested}
    if len(ids) != len(requested) or bool(ids) != bool(body.list_id):
        conflict()
    if not ids:
        return []
    # Same lock order as checkout and offline edits. Check the reviewed snapshot under lock.
    shopping._get_list(db, member, body.list_id)
    rows = db.scalars(select(ShoppingItem).where(
        ShoppingItem.family_id == member.family_id, ShoppingItem.list_id == body.list_id,
        ShoppingItem.id.in_(ids), ShoppingItem.bought_at.is_(None),
    ).order_by(ShoppingItem.id).with_for_update().execution_options(populate_existing=True))
    by_id = {row.id: row for row in rows}
    for line in requested:
        m = line.match
        item = by_id.get(m.id)
        if (not item or m.bought > m.qty or (item.title, item.unit, item.qty, item.checked)
                != (m.title, m.unit, m.qty, m.checked)):
            conflict()
    return [(by_id[line.match.id], line) for line in requested]


def confirm(db, member, body: Purchase, *, expense_entry=False):
    # Only an expense without a list may be submitted independently of shopping.
    if expense_entry and body.mode == 'stock':
        raise AppError('RECEIPT_INVALID', 'روش ثبت هزینه را انتخاب کنید.', 422)
    if not expense_entry or body.list_id or any(line.match for line in body.rows):
        require_feature('shopping', write=True)
    if (not body.confirmed or (body.mode == 'link') != bool(body.transaction_id)
            or (body.mode != 'new' and body.account_id)
            or sum(line.amount for line in body.rows) - body.discount + body.tax != body.total
            or body.discount > sum(line.amount for line in body.rows)):
        raise AppError('RECEIPT_INVALID', 'مبلغ و روش ثبت فاکتور را بررسی کنید.', 422)
    selected = [line for line in body.rows if line.inventory_id or line.create_stock]
    if any(line.pack and not (line.inventory_id or line.create_stock) for line in body.rows):
        raise AppError('RECEIPT_PACK', 'برای بسته، قلم انبار را انتخاب کنید.', 422)
    if body.mode == 'stock' and not selected:
        raise AppError('RECEIPT_EMPTY', 'یک قلم انبار انتخاب کنید.', 422)
    if selected:
        require_feature('inventory', write=True)
    if body.mode != 'stock':
        require_feature('transactions', write=True)
    if body.account_id:
        require_feature('accounts')
    increments = [(line, stock_increment(line)) for line in selected]

    family = member.family_id
    lock_financial_family(db, family)
    key = {'family': family, 'image': body.image_key}
    digest = hashlib.sha256(body.model_dump_json().encode()).hexdigest()
    old = db.execute(text('''SELECT request_hash, actor_id FROM purchase_receipts
                           WHERE family_id=:family AND image_key=:image'''), key).first()
    if old:
        if old.actor_id == member.id and old.request_hash == digest:
            return {'replayed': True}
        raise AppError('RECEIPT_DUPLICATE', 'این تصویر قبلاً ثبت شده است.', 409)

    matched = reviewed_items(db, member, body)
    tx_id = body.transaction_id
    if body.mode != 'stock':
        options = matches(db, member, body, lock=True)
        if body.mode == 'link':
            if not any(t['id'] == tx_id and not t['linked'] for t in options):
                conflict()
        else:
            if set(body.seen_matches) != {t['id'] for t in options}:
                conflict()
            tx = transactions.create_uncommitted(db, family, TransactionWrite(
                member_id=str(member.id), type='expense', category=body.category, amount=body.toman,
                date=body.day, account_id=str(body.account_id) if body.account_id else None,
            ), actor=member, entry_source='imported', allocation_excluded=True)
            tx_id = tx.id

    ids = {line.inventory_id for line in selected if line.inventory_id}
    inventory.lock_items_uncommitted(db, family, ids)
    for line, delta in increments:
        if line.create_stock:
            if line.inventory_id or not line.inventory_unit:
                conflict()
            created = inventory.create_uncommitted(db, member, InventoryWrite(
                title=line.title, unit=line.inventory_unit, quantity=delta))
            db.flush()
            line.inventory_id = created.id
            continue
        item = db.scalar(select(InventoryItem).where(InventoryItem.family_id == family,
                                                   InventoryItem.id == line.inventory_id))
        if (not item or item.unit != line.inventory_unit
                or item.quantity + delta > inventory._MAX_QTY):
            conflict()
        inventory.bump_uncommitted(db, family, item.id, delta)
        db.flush()

    # Stock was already handled above; never run complete_trip for the whole basket.
    stamp = utcnow()
    for item, line in matched:
        if line.match.bought < item.qty:
            remaining = item.qty - line.match.bought
            if item.price:
                item.price = (item.price * remaining / item.qty).quantize(Decimal('0.01')) or None
            item.qty = remaining
            item.checked = False
        else:
            item.checked = True
            item.bought_at = stamp
            item.bought_by_member_id = member.id
            item.transaction_id = tx_id
            item.price = Decimal(line.amount) / (10 if body.unit == 'ریال' else 1) or None
    data = body.model_dump(mode='json', exclude={'image_key','seen_matches','confirmed','account_id','transaction_id'})
    db.execute(text('''INSERT INTO purchase_receipts
        (family_id,image_key,actor_id,transaction_id,request_hash,reviewed)
        VALUES (:family,:image,:actor,:tx,:digest,CAST(:data AS jsonb))'''),
        {**key, 'actor':member.id, 'tx':tx_id, 'digest':digest, 'data':json.dumps(data)})
    db.commit()
    return {'replayed': False}
