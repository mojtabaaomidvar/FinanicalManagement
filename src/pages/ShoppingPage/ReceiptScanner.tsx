import { useEffect, useRef, useState } from 'react';
import { useApp } from '@/app/providers/AppProvider';
import { useToast } from '@/app/providers/ToastProvider';
import { CATEGORIES } from '@/domain/category/category.catalog';
import { quantity, whole, type Match, type Purchase, type ReceiptService, type Scan } from '@/domain/shopping/receipt';
import { Modal } from '@/shared/ui/Modal';
import { JalaliDateInput } from '@/shared/ui/Form';
import { formatISO, isoToJalali, jalaliToIso, parse } from '@/shared/lib/jalali';
import { tehranTodayIso } from '@/shared/lib/useTehranDay';
import { toFa } from '@/shared/lib/digits';
import { isAppError } from '@/shared/lib/appError';
import './ReceiptScanner.css';

type Props = { service: ReceiptService; offline: boolean };
type Line = { title: string; qty: string; price: string; stock: string; unit: string };
const display = (n: number | null) => n == null ? '' : n.toLocaleString('fa-IR');
const blank = (): Line => ({title:'', qty:'۱', price:'', stock:'', unit:''});

function errorText(error: unknown) {
  const code = isAppError(error) ? error.serverCode : '';
  switch (code) {
    case 'OCR_UNAVAILABLE': return /* @copy-text receipt.unavailable */ 'اسکن فاکتور فعلاً در دسترس نیست. کمی بعد دوباره تلاش کن.';
    case 'OCR_BUSY': return /* @copy-text receipt.busy */ 'اسکن دیگری در حال انجام است. کمی بعد دوباره تلاش کن.';
    case 'OCR_UNREADABLE': case 'OCR_IMAGE': return /* @copy-text receipt.image */ 'ردیف‌ها خوانده نشدند. یک عکس واضح از کل فاکتور چاپی بگیر.';
    case 'DUPLICATE': return /* @copy-text receipt.existing */ 'این کالا از قبل در انبار هست. از فهرست انبار انتخابش کن.';
    case 'RECEIPT_CHANGED': return /* @copy-text receipt.changed */ 'اطلاعات تغییر کرده است. به ویرایش برگرد و هزینه‌ها و موجودی را دوباره بررسی کن.';
    case 'RECEIPT_DUPLICATE': return /* @copy-text receipt.duplicate */ 'این تصویر قبلاً ثبت شده است. هزینه و موجودی دوباره ثبت نشدند.';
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
    {open && member && <Review key={member.id} {...props} close={() => setOpen(false)} />}
  </>;
}

function Review({ service, offline, close }: Props & {close: () => void}) {
  const { member, accounts, inventory, refreshData } = useApp();
  const { show } = useToast();
  const [scan, setScan] = useState<Scan>();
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
  const stock = (id: string) => inventory.find(item => item.id === id);
  const accountName = (id: string | null) => accounts.find(a => a.id === id)?.title;
  const day = parse(date);
  const query = day && unit && total > 0 ? {day:jalaliToIso(day), unit, total} : null;
  const mismatch = !Number.isFinite(sum) || sum < whole(discount) || sum - whole(discount) + whole(tax) !== total;
  const invalid = !rows.length || rows.some(row => !row.title.trim() || !quantity(row.qty) ||
    !Number.isFinite(whole(row.price)) || (row.stock === 'create' ? !row.unit.trim() : row.stock && !stock(row.stock)));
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
      const data = await service.scan(file);
      setPicture(URL.createObjectURL(file));
      setRows(data.rows.map(([title,qty,price]) => ({...blank(),title,qty:qty ? toFa(qty) : '',price:display(price)})));
      setPaid(display(data.total)); setDiscount(display(data.discount)); setUnit(data.unit); setScan(data);
    });
  }
  function review() {
    if (!scan || !query || mismatch || invalid || (scan.warnings.length && !checked)) {
      setError(/* @copy-text receipt.review */ 'نام و مقدار کالاها، واحد پول و مبلغ پرداختی را بررسی کن. جمع ردیف‌ها با تخفیف و مالیات باید با مبلغ پرداختی برابر باشد.');
      return;
    }
    void run(async () => {
      setChoice('');
      setChoices(scan.finance ? await service.matches(query) : []);
    });
  }
  function save() {
    if (!scan || !choices || !choice || !query || invalid || mismatch) return;
    const mode = choice === 'new' || choice === 'stock' ? choice : 'link';
    const input: Purchase = {
      ...query, mode, image_key: scan.image_key, confirmed: true,
      transaction_id: mode === 'link' ? choice : null,
      account_id: mode === 'new' && account ? account : null, category: mode === 'new' ? category : 'shopping',
      seen_matches: choices.map(m => m.id), tax: whole(tax), discount: whole(discount),
      rows: rows.map(row => ({ title: row.title.trim(), quantity: quantity(row.qty), amount: whole(row.price),
        create_stock: row.stock === 'create', inventory_id: stock(row.stock)?.id ?? null,
        inventory_unit: row.stock === 'create' ? row.unit.trim() : stock(row.stock)?.unit ?? null })),
    };
    void run(async () => {
      const result = await service.confirm(input);
      close();
      show(result.replayed ? /* @copy-text receipt.replayed */ 'این خرید قبلاً ثبت شده بود.' :
        mode === 'link' ? /* @copy-text receipt.linked */ 'فاکتور به هزینهٔ قبلی وصل شد.' :
        mode === 'stock' ? /* @copy-text receipt.stock */ 'موجودی انبار بدون ثبت هزینه تغییر کرد.' :
        /* @copy-text receipt.saved */ 'خرید و هزینه ثبت شد.');
      await refreshData().catch(() => show(/* @copy-text receipt.refresh */ 'خرید ثبت شد. برای دیدن تغییرات، صفحه را تازه کن.'));
    });
  }
  function update(index: number, patch: Partial<Line>) {
    setRows(prev => prev.map((r,i) => i===index ? {...r,...patch} : r));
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
          {scan.warnings.length > 0 && <p className="receipt-warn">بعضی اطلاعات واضح نبود. تعداد، قیمت ردیف‌ها و تخفیف را با عکس تطبیق بده.</p>}
          <div className="receipt-pair"><div>تاریخ خرید<JalaliDateInput value={date} onChange={setDate} aria-label="تاریخ خرید" /></div>
            <label>واحد فاکتور<select value={unit ?? ''} onChange={e => setUnit(e.target.value as Scan['unit'])}>
              <option value="" disabled>انتخاب کن</option><option value="تومان">تومان</option><option value="ریال">ریال</option>
            </select></label></div>
          {rows.map((row,i) => <div className="receipt-row" key={i}>
            <div className="receipt-heading"><strong>قلم {toFa(i+1)}</strong><button type="button" onClick={() => setRows(rows.filter((_,j) => j!==i))}>حذف ردیف</button></div>
            <label>نام کالا<input value={row.title} maxLength={120} onChange={e => update(i,{title:e.target.value})}/></label>
            <div className="receipt-pair"><label>تعداد یا مقدار<input inputMode="decimal" dir="ltr" value={row.qty} onChange={e => update(i,{qty:e.target.value})}/></label>
              <label>قیمت کل ردیف<input inputMode="numeric" dir="ltr" value={row.price} onChange={e => update(i,{price:e.target.value})}/></label></div>
            {scan.stock && <label>افزودن به انبار<select value={row.stock} onChange={e => update(i,{stock:e.target.value})}>
              <option value="">به انبار اضافه نشود</option><option value="create">ساخت قلم جدید در انبار</option>
              {inventory.map(item => <option key={item.id} value={item.id}>{item.title}{item.unit ? ` · ${item.unit}` : ''}</option>)}
            </select></label>}
            {row.stock==='create' && <label>واحد موجودی<input maxLength={20} value={row.unit} placeholder="مثلاً بسته یا کیلوگرم" onChange={e => update(i,{unit:e.target.value})}/></label>}
          </div>)}
          {rows.length<100 && <button type="button" onClick={() => setRows([...rows,blank()])}>افزودن ردیف</button>}
          <div className="receipt-pair"><label>تخفیف<input dir="ltr" inputMode="numeric" value={discount} onChange={e => setDiscount(e.target.value)}/></label>
            <label>مالیات و عوارض<input dir="ltr" inputMode="numeric" value={tax} onChange={e => setTax(e.target.value)}/></label></div>
          <label>مبلغ پرداختی {unit}<input dir="ltr" inputMode="numeric" value={paid} onChange={e => setPaid(e.target.value)}/></label>
          {Number.isFinite(sum) && <p>جمع ردیف‌ها: {display(sum)} {unit}</p>}
          {mismatch && <p className="receipt-warn">جمع ردیف‌ها با تخفیف و مالیات با مبلغ پرداختی هم‌خوانی ندارد.</p>}
          {scan.warnings.length>0 && <label className="receipt-choice"><input type="checkbox" checked={checked} onChange={e => setChecked(e.target.checked)}/>ردیف‌ها و مبلغ را با عکس بررسی کردم.</label>}
          <button className="btn-primary" type="button" onClick={review}>ادامه و بررسی هزینه‌ها</button>
        </> : <>
          <div className="receipt-sum"><strong>{display(total)} {unit}</strong><span>{date}</span></div>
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
          {scan.stock && <label className="receipt-choice"><input type="radio" name="receipt" value="stock" disabled={!selected.length} checked={choice==='stock'} onChange={()=>setChoice('stock')}/>فقط افزودن اقلام به انبار</label>}
          {scan.stock && (selected.length ? <p>اقلام انتخاب‌شده برای انبار: {toFa(selected.length)}</p> : <small>برای افزودن به انبار، در ویرایش فاکتور مقصد هر قلم را مشخص کن.</small>)}
          {!scan.finance && !scan.stock && <p>دسترسی ثبت هزینه و تغییر انبار فعال نیست.</p>}
          <button type="button" onClick={()=>{setChoices(null);setError('');}}>ویرایش فاکتور</button>
          <button type="button" className="btn-primary" disabled={!choice || invalid} onClick={save}>تأیید و ثبت خرید</button>
        </>}
      </fieldset>
      <button type="button" disabled={busy} onClick={close}>انصراف</button>
    </div>
  </Modal>;
}
