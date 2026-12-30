"""In-memory reading of printed Persian receipts. Never fetch weights at runtime."""
import hashlib
import os
import re
from functools import lru_cache
from io import BytesIO
from pathlib import Path
from threading import Lock
from PIL import Image, ImageOps
from app.core.errors import AppError

_busy = Lock()
MODEL_SHA256 = '98208e30cc78d10baa4db833f6152904b70ff36d9690fb96dc310ae23e15d144'
DIGITS = str.maketrans('۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩يك', '01234567890123456789یک')

def normalize(s):
    return re.sub('[\u200b-\u200f\u202a-\u202e\u0640\u064b-\u065f]', '', s.translate(DIGITS)).strip()

def money(s):
    s = normalize(s)
    if len(s)>17: return None
    if re.fullmatch(r'[0-9]+', s): return int(s)
    if re.fullmatch(r'[0-9]{1,3}(?:\s*[,٬،]\s*[0-9]{3})+', s):
        return int(re.sub('[^0-9]', '', s))
    return None

def spans(counts, gap):
    import numpy as np
    pos = np.flatnonzero(counts)
    return [(int(g[0]),int(g[-1])+1) for g in np.split(pos, np.flatnonzero(np.diff(pos)>gap)+1) if len(g)>1]

def cells(image):
    import cv2
    import numpy as np
    img = ImageOps.autocontrast(image.convert('L'))
    if img.width < 620 and img.height <= 1800: img = img.resize((img.width*2,img.height*2),Image.Resampling.BICUBIC)
    def mask(page):
        return cv2.threshold(np.array(page),0,1,cv2.THRESH_BINARY_INV|cv2.THRESH_OTSU)[1]
    def score(angle):
        counts = mask(img.rotate(angle, resample=Image.Resampling.BILINEAR,fillcolor=255)).sum(axis=1)
        return float(counts.var())
    angle = max([0]+[i/2 for i in range(-8,9) if i],key=score)
    if angle: img = img.rotate(angle, resample=Image.Resampling.BILINEAR,fillcolor=255)
    bw = mask(img)
    rows,boxes = [],[]
    for y,z in spans(bw.sum(axis=1),max(4,img.width//90)):
        row=[]
        for x,w in reversed(spans(bw[y:z].sum(axis=0),max(12,img.width//22))):
            if len(boxes)>=450 or w-x>90*(z-y+12): raise ValueError('invalid layout')
            row.append(len(boxes))
            boxes.append(img.crop((max(0,x-9),max(0,y-7),min(img.width,w+9),min(img.height,z+7))))
        if row: rows.append(row)
    return rows,boxes

@lru_cache(maxsize=1)
def reader():
    from ketab_ocr import KetabOCR
    path = Path(os.environ.get('KETAB_OCR_MODEL', ''))
    if not path.is_file() or hashlib.sha256(path.read_bytes()).hexdigest()!=MODEL_SHA256:
        raise OSError('missing verified OCR model')
    model = KetabOCR(path,threads=2)
    return lambda crops: model.read_many(crops,split=False)

FIELDS = {'جمعخرید':'subtotal','جمعکل':'subtotal','جمعاقلام':'subtotal','تخفیف':'discount',
          'تخفیفکل':'discount','قابلپرداخت':'total','مبلغقابلپرداخت':'total','مبلغپرداختی':'total'}
HEADERS = {'نامکالا','شرحکالا','کالا'}
UNITS = {'ریال','تومان'}

def retry_labels(layout, crops, lines, read):
    targets=[]
    for i,row in enumerate(lines):
        key=normalize(row[0]).replace(' ','')
        if len(row)==2 and key not in FIELDS:
            targets.append((i,0,FIELDS))
        if len(row)==3 and key in FIELDS and FIELDS[key]=='total' and normalize(row[1]) not in UNITS:
            targets.append((i,1,UNITS))
    if not targets: return []
    selected=[crops[layout[i][j]] for i,j,_ in targets]
    second=read([im.resize((int(im.width*1.5),int(im.height*1.5)),Image.Resampling.LANCZOS) for im in selected])
    changes=[]
    for (i,j,valid),text in zip(targets,second):
        if normalize(text).replace(' ','') in valid:
            changes.append([i,j,lines[i][j],text])
            lines[i][j]=text
    return changes

def draft(lines):
    result = dict(unit=None,subtotal=None,discount=0,total=None,rows=[],warnings=[])
    issues=result['warnings']
    started=False
    seen=set()
    for row in lines:
        label=normalize(row[0]).replace(' ','')
        if label in HEADERS:
            if started: issues.append('multiple tables')
            started=True
            if [normalize(v).replace(' ','') for v in row[1:]] not in (['تعداد','قیمتکل'],['تعداد','مبلغ'],['تعداد','قیمتواحد','قیمتکل']):
                issues.append('check column order')
            continue
        if not started: continue
        field=FIELDS.get(label)
        if field:
            if len(row)!=(3 if field=='total' else 2): issues.append('check summary')
            if field in seen: issues.append('duplicate '+field)
            seen.add(field)
            result[field]=money(row[-1]) if len(row)>1 else None
            if field=='total' and len(row)==3 and normalize(row[1]) in UNITS:
                result['unit']=normalize(row[1])
            if result[field] is None: issues.append('invalid '+field)
        elif len(row) in (3,4) and not seen:
            qty=normalize(row[1])
            q=int(qty) if re.fullmatch('[1-9][0-9]{0,7}',qty) else None
            amount=money(row[-1])
            if len(row)==4 and (not q or not money(row[2]) or q*money(row[2])!=amount): issues.append('unit price mismatch')
            result['rows'].append([normalize(row[0]),q,amount])
            if not label or not q or not amount: issues.append('check item')
        else: issues.append('unrecognized line')
    if not result['rows']: issues.append('missing table')
    if not result['unit']: issues.append('check currency')
    if not result['total'] or not result['subtotal']: issues.append('check totals')
    if sum(x[2] or 0 for x in result['rows'])!=result['subtotal']: issues.append('item sum mismatch')
    if (result['subtotal'] or 0)-(result['discount'] or 0)!=result['total']: issues.append('payment mismatch')
    result['warnings']=sorted(set(issues))
    return result

GRID_SUMMARIES = {
    **FIELDS, 'مبلغپرداختشده':'total', 'مالیات':'tax', 'مالیاتوعوارض':'tax', 'هزینهخدمات':'tax',
}


def reconcile_grid(result, choices):
    """Only suggest a complete, unique combination supported by both printed totals."""
    subtotal, paid = result['subtotal'], result['total']
    discount, tax = result['discount'], result['tax']
    if (not subtotal or not paid or tax is None or discount is None
            or subtotal - discount + tax != paid or not all(choices)):
        return
    from itertools import product
    from math import prod
    if prod(map(len, choices)) > 512:
        return
    match = None
    for proposal in product(*choices):
        if sum(amount for _, amount in proposal) != subtotal:
            continue
        if match is not None:
            return
        match = proposal
    if match:
        for row, (qty, amount) in zip(result['rows'], match):
            row[1:] = [qty, amount]


def grid_draft(image, read):
    from app.services.receipt_grid import bands, numeric_views, summary_lines, text_lines

    groups = []
    summaries = []
    crops = []
    table = bands(image)
    if not table and 400 <= image.width < 1200 and image.height <= image.width * 2.5:
        # Thin rules may disappear on a reduced phone image. Retry geometry only,
        # without sending a second batch through the reader.
        table = bands(image.resize((1280, round(1280*image.height/image.width)), Image.Resampling.BICUBIC))
    for band in table:
        row = []
        stems = []
        for index, cell in enumerate(band[:4]):
            if index in (1, 2):
                pairs, stem = numeric_views(cell, quantity=index == 2)
                stems.append(stem)
            else:
                pairs = list(text_lines(cell, description=index == 3))
            if len(crops) + 2 * len(pairs) > 480:
                return None
            row.append(len(pairs))
            crops.extend(view for pair in pairs for view in pair)
        groups.append((row, stems))
        summaries.append(band[4])
    if not crops:
        return None
    texts = iter(map(normalize, read(crops)))

    def numbers(cell, quantity=False):
        def parse(value):
            if quantity:
                return int(value) if re.fullmatch(r'[1-9][0-9]{0,2}', value) else None
            return money(value.replace('.', ','))
        return [{n for pair in cell if (n := parse(pair[view])) is not None} for view in (0, 1)]

    def agreed(options):
        first, second = options
        return next(iter(first)) if len(first) == 1 and first == second else None

    def persian(text):
        return len(re.findall(r'[آ-ی]', text))

    result = dict(unit=None, subtotal=None, discount=0, tax=0, total=None, rows=[], warnings=['review photographed table'])
    seen = set()
    started = False
    summary_budget = 60
    choices = []
    for (groups_in_row, stems), summary_image in zip(groups, summaries):
        price, each, count, desc = [[(next(texts), next(texts)) for _ in range(n)] for n in groups_in_row]
        labels = {re.sub(r'[^آ-ی]', '', t) for pair in desc for t in pair}
        fields = {GRID_SUMMARIES[t] for t in labels if t in GRID_SUMMARIES}
        if any(t.endswith('کلقبلازتخفیف') for t in labels):
            fields.add('subtotal')
        if any(t.startswith('م') and t.endswith('پرداختشده') and len(t) <= 16 for t in labels):
            fields.add('total')
        if fields and started:
            if len(fields) == 1:
                field, = fields
                amount_views = [view for pair in summary_lines(summary_image) for view in pair]
                if 0 < len(amount_views) <= min(18, summary_budget):
                    summary_budget -= len(amount_views)
                    amount_text = iter(map(normalize, read(amount_views)))
                    value = agreed(numbers(list(zip(amount_text, amount_text))))
                else:
                    value = None
                # A subtotal caption without a number can introduce the summary.
                if value is not None or 'جمعاقلام' not in labels:
                    result[field] = value if field not in seen else None
                    if value is None or field in seen:
                        result['warnings'].append('check summary')
                    seen.add(field)
            continue
        if seen or (labels & HEADERS):
            continue
        price_candidates = numbers(price)
        unit_price_candidates = numbers(each)
        count_candidates = numbers(count, quantity=True)
        quantity = agreed(count_candidates)
        unit_price = agreed(unit_price_candidates)
        amount = agreed(price_candidates)
        title = []
        for pair in desc:
            # Barcodes can be misread as words; reject lines dominated by long codes.
            options = [t for t in pair if persian(t) >= 3 and not re.search(r'\d{7,}', t)
                       and not re.search(r'[A-Za-z]{2,}', t)]
            if options:
                title.append(options[0])
        if not any(price_candidates + unit_price_candidates):
            continue
        if amount is None and quantity is not None and unit_price is not None:
            expected = quantity * unit_price
            if expected in price_candidates[0] | price_candidates[1]:
                amount = expected
        printed_amount = amount
        if quantity and unit_price and amount is not None and quantity * unit_price != amount:
            quantity = amount = None
        quantities = set.union(*count_candidates)
        prices = set.union(*unit_price_candidates)
        if stems[0]:
            prices.update(int('1' + str(n)[1:]) for n in tuple(prices) if str(n).startswith('6'))
        if stems[1] and 6 in quantities:
            quantities.add(1)
            if quantity == 6:
                quantity = None
        choices.append({(q, q*p) for q in quantities for p in prices
                        if 0 < q*p <= 9_999_999_999_999 and (printed_amount is None or printed_amount == q*p)})
        result['rows'].append([' '.join(title)[:120], quantity, amount])
        started = True

    if len(result['rows']) < 2 or not seen:
        return None
    reconcile_grid(result, choices)
    for row in result['rows']:
        # Counts from tiny cells can be wrong even when both OCR passes agree.
        # Do not carry them into inventory without a corroborating amount.
        if row[2] is None:
            row[1] = None
    result['warnings'] = sorted(set(result['warnings']))
    # Currency must come from the review, never from stock units or price magnitude.
    return result


def scan(data: bytes):
    if not _busy.acquire(blocking=False):
        raise AppError('OCR_BUSY', 'اسکن دیگری در حال انجام است. دوباره تلاش کنید.', 429)
    try:
        try:
            with Image.open(BytesIO(data),formats=['PNG','JPEG','WEBP']) as img:
                if img.width*img.height>16000000 or min(img.size)<100 or getattr(img,'is_animated',False):
                    raise ValueError('image size')
                image=ImageOps.exif_transpose(img)
                image.thumbnail((1600,3600))
        except (ValueError, OSError, Image.DecompressionBombError):
            raise AppError('OCR_IMAGE', 'عکس فاکتور معتبر نیست یا بیش از حد بزرگ است.', 422) from None
        try:
            read=reader()
        except (ImportError, OSError):
            raise AppError('OCR_UNAVAILABLE', 'خواندن فاکتور فعلاً در دسترس نیست.', 503) from None
        try:
            layout,crops=cells(image)
            result = None
            if any(len(row) >= 3 for row in layout):
                raw=read(crops)
                lines=[[raw[idx] for idx in row] for row in layout]
                retry_labels(layout,crops,lines,read)
                result=draft(lines)
        except (ValueError,IndexError,RuntimeError):
            result = None
        if not result or not result['rows']:
            try:
                result = grid_draft(image, read)
            except (ValueError, IndexError, RuntimeError):
                result = None
        if not result or not result['rows'] or len(result['rows']) > 100:
            raise AppError('OCR_UNREADABLE', 'ردیف‌های فاکتور خوانده نشد. عکس واضح‌تری بگیرید.', 422) from None
        return {**result,'image_key':hashlib.sha256(data).hexdigest()}
    finally:
        _busy.release()
