import os
from io import BytesIO
from PIL import Image
import pytest
from tests.conftest import API, make_transaction, make_account
from tests.test_shopping import new_stock, txs_of, stock_of, new_list, new_item, check, lists_of
from app.services import receipt_ocr

URL = f'{API}/shopping/receipts'
EXPENSE = f'{API}/transactions/receipts'
QUERY = dict(day='2026-09-02', unit='ریال', total=100000)


def purchase(item=None, **changes):
    line = dict(title='شیر', quantity='2', amount=105000, inventory_id=item)
    return {**QUERY, 'mode':'new','confirmed':True, 'image_key':'a'*64, 'discount':5000,
            'rows':[line], **changes}


def test_sms_link_and_concurrent_replay(client,home_a):
    from concurrent.futures import ThreadPoolExecutor
    from tests.test_sms_integrity import wallet, import_sms, payment, record
    account=wallet(client,home_a)
    sms=import_sms(client,home_a)
    tx=record(client,home_a,sms['id'],payment(home_a,account)).json()
    query=dict(day='2026-11-24',unit='تومان',total=25000)
    options=client.post(URL+'/matches',headers=home_a.h,json=query).json()
    assert len(options)==1 and options[0]['account_id']==account
    body=purchase(**query,mode='link',transaction_id=tx['id'],discount=0,rows=[dict(
        title='شیر',quantity='2',amount=25000,create_stock=True,inventory_unit='بسته')])
    def send(_):
        return client.post(URL+'/confirm',headers=home_a.h,json=body).json()
    with ThreadPoolExecutor(max_workers=3) as pool:
        results=list(pool.map(send,range(3)))
    assert sorted(r['replayed'] for r in results)==[False,True,True]
    saved=txs_of(client,home_a)
    assert len(saved)==1 and saved[0]['id']==tx['id'] and saved[0]['entry_source']=='bank_sms'
    stock=stock_of(client,home_a)
    assert len(stock)==1 and float(stock[0]['quantity'])==2


def test_independent_checkout(client, home_a):
    item = new_stock(client,home_a)['id']
    listing = new_list(client,home_a)
    other = new_item(client,home_a,listing['id'])
    check(client,home_a,other['id'])
    before = lists_of(client,home_a)
    body = purchase(item, account_id=make_account(client,home_a))
    for replay in (False,True):
        r = client.post(URL+'/confirm',headers=home_a.h,json=body)
        assert r.json()=={'replayed':replay},r.text
    assert len(txs_of(client,home_a))==1
    assert float(txs_of(client,home_a)[0]['amount'])==10000
    assert float(stock_of(client,home_a)[0]['quantity'])==3
    assert lists_of(client,home_a)==before
    assert client.post(URL+'/confirm',headers=home_a.h,json=purchase(item,mode='stock')).status_code==409


def matched(item, amount=105000, bought=None, **kw):
    ref = {key: item[key] for key in ('id','title','unit','qty','checked')}
    return dict(title=item['title'], quantity='1', amount=amount,
                match=dict(ref, bought=bought or item['qty']), **kw)


def test_receipt_closes_only_selected_and_keeps_remainder(client, home_a):
    stock = new_stock(client,home_a,title='تخم مرغ',unit='عدد')
    parent = new_list(client,home_a)['id']
    egg = new_item(client,home_a,parent,title='تخم مرغ',inventory_item_id=stock['id'],qty='9',unit='عدد')
    rice = new_item(client,home_a,parent,title='برنج',qty='3',unit='کیلو',price='9000')
    bread = new_item(client,home_a,parent)
    check(client,home_a,bread['id'])
    body = purchase(list_id=parent,rows=[matched(egg,50000,inventory_id=stock['id'],inventory_unit='عدد',
                    pack=dict(unit='عدد',size='9')), matched(rice,50000,'1.5'),dict(title='کیسه',quantity='1',amount=5000)])
    for replay in (False, True):
        res=client.post(URL+'/confirm',headers=home_a.h,json=body)
        assert res.json()=={'replayed':replay}, res.text
    remaining={i['title']: i for i in lists_of(client,home_a)[0]['items']}
    assert set(remaining)=={'نان','برنج'} and remaining['نان']['checked']
    assert float(remaining['برنج']['qty'])==1.5 and float(remaining['برنج']['price'])==4500
    assert float(stock_of(client,home_a)[0]['quantity'])==10 and len(txs_of(client,home_a))==1
    assert client.post(URL+'/confirm',headers=home_a.h,json=dict(body,image_key='b'*64,mode='stock')).status_code==409
    assert float(stock_of(client,home_a)[0]['quantity'])==10


