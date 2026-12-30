import { useContext, useEffect, useRef, useState } from 'react';
import { FeatureContext } from '@/app/useFeatureAccess';
import { denial } from '@/shared/lib/featureGate';
import type { ReceiptEntry } from '@/domain/shopping/receipt';
import { useApp } from '@/app/providers/AppProvider';
import { useToast } from '@/app/providers/ToastProvider';
import { CATEGORIES } from '@/domain/category/category.catalog';
import { packHint, packUnits, quantity, stockDelta, whole, suggestItem, type ListMatch, type Match, type Pack, type Purchase, type ReceiptService, type Scan } from '@/domain/shopping/receipt';
import { INVENTORY_UNIT_OPTIONS } from '@/domain/inventory/inventory.units';
import { Modal } from '@/shared/ui/Modal';
import { JalaliDateInput } from '@/shared/ui/Form';
import { formatISO, isoToJalali, jalaliToIso, parse } from '@/shared/lib/jalali';
import { tehranTodayIso } from '@/shared/lib/useTehranDay';
import { toFa } from '@/shared/lib/digits';
import { isAppError } from '@/shared/lib/appError';
import './ReceiptScanner.css';

type Props = { service: ReceiptService; offline: boolean };
type Line = { title: string; qty: string; price: string; stock: string; unit: string; pack?: Pack | null; match?: ListMatch };
const display = (n: number | null) => n == null ? '' : n.toLocaleString('fa-IR');
const blank = (): Line => ({title:'', qty:'۱', price:'', stock:'', unit:''});
const unitName = (unit: string | null) => INVENTORY_UNIT_OPTIONS.find(o => o.value === unit)?.label ?? unit;
const targetUnit = (row: Line) => row.unit.trim() || null;

function PackEditor({row, change}: {row: Line; change: (pack: Pack | null) => void}) {
  const unit = targetUnit(row);
  const { units, scale } = packUnits(unit);
  const suggested = packHint(row.title, unit);
  const pack = row.pack;
  const source = pack?.unit ?? units[scale === 1000 ? 1 : 0];
  const delta = stockDelta(row.qty, unit, pack);
  const setSize = (size: string) => change({size, unit: source});
  return <div className="receipt-pack">
    <div className="receipt-pack-actions">
      <button type="button" aria-pressed={pack === null} onClick={() => change(null)}>همان مقدار فاکتور</button>
      {suggested && <button type="button" onClick={() => change({...suggested, size:toFa(suggested.size).replace('.', '٫')})}>
        پیشنهاد از نام کالا: {display(Number(suggested.size))} {unitName(suggested.unit)}
      </button>}
    </div>
    <div className={units.length > 1 ? 'receipt-pair' : undefined}>
      <label>محتوای هر بسته {units.length === 1 && unit && <>({unitName(unit)})</>}
        <input dir="ltr" inputMode={units.length === 1 ? 'numeric' : 'decimal'}
          placeholder="مقدار دلخواه" value={pack?.size ?? ''} onChange={e => setSize(e.target.value)}/>
      </label>
      {units.length > 1 && <label>واحد بسته
        <select value={source ?? ''} onChange={e => change({size: pack?.size ?? '', unit:e.target.value})}>
          {units.map(u => <option key={u} value={u ?? ''}>{unitName(u)}</option>)}
        </select>
      </label>}
    </div>
    {units.length === 1 && <div className="receipt-pack-actions">
      {[6,9,12,15,20,30].map(n => <button type="button" key={n} aria-pressed={Number(quantity(pack?.size ?? '')) === n}
        onClick={() => setSize(toFa(n))}>{toFa(n)}</button>)}
    </div>}
    {pack === undefined ? <small>مقدار فاکتور را انتخاب کن یا محتوای هر بسته را بنویس.</small>
      : delta === null ? <small className="receipt-warn">تعداد بسته‌ها باید عدد صحیح باشد. محتوای هر بسته را بررسی کن یا واحد کوچک‌تری برای انبار انتخاب کن.</small>
      : <p aria-live="polite">افزایش موجودی: <strong>{display(delta)} {unitName(unit)}</strong></p>}
  </div>;
}

