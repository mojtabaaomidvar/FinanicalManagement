from fastapi import APIRouter, Request, Response
from starlette.formparsers import MultiPartException
from app.api.v1.routes.documents import _MemoryMultipartParser, no_store
from app.api.v1.routes.transactions import TenantMember, DbSession
from app.core.errors import AppError
from app.core.feature_policy import feature_state, require_feature
from app.services import purchase_receipts as service, receipt_ocr
from asyncio import to_thread

router = APIRouter(prefix='/shopping/receipts', tags=['shopping'])
expense_router = APIRouter(prefix='/transactions/receipts', tags=['transactions'])


@router.post('/scan')
async def scan(request: Request, member: TenantMember, response: Response):
    require_feature('shopping', write=True)
    return await _scan(request, response)


@expense_router.post('/scan')
async def scan_expense(request: Request, member: TenantMember, response: Response):
    require_feature('transactions', write=True)
    return await _scan(request, response)


async def _scan(request: Request, response: Response):
    no_store(response)
    limit = 8 * 1024 * 1024

    async def stream():
        size = 0
        async for chunk in request.stream():
            size += len(chunk)
            if size > limit + 4096:
                raise AppError('OCR_TOO_LARGE', 'حداکثر حجم تصویر ۸ مگابایت است.', 413)
            yield chunk

    try:
        form = await _MemoryMultipartParser(request.headers, stream(), max_files=1, max_fields=0).parse()
    except MultiPartException:
        raise AppError('OCR_IMAGE', 'عکس فاکتور را انتخاب کنید.', 422) from None
    try:
        if 'file' not in form:
            raise AppError('OCR_IMAGE', 'عکس فاکتور را انتخاب کنید.', 422)
        data = await form['file'].read(limit+1)
        if len(data)>limit:
            raise AppError('OCR_TOO_LARGE', 'حداکثر حجم تصویر ۸ مگابایت است.', 413)
    finally:
        await form.close()
    result = await to_thread(receipt_ocr.scan, data)
    return {**result, 'finance':feature_state('transactions')=='enabled',
            'shopping':feature_state('shopping')=='enabled',
            'stock':feature_state('inventory')=='enabled', 'accounts':feature_state('accounts')!='disabled'}


@router.post('/matches')
def matches(body: service.MatchQuery, member: TenantMember, db: DbSession, response: Response):
    no_store(response)
    require_feature('shopping', write=True)
    return service.matches(db, member, body)


@router.post('/confirm')
def confirm(body: service.Purchase, member: TenantMember, db: DbSession, response: Response):
    no_store(response)
    return service.confirm(db, member, body)


@expense_router.post('/matches')
def expense_matches(body: service.MatchQuery, member: TenantMember, db: DbSession, response: Response):
    no_store(response)
    require_feature('transactions', write=True)
    return service.matches(db, member, body)


@expense_router.post('/confirm')
def confirm_expense(body: service.Purchase, member: TenantMember, db: DbSession, response: Response):
    no_store(response)
    return service.confirm(db, member, body, expense_entry=True)