def test_receipt_rejects_changed_repeated_or_other_list_rows(client, home_a,home_b):
    parent = new_list(client,home_a)['id']
    mine = new_item(client,home_a,parent)
    foreign = new_item(client,home_b,new_list(client,home_b)['id'])
    other = new_item(client,home_a,new_list(client,home_a,'دیگر')['id'])
    check(client,home_a,mine['id'])
    before=lists_of(client,home_a)
    for rows in ([matched(mine)], [matched(foreign)], [matched(other)], [matched(mine,50000),matched(mine,55000)]):
        body=purchase(list_id=parent,rows=rows)
        assert client.post(URL+'/confirm',headers=home_a.h,json=body).status_code==409
    assert not txs_of(client,home_a) and lists_of(client,home_a)==before


def test_receipt_link_list_without_implicit_stock(client, home_a):
    stock = new_stock(client,home_a)
    parent = new_list(client,home_a)['id']
    line = new_item(client,home_a,parent,title='برنج',inventory_item_id=stock['id'])
    tx=make_transaction(client,home_a)
    body=purchase(list_id=parent,mode='link',transaction_id=tx,rows=[matched(line)])
    assert client.post(URL+'/confirm',headers=home_a.h,json=body).status_code==200
    assert lists_of(client,home_a)[0]['items']==[]
    assert float(stock_of(client,home_a)[0]['quantity'])==1 and len(txs_of(client,home_a))==1


def test_pack_checkout_keeps_invoice_price_and_adds_once(client, home_a):
    eggs = new_stock(client, home_a, title='تخم‌مرغ', unit='عدد', quantity='4')
    line = dict(title='تخم‌مرغ ۱۵ عددی', quantity='2', amount=105000,
                inventory_id=eggs['id'], inventory_unit='عدد', pack=dict(size='15', unit='عدد'))
    body = purchase(rows=[line])
    def post(data):
        return client.post(URL+'/confirm', headers=home_a.h, json=data)
    assert post(dict(body, confirmed=False)).status_code == 422
    assert float(stock_of(client, home_a)[0]['quantity']) == 4
    assert post(body).json() == {'replayed': False}
    assert post(body).json() == {'replayed': True}
    assert post(purchase(rows=[dict(line, pack=dict(size='30', unit='عدد'))])).status_code == 409
    assert float(stock_of(client, home_a)[0]['quantity']) == 34
    assert [float(tx['amount']) for tx in txs_of(client, home_a)] == [10000]


def test_pack_create_and_convert_without_expense(client, home_a):
    rows = [dict(title='چای', quantity='3', amount=50000, create_stock=True,
                 inventory_unit='کیلو', pack=dict(size='500', unit='گرم')),
            dict(title='شیر', quantity='2', amount=55000, create_stock=True,
                 inventory_unit='میلی‌لیتر', pack=dict(size='1.5', unit='لیتر'))]
    result = client.post(URL+'/confirm', headers=home_a.h, json=purchase(rows=rows, mode='stock'))
    assert result.status_code == 200, result.text
    assert {s['title']: float(s['quantity']) for s in stock_of(client, home_a)} == {'چای': 1.5, 'شیر': 3000}
    assert not txs_of(client, home_a)


def test_invalid_pack_does_not_charge_or_add_stock(client, home_a):
    for count, size, source, target in [('1', '0', 'عدد', 'عدد'), ('2', '1.5', 'عدد', 'عدد'),
                                        ('1.5', '9', 'عدد', 'عدد'), ('1', '500', 'گرم', 'لیتر'),
                                        ('1', '5', 'گرم', 'کیلو'), ('2', '99999999', 'گرم', 'گرم')]:
        line = dict(title='خرید', quantity=count, amount=105000, create_stock=True,
                    inventory_unit=target, pack=dict(size=size, unit=source))
        r = client.post(URL+'/confirm', headers=home_a.h, json=purchase(rows=[line]))
        assert r.status_code == 422, r.text
    assert not stock_of(client, home_a) and not txs_of(client, home_a)