function errorText(error: unknown) {
  const code = isAppError(error) ? error.serverCode : '';
  switch (code) {
    case 'OCR_UNAVAILABLE': return /* @copy-text receipt.unavailable */ 'اسکن فاکتور فعلاً در دسترس نیست. کمی بعد دوباره تلاش کن.';
    case 'OCR_BUSY': return /* @copy-text receipt.busy */ 'اسکن دیگری در حال انجام است. کمی بعد دوباره تلاش کن.';
    case 'OCR_UNREADABLE': case 'OCR_IMAGE': return /* @copy-text receipt.image */ 'ردیف‌ها خوانده نشدند. یک عکس واضح از کل فاکتور چاپی بگیر.';
    case 'DUPLICATE': return /* @copy-text receipt.existing */ 'این کالا از قبل در انبار هست. از فهرست انبار انتخابش کن.';
    case 'RECEIPT_CHANGED': return /* @copy-text receipt.changed */ 'اطلاعات تغییر کرده است. به ویرایش برگرد و هزینه‌ها و موجودی را دوباره بررسی کن.';
    case 'RECEIPT_DUPLICATE': return /* @copy-text receipt.duplicate */ 'این تصویر قبلاً ثبت شده است. هزینه و موجودی دوباره ثبت نشدند.';
    case 'RECEIPT_PACK': return /* @copy-text receipt.pack */ 'تعداد بسته‌ها، محتوای هر بسته و واحد انبار را بررسی کن.';
    default: return /* @copy-text receipt.failed */ 'نتیجه دریافت نشد. اتصال و اطلاعات را بررسی کن و دوباره تلاش کن.';
  }
}

export function ReceiptScanner(props: Props) {
  const [open, setOpen] = useState(false);
  const { member } = useApp();
  return <>
    <button type="button" className="receipt-open" onClick={() => setOpen(true)}>
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M3 8V4h4m10 0h4v4M3 16v4h4m10 0h4v-4M7 9h10M7 12h10M7 15h6"/>
      </svg>اسکن فاکتور خرید
    </button>
    {open && member && <ReceiptReview key={member.id} {...props} entry="shopping" close={() => setOpen(false)} />}
  </>;
}

type ReviewProps = Props & {
  entry: ReceiptEntry;
  close: () => void;
  onConfirmed?: () => void;
  onSaved?: () => Promise<void>;
};

