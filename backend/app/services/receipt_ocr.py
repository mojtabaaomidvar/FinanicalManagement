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
            raw=read(crops) if crops else []
            lines=[[raw[idx] for idx in row] for row in layout]
            retry_labels(layout,crops,lines,read)
            result=draft(lines)
            if not result['rows'] or len(result['rows'])>100:
                raise ValueError('missing table')
        except (ValueError,IndexError,RuntimeError):
            raise AppError('OCR_UNREADABLE', 'ردیف‌های فاکتور خوانده نشد. عکس واضح‌تری بگیرید.', 422) from None
        return {**result,'image_key':hashlib.sha256(data).hexdigest()}
    finally:
        _busy.release()