def test_link_only_selected_and_preserve_expense(client,home_a,home_b):
    ids=[make_transaction(client,home_a) for _ in range(2)]
    foreign=make_transaction(client,home_b)
    item=new_stock(client,home_a)['id']
    before=txs_of(client,home_a)
    def post(action,body):
        return client.post(URL+'/'+action,headers=home_a.h,json=body)
    assert {r['id'] for r in post('matches',QUERY).json()}==set(ids)
    assert not post('matches',dict(QUERY,day='2026-09-03')).json()
    assert not post('matches',dict(QUERY,unit='تومان')).json()
    assert post('confirm',purchase(item)).status_code==409
    assert post('confirm',purchase(item,mode='link',transaction_id=foreign)).status_code==409
    body=purchase(item,mode='link',transaction_id=ids[1])
    assert post('confirm',body).status_code==200
    assert post('confirm',dict(body,image_key='b'*64)).status_code==409
    assert txs_of(client,home_a)==before
    assert float(stock_of(client,home_a)[0]['quantity'])==3
    assert [r['id'] for r in post('matches',QUERY).json() if r['linked']]==[ids[1]]
    assert post('confirm',purchase(image_key='c'*64,seen_matches=ids)).status_code==200
    assert len(txs_of(client,home_a))==3


def test_stock_only_and_atomic_failure(client,home_a,home_b):
    other=new_stock(client,home_b)['id']
    own=new_stock(client,home_a)['id']
    def post(body): return client.post(URL+'/confirm',headers=home_a.h,json=body)
    assert post(purchase(other)).status_code==409
    assert post(purchase(mode='stock')).status_code==422
    assert post(purchase(own,confirmed=False)).status_code==422
    assert post(purchase(own,total=100001)).status_code==422
    assert post(purchase(own,mode='stock')).status_code==200
    assert not txs_of(client,home_a)
    assert float(stock_of(client,home_a)[0]['quantity'])==3
    assert float(stock_of(client,home_b)[0]['quantity'])==1


def test_preview_never_writes(client,home_a,monkeypatch):
    image=BytesIO()
    Image.new('RGB',(300,400),'white').save(image,'PNG')
    files={'file':('scan.png',image.getvalue(),'image/png')}
    assert client.post(URL+'/scan',files=files).status_code==401
    assert client.post(URL+'/scan',headers=home_a.h,files={'file':('scan.png',b'bad')}).status_code==422
    monkeypatch.setattr(receipt_ocr,'reader',lambda:lambda _:[])
    monkeypatch.setattr(receipt_ocr,'cells',lambda _: ([],[]))
    assert client.post(URL+'/scan',headers=home_a.h,files=files).status_code==422
    assert not txs_of(client,home_a) and not stock_of(client,home_a)


def test_independent_permissions(client,home_a,tmp_path,monkeypatch):
    path=tmp_path/'features.json'
    item=new_stock(client,home_a)['id']
    monkeypatch.setenv('KHANEYAR_RUNTIME_FILE',str(path))
    path.write_text('{"feature_inventory":"read_only"}')
    assert client.post(URL+'/confirm',headers=home_a.h,json=purchase(item)).status_code==503
    assert not txs_of(client,home_a)
    path.write_text('{"feature_transactions":"disabled"}')
    assert client.post(URL+'/matches',headers=home_a.h,json=QUERY).status_code==503
    assert client.post(URL+'/confirm',headers=home_a.h,json=purchase(item)).status_code==503
    assert client.post(URL+'/confirm',headers=home_a.h,json=purchase(item,mode='stock')).status_code==200
    path.write_text('{"feature_shopping":"disabled"}')
    assert client.post(URL+'/confirm',headers=home_a.h,json=purchase()).status_code==503
    assert not txs_of(client,home_a)