export function ReceiptReview({ service, offline, entry, close, onConfirmed, onSaved }: ReviewProps) {
  const { member, accounts, inventory, shoppingLists, refreshData } = useApp();
  const access = useContext(FeatureContext);
  const expense = entry === 'transactions';
  const [scan, setScan] = useState<Scan>();
  const canMatchList = (expense ? scan?.shopping === true : scan?.shopping !== false) && !denial(access,'shopping',true);
  const canStock = scan?.stock && !denial(access,'inventory',true);
  const [listId, setListId] = useState('');
  const list = canMatchList ? shoppingLists.find(l => l.id === listId) : undefined;
  const { show } = useToast();
  const [picture, setPicture] = useState('');
  const [rows, setRows] = useState<Line[]>([]);
  const [date, setDate] = useState(() => formatISO(isoToJalali(tehranTodayIso())));
  const [unit, setUnit] = useState<Scan['unit']>(null);
  const [discount, setDiscount] = useState('');
  const [tax, setTax] = useState('۰');
  const [paid, setPaid] = useState('');
  const [account, setAccount] = useState('');
  const [category, setCategory] = useState('shopping');
  const [choices, setChoices] = useState<Match[] | null>(null);
  const [choice, setChoice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [checked, setChecked] = useState(false);
  const top = useRef<HTMLDivElement>(null);
  const errorBox = useRef<HTMLParagraphElement>(null);
  const inFlight = useRef(false);
  const total = whole(paid);
  const sum = rows.reduce((value,r) => value + whole(r.price), 0);
  const selected = rows.filter(row => row.stock);
  const linked = rows.flatMap(row => row.match ? [row.match] : []);
  const taken = new Set(linked.map(m => m.id));
  const invalidList = linked.length !== taken.size || linked.some(m => {
    const item = list?.items.find(it => it.id === m.id);
    return !item || item.boughtAt || item.title !== m.title || item.unit !== m.unit || item.qty !== m.qty ||
      item.checked !== m.checked || !quantity(m.bought) || Number(quantity(m.bought)) > m.qty;
  });
  const stock = (id: string) => canStock && id ? inventory.find(item => item.id === id) : undefined;
  const changes = new Map<string, {title:string; unit:string | null; before:number; added:number}>();
  let invalidStock = selected.length > 0 && !canStock;
  selected.forEach((row, index) => {
    const item = stock(row.stock);
    const key = item?.id ?? `create-${index}`;
    const unit = targetUnit(row);
    const delta = stockDelta(row.qty, unit, row.pack);
    if (delta === null || (row.stock === 'create' ? !unit : !item || item.unit !== unit)) {
      invalidStock = true;
      return;
    }
    const added = Math.round(((changes.get(key)?.added ?? 0) + delta) * 100) / 100;
    const before = item?.quantity ?? 0;
    if (before + added > 99_999_999) invalidStock = true;
    changes.set(key, {title: item?.title ?? row.title, unit, before, added});
  });
  const accountName = (id: string | null) => accounts.find(a => a.id === id)?.title;
  const day = parse(date);
  const query = day && unit && total > 0 ? {day:jalaliToIso(day), unit, total} : null;
  const mismatch = !Number.isFinite(sum) || sum < whole(discount) || sum - whole(discount) + whole(tax) !== total;
  const invalid = invalidList || invalidStock || !rows.length || rows.some(row => !row.title.trim() || !quantity(row.qty) ||
    !Number.isFinite(whole(row.price)));
  useEffect(() => () => { if (picture) URL.revokeObjectURL(picture); }, [picture]);
  useEffect(() => { top.current?.focus(); }, [scan, choices]);
  useEffect(() => { if (error) errorBox.current?.focus(); }, [error]);

  async function run(task: () => Promise<void>) {
    if (offline || inFlight.current) return;
    inFlight.current = true;
    setBusy(true); setError('');
    try { await task(); }
    catch (e) { setError(errorText(e)); }
    finally { inFlight.current = false; setBusy(false); }
  }
  function read(file?: File) {
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) {
      setError(/* @copy-text receipt.size */ 'حجم عکس باید حداکثر ۸ مگابایت باشد.');
      return;
    }
    void run(async () => {
      const data = await service.scan(file, entry);
      setPicture(URL.createObjectURL(file));
      setRows(data.rows.map(([title,qty,price]) => ({...blank(),title,qty:qty ? toFa(qty) : '',price:display(price)})));
      setPaid(display(data.total)); setDiscount(display(data.discount)); setTax(display(data.tax === undefined ? 0 : data.tax)); setUnit(data.unit); setScan(data);
    });
  }
  function review() {
    if (invalidList) {
      setError(/* @copy-text receipt.listReview */ 'قلم لیست یا مقدار خرید را دوباره بررسی کن. مقدار خرید نباید بیشتر از مقدار لیست باشد.');
      return;
    }
    if (invalidStock) {
      setError(/* @copy-text receipt.stockReview */ 'برای هر قلم انبار، واحد و مقدار ورودی را مشخص کن. اگر بسته‌ای نیست، «همان مقدار فاکتور» را انتخاب کن.');
      return;
    }
    if (!scan || !query || mismatch || invalid || (scan.warnings.length && !checked)) {
      setError(/* @copy-text receipt.review */ 'نام و مقدار کالاها، واحد پول و مبلغ پرداختی را بررسی کن. جمع ردیف‌ها پس از کسر تخفیف و افزودن مالیات یا هزینهٔ خدمات باید با مبلغ پرداختی برابر باشد.');
      return;
    }
    void run(async () => {
      setChoice('');
      setChoices(scan.finance ? await service.matches(query, entry) : []);
    });
  }
  function save() {
    if (!scan || !choices || !choice || !query || invalid || mismatch) return;
    const mode = choice === 'new' || choice === 'stock' ? choice : 'link';
    const input: Purchase = {
      ...query, mode, image_key: scan.image_key, confirmed: true, list_id:linked.length ? listId : null,
      transaction_id: mode === 'link' ? choice : null,
      account_id: mode === 'new' && account ? account : null, category: mode === 'new' ? category : 'shopping',
      seen_matches: choices.map(m => m.id), tax: whole(tax), discount: whole(discount),
      rows: rows.map(row => ({ title: row.title.trim(), quantity: quantity(row.qty), amount: whole(row.price),
        match: row.match && {...row.match, bought:quantity(row.match.bought)},
        create_stock: row.stock === 'create', inventory_id: stock(row.stock)?.id ?? null,
        inventory_unit: targetUnit(row), pack: row.stock && row.pack ? {...row.pack, size:quantity(row.pack.size)} : null })),
    };
    void run(async () => {
      const result = await service.confirm(input, entry);
      (onConfirmed ?? close)();
      show(result.replayed ? /* @copy-text receipt.replayed */ 'این خرید قبلاً ثبت شده بود.' :
        mode === 'link' ? /* @copy-text receipt.linked */ 'فاکتور به هزینهٔ قبلی وصل شد.' :
        mode === 'stock' ? /* @copy-text receipt.stock */ 'موجودی انبار بدون ثبت هزینه تغییر کرد.' :
        /* @copy-text receipt.saved */ 'خرید و هزینه ثبت شد.');
      await refreshData().then(() => onSaved?.()).catch(() => show(/* @copy-text receipt.refresh */ 'خرید ثبت شد. برای دیدن تغییرات، صفحه را تازه کن.'));
    });
  }
  function update(index: number, patch: Partial<Line>) {
    setError('');
    setRows(prev => prev.map((r,i) => i===index ? {...r,...patch} : r));
  }
  function link(index: number, id: string) {
    const item = list?.items.find(it => it.id === id);
    if (!item) return update(index,{match:undefined});
    const {title, qty, unit, checked} = item;
    // A package count on the receipt may represent a different unit from the list.
    // Do not default to closing a whole item when only part may have been bought.
    const row = rows[index];
    const amount = row.stock && targetUnit(row) === unit
      ? stockDelta(row.qty, unit, row.pack) : Number(quantity(row.qty));
    const bought = amount ? toFa(Math.min(qty,amount)) : '';
    update(index,{match:{id, title, qty, unit, checked, bought}});
  }
  return <Modal open onClose={() => { if (!busy) close(); }} title={choices ? /* @copy-text receipt.method */ 'روش ثبت خرید' :
    scan ? /* @copy-text receipt.reviewTitle */ 'بررسی فاکتور' : /* @copy-text receipt.scanTitle */ 'اسکن فاکتور خرید'}>
    <div className="receipt" ref={top} tabIndex={-1}>
      {offline && <p role="alert">برای اسکن و ثبت خرید به اینترنت وصل شو.</p>}
      {error && <p role="alert" tabIndex={-1} ref={errorBox}>{error}</p>}
      {busy && <p role="status">در حال پردازش…</p>}
      <fieldset disabled={busy || offline}>
        {!scan ? <>
          <p>از کل فاکتور چاپی عکس بگیر. عکس برای خواندن به سرور خانه‌یار فرستاده می‌شود و ذخیره نمی‌شود.</p>
          <label className="receipt-file">گرفتن عکس با دوربین<input type="file" capture="environment" accept="image/jpeg,image/png,image/webp" onChange={e => {read(e.target.files?.[0]); e.target.value='';}} /></label>
          <label className="receipt-file">انتخاب از گالری<input type="file" accept="image/jpeg,image/png,image/webp" onChange={e => {read(e.target.files?.[0]); e.target.value='';}} /></label>
          <small>حداکثر ۸ مگابایت، با فرمت JPEG، PNG یا WebP</small>
        </> : !choices ? <>
          <details><summary>مشاهدهٔ عکس فاکتور</summary><img src={picture} alt="عکس فاکتور خرید" /></details>
          {scan.warnings.length > 0 && <p className="receipt-warn">نام و تعداد کالاها، واحد پول و مبلغ‌ها را با عکس تطبیق بده. خانه‌های خالی را از روی فاکتور کامل کن.</p>}
          <div className="receipt-pair"><div>تاریخ خرید<JalaliDateInput value={date} onChange={setDate} aria-label="تاریخ خرید" /></div>
            <label>واحد فاکتور<select value={unit ?? ''} onChange={e => setUnit(e.target.value as Scan['unit'])}>
              <option value="" disabled>انتخاب کن</option><option value="تومان">تومان</option><option value="ریال">ریال</option>
            </select></label></div>
          {canMatchList && (listId || shoppingLists.some(l => l.items.length)) && <label>تطبیق با لیست خرید (اختیاری)
            <select value={listId} onChange={e => {setListId(e.target.value); setRows(rows.map(r => ({...r, match:undefined}))); setError('');}}>
              <option value="">خرید مستقل</option>
              {shoppingLists.filter(l => l.items.length).map(l => <option key={l.id} value={l.id}>{l.title}</option>)}
            </select>
          </label>}
          {list && <small>فقط اقلامی که انتخاب می‌کنی از لیست کم می‌شوند. افزودن به انبار انتخاب جداگانه‌ای دارد.</small>}
          {rows.map((row,i) => {
            const hint = list && !row.match && suggestItem(row.title,list.items);
            const match = row.match;
            return <div className="receipt-row" key={i}>
            <div className="receipt-heading"><strong>قلم {toFa(i+1)}</strong><button type="button" onClick={() => setRows(rows.filter((_,j) => j!==i))}>حذف ردیف</button></div>
            <label>نام کالا<input value={row.title} maxLength={120} onChange={e => update(i,{title:e.target.value,match:undefined})}/></label>
            <div className="receipt-pair"><label>تعداد یا مقدار<input inputMode="decimal" dir="ltr" value={row.qty} onChange={e => update(i,{qty:e.target.value,match:undefined})}/></label>
              <label>قیمت کل ردیف<input inputMode="numeric" dir="ltr" value={row.price} onChange={e => update(i,{price:e.target.value})}/></label></div>
            {list && <div className="receipt-pack">
              {hint && !taken.has(hint.id) && <button type="button" onClick={() => link(i,hint.id)}>تأیید پیشنهاد: {hint.title} · {display(hint.qty)} {hint.unit}</button>}
              <label>قلم متناظر در لیست<select value={match?.id ?? ''} onChange={e => link(i,e.target.value)}>
                <option value="">خارج از لیست</option>
                {list.items.map(item => <option key={item.id} value={item.id} disabled={taken.has(item.id) && match?.id!==item.id}>{item.title} · {display(item.qty)} {item.unit}</option>)}
              </select></label>
              {match && <label>مقدار کسر از لیست {match.unit}<input inputMode="decimal" dir="ltr" value={match.bought} onChange={e=>update(i,{match:{...match,bought:e.target.value}})}/></label>}
            </div>}
            {canStock && <label>افزودن به انبار<select value={row.stock} onChange={e => update(i,{stock:e.target.value,unit:stock(e.target.value)?.unit ?? '',pack:undefined})}>
              <option value="">به انبار اضافه نشود</option><option value="create">ساخت قلم جدید در انبار</option>
              {inventory.map(item => <option key={item.id} value={item.id}>{item.title}{item.unit ? ` · ${item.unit}` : ''}</option>)}
            </select></label>}
            {row.stock==='create' && <label>واحد موجودی<input maxLength={20} value={row.unit} placeholder="مثلاً عدد، گرم یا لیتر" onChange={e => update(i,{unit:e.target.value,pack:undefined})}/></label>}
            {row.stock && (row.stock !== 'create' || row.unit.trim()) && <PackEditor row={row} change={pack => update(i,{pack})}/>}
          </div>;})}
          {rows.length<100 && <button type="button" onClick={() => setRows([...rows,blank()])}>افزودن ردیف</button>}
          <div className="receipt-pair"><label>تخفیف<input dir="ltr" inputMode="numeric" value={discount} onChange={e => setDiscount(e.target.value)}/></label>
            <label>مالیات، عوارض یا هزینهٔ خدمات<input dir="ltr" inputMode="numeric" value={tax} onChange={e => setTax(e.target.value)}/></label></div>
          <label>مبلغ پرداختی {unit}<input dir="ltr" inputMode="numeric" value={paid} onChange={e => setPaid(e.target.value)}/></label>
          {Number.isFinite(sum) && <p>جمع ردیف‌ها: {display(sum)} {unit}</p>}
          {mismatch && <p className="receipt-warn">جمع ردیف‌ها پس از کسر تخفیف و افزودن مالیات یا هزینهٔ خدمات با مبلغ پرداختی هم‌خوانی ندارد.</p>}
          {scan.warnings.length>0 && <label className="receipt-choice"><input type="checkbox" checked={checked} onChange={e => setChecked(e.target.checked)}/>ردیف‌ها و مبلغ را با عکس بررسی کردم.</label>}
          <button className="btn-primary" type="button" onClick={review}>ادامه و بررسی هزینه‌ها</button>
        </> : <>
          <div className="receipt-sum"><strong>{display(total)} {unit}</strong><span>{date}</span></div>
          {list && <div className="receipt-stock-summary">
            <strong>تغییر لیست پس از تأیید: {list?.title}</strong>
            {linked.map(m => <p key={m.id}>{m.title} · کسر: {display(Number(quantity(m.bought)))} {m.unit} · باقی‌مانده: {display(m.qty-Number(quantity(m.bought)))} {m.unit}</p>)}
            <small>ردیف‌های خارج از لیست: {toFa(rows.length-linked.length)}</small>
            {invalidList && <p role="alert">لیست تغییر کرده است. به ویرایش فاکتور برگرد.</p>}
          </div>}
          {choices.length>0 && <><p>احتمالاً این خرید قبلاً ثبت شده. برای اتصال، هزینهٔ درست را انتخاب کن.</p>
            {choices.map(m => <label className="receipt-choice" key={m.id}>
              <input type="radio" name="receipt" value={m.id} checked={choice===m.id} disabled={m.linked} onChange={() => setChoice(m.id)}/>
              <span>اتصال به هزینهٔ قبلی<br/>{formatISO(isoToJalali(m.day))} {m.time && toFa(m.time)} {accountName(m.account_id)}
                {m.linked && <small>این هزینه قبلاً به خرید وصل شده است.</small>}</span>
            </label>)}
          </>}
          {scan.finance && <label className="receipt-choice"><input type="radio" name="receipt" value="new" checked={choice==='new'} onChange={() => setChoice('new')}/>ثبت به‌عنوان هزینهٔ جدید</label>}
          {choice==='new' && <>
            {scan.accounts && <label>حساب پرداخت‌کننده<select value={account} onChange={e=>setAccount(e.target.value)}>
              <option value="">بدون حساب</option>{accounts.filter(a=>a.memberId===member?.id).map(a=><option key={a.id} value={a.id}>{a.title}</option>)}
            </select></label>}
            <label>دستهٔ هزینه<select value={category} onChange={e=>setCategory(e.target.value)}>{CATEGORIES.filter(c=>c.type==='expense').map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
          </>}
          {canStock && !expense && <label className="receipt-choice"><input type="radio" name="receipt" value="stock" disabled={!selected.length} checked={choice==='stock'} onChange={()=>setChoice('stock')}/>فقط افزودن اقلام به انبار</label>}
          {canStock && (selected.length ? <div className="receipt-stock-summary">
            <strong>تغییر موجودی پس از تأیید</strong>
            {Array.from(changes, ([key, item]) => <div key={key}>
              <strong>{item.title}</strong>
              <p>موجودی فعلی: {display(item.before)} {unitName(item.unit)}</p>
              <p>مقدار خرید: {display(item.added)} {unitName(item.unit)}</p>
              <p>موجودی جدید: {display(item.before + item.added)} {unitName(item.unit)}</p>
            </div>)}
            {invalidStock && <p role="alert">موجودی یا واحد کالا تغییر کرده است. به ویرایش فاکتور برگرد.</p>}
          </div> : <small>برای افزودن به انبار، در ویرایش فاکتور مقصد هر قلم را مشخص کن.</small>)}
          {!scan.finance && !scan.stock && <p>دسترسی ثبت هزینه و تغییر انبار فعال نیست.</p>}
          <button type="button" onClick={()=>{setChoices(null);setError('');}}>ویرایش فاکتور</button>
          <button type="button" className="btn-primary" disabled={!choice || invalid} onClick={save}>تأیید و ثبت خرید</button>
        </>}
      </fieldset>
      <button type="button" disabled={busy} onClick={close}>انصراف</button>
    </div>
  </Modal>;
}