def test_expense_without_shopping_or_inventory(client, home_a, tmp_path, monkeypatch):
    from tests.conftest import add_active_member
    member = add_active_member(client, home_a)
    item = new_stock(client, home_a)['id']
    listing = new_list(client, home_a)['id']
    pending = new_item(client, home_a, listing)
    before = lists_of(client, home_a), stock_of(client, home_a)
    path = tmp_path / 'features.json'
    monkeypatch.setenv('KHANEYAR_RUNTIME_FILE', str(path))
    path.write_text('{"feature_shopping":"disabled","feature_inventory":"disabled"}')
    monkeypatch.setattr(receipt_ocr, 'scan', lambda _: {'total': 100000})
    files = {'file': ('scan.png', b'sample', 'image/png')}
    scan = client.post(EXPENSE+'/scan', headers=member.h, files=files)
    assert scan.status_code == 200 and scan.json() == dict(total=100000, finance=True, shopping=False, stock=False, accounts=True)
    assert client.post(EXPENSE+'/matches', headers=member.h, json=QUERY).json() == []
    for body in [purchase(item), purchase(list_id=listing, rows=[matched(pending)]),
                 purchase(rows=[dict(title='شیر', quantity=1, amount=105000, create_stock=True, inventory_unit='عدد')])]:
        assert client.post(EXPENSE+'/confirm', headers=member.h, json=body).status_code == 503
    assert not txs_of(client, member)
    assert client.post(EXPENSE+'/confirm', headers=member.h, json=purchase(confirmed=False)).status_code == 422
    for replay in (False, True):
        assert client.post(EXPENSE+'/confirm', headers=member.h, json=purchase()).json() == {'replayed': replay}
    assert len(txs_of(client, member)) == 1
    path.write_text('{}')
    assert (lists_of(client, home_a), stock_of(client, home_a)) == before
    assert client.post(URL+'/confirm', headers=member.h, json=purchase()).json() == {'replayed': True}


def test_expense_permissions_rechecked_and_optional_effects(client, home_a, tmp_path, monkeypatch):
    from app.services.usage import successful_operation
    item = new_stock(client, home_a)['id']
    listing = new_list(client, home_a)['id']
    pending = new_item(client, home_a, listing)
    body = purchase(list_id=listing, rows=[matched(pending, inventory_id=item)])
    path = tmp_path / 'features.json'
    monkeypatch.setenv('KHANEYAR_RUNTIME_FILE', str(path))
    path.write_text('{"feature_transactions":"read_only"}')
    for action in ('scan', 'matches', 'confirm'):
        assert client.post(f'{EXPENSE}/{action}', headers=home_a.h, json=body).status_code == 503
    for action in ('scan', 'matches'):
        assert successful_operation(f'{EXPENSE}/{action}', 'POST') is None
    path.write_text('{"feature_shopping":"read_only"}')
    assert client.post(EXPENSE+'/confirm', headers=home_a.h, json=body).status_code == 503
    path.write_text('{}')
    assert client.post(EXPENSE+'/confirm', headers=home_a.h, json=purchase(item, mode='stock')).status_code == 422
    assert client.post(EXPENSE+'/confirm', headers=home_a.h, json=body).json() == {'replayed': False}
    assert not lists_of(client, home_a)[0]['items']
    assert float(stock_of(client, home_a)[0]['quantity']) == 2
    assert len(txs_of(client, home_a)) == 1


def test_only_own_ordinary_expenses(client,home_a):
    from tests.conftest import add_active_member
    other=add_active_member(client,home_a)
    tx=make_transaction(client,home_a)
    assert client.post(URL+'/matches',headers=other.h,json=QUERY).json()==[]
    assert client.post(URL+'/confirm',headers=other.h,json=purchase(mode='link',transaction_id=tx)).status_code==409
    assert client.post(EXPENSE+'/matches',headers=other.h,json=QUERY).json()==[]
    assert client.post(EXPENSE+'/confirm',headers=other.h,json=purchase(mode='link',transaction_id=tx)).status_code==409
    assert client.post(EXPENSE+'/confirm',headers=home_a.h,json=purchase(mode='link',transaction_id=tx)).status_code==200
    assert len(txs_of(client,home_a))==1


@pytest.mark.skipif(not os.getenv('KY019_SYNTHETIC_SAMPLE'),reason='local OCR fixture')
@pytest.mark.parametrize('route', [URL, EXPENSE])
def test_local_model(client,home_a,route):
    with open(os.environ['KY019_SYNTHETIC_SAMPLE'],'rb') as sample:
        result=client.post(route+'/scan',headers=home_a.h,files={'file':('scan.png',sample,'image/png')})
    assert result.status_code==200,result.text
    preview=result.json()
    assert preview['total']==565000 and preview['unit']=='تومان' and len(preview['rows'])==3
    assert not txs_of(client,home_a)
