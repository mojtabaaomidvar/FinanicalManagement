/* UI لیست تراکنش‌ها — گروه‌بندی روزانه، فیلتر، جستجو، فیلتر پیشرفته */

import { useEffect, useId, useMemo, useState, type CSSProperties, type FocusEvent } from "react";
import { useApp } from "@/app/providers/AppProvider";
import { useTxListModel, type TxAdvFilter, type TxRange } from "../model/useTxListModel";
import { Modal, Segmented, Field, JalaliDateInput, CurrencyUnit } from "@/shared/ui";
import { memberFirstName, memberHues } from "@/shared/lib/memberPresentation";
import { isoToJalali, formatISO, parse, jalaliToIso } from "@/shared/lib/jalali";
import { validTransactionDateRange } from "../model/transactionFilters";
import { toFa } from "@/shared/lib/digits";
import type { Transaction } from "@/domain/transaction/transaction.types";
import { transactionFeeAmount } from "@/domain/transaction/transaction.presentation";
import { addMoney, formatMoneyInput } from "@/shared/lib/money";
import { ShareDetails } from "@/features/asset-costs/AssetCosts";
import type { TxFormModel } from "@/features/transaction-form";
import { buildCategoryResolver } from "@/domain/category/resolve";
import { MonthControls, TransactionSummary } from "./TransactionMonth";
import {
  CATEGORIES,
} from "@/domain/category/category.catalog";
import "./TransactionList.css";

function revealFocusedCard(event: FocusEvent<HTMLDivElement>) {
  if (!event.target.matches(":focus-visible") || !event.currentTarget.contains(event.target)) return;
  const card = event.target.closest<HTMLElement>(".tx-item") ?? event.target;
  card.scrollIntoView({ block: "nearest", inline: "nearest" });
}

export function TransactionListFeature({
  form,
  initialSearch = "",
  filterSignal = 0,
  fixedAccountId = "",
}: {
  form: TxFormModel;
  initialSearch?: string;
  filterSignal?: number;
  fixedAccountId?: string;
}) {
  const {
    txs: transactions, family,
    members,
    cur,
    accounts,
    subcategories,
    customCategories,
    homeSources, retryHomeSource, offlineSession, shoppingSync,
  } = useApp();
  const monthly = !fixedAccountId;
  const txs = useMemo(() => transactions.filter(tx => tx.familyId === family?.id), [transactions, family?.id]);
  const status = homeSources.transactions;
  const offline = offlineSession || shoppingSync.offline || !navigator.onLine;
  const hues = useMemo(() => memberHues([...members.map(member => member.id), ...txs.map(item => item.memberId)]), [members, txs]);
  const resolve = useMemo(
    () => buildCategoryResolver(customCategories),
    [customCategories],
  );
  const m = useTxListModel(txs, members, resolve, initialSearch, cur, subcategories, fixedAccountId);
  useEffect(() => { if (initialSearch) m.setSearch(initialSearch); }, [initialSearch]);
  const [filterOpen, setFilterOpen] = useState(false);
  const [filterDraft, setFilterDraft] = useState<TxAdvFilter>(m.adv);
  const [draftFrom, setDraftFrom] = useState("");
  const [draftTo, setDraftTo] = useState("");
  const [dateError, setDateError] = useState<string | null>(null);
  const rangeId = useId();
  const accountId = useId();
  const memberId = useId();
  const categoryId = useId();

  function openFilters() {
    setFilterDraft({ ...m.adv });
    setDraftFrom(m.adv.fromDate ? formatISO(isoToJalali(m.adv.fromDate)) : "");
    setDraftTo(m.adv.toDate ? formatISO(isoToJalali(m.adv.toDate)) : "");
    setDateError(null);
    setFilterOpen(true);
  }

  function clearView() {
    m.setSearch("");
    m.setFilter("all");
    m.clearAdvanced();
  }

  function applyFilters() {
    const from = draftFrom.trim() ? parse(draftFrom) : null;
    const to = draftTo.trim() ? parse(draftTo) : null;
    if ((draftFrom.trim() && !from) || (draftTo.trim() && !to)) {
      setDateError("تاریخ معتبر انتخاب کنید");
      return;
    }
    const fromDate = from ? jalaliToIso(from) : "";
    const toDate = to ? jalaliToIso(to) : "";
    if (!validTransactionDateRange(fromDate, toDate)) {
      setDateError("تاریخ شروع نباید بعد از تاریخ پایان باشد");
      return;
    }
    m.setAdv({ ...filterDraft, accountId: fixedAccountId ? "" : filterDraft.accountId, fromDate, toDate });
    setFilterOpen(false);
  }

  /* سیگنال باز شدن فیلتر از هدر خانه */
  useEffect(() => {
    if (filterSignal > 0) openFilters();
  }, [filterSignal]);

  const subNameOf = (id: string | null) =>
    id ? subcategories.find((s) => s.id === id)?.name ?? null : null;

  const accountNameOf = (id: string | null) =>
    id ? accounts.find((a) => a.id === id)?.title ?? null : null;

  const showAllMonths = () => m.setAdv({ ...m.adv, range: "all" });
  const retry = () => void retryHomeSource("transactions");
  function transactionStatus() {
    if (!monthly) return null;
    if (status === "disabled") return <p role="status">دسترسی به تراکنش‌ها غیرفعال است.</p>;
    if (status === "error") return <div className="empty-state">
      <p role="alert">دریافت تراکنش‌ها ناموفق بود.</p>
      <button type="button" className="btn-secondary" onClick={retry}>تلاش دوباره</button>
    </div>;
    if ((status === "loading" && !txs.length) || (!status && !offline)) return <p role="status">در حال دریافت تراکنش‌ها…</p>;
    if (offline && !txs.length) return <p role="status">برای دریافت تراکنش‌ها به اینترنت وصل شوید.</p>;
    return null;
  }

  return (
    <div className={`content transaction-content${monthly ? " tx-monthly" : ""}`}>
      <div className="tx-filter-panel">
      {monthly && <MonthControls model={m} />}
      <div className="list-toolbar">
        <Segmented
          value={m.filter}
          onChange={m.setFilter}
          options={[
            { value: "all", label: "همه" },
            { value: "expense", label: "هزینه" },
            { value: "income", label: "درآمد" },
            { value: "transfer", label: "انتقال" },
          ]}
        />
        <button
          type="button"
          className={`icon-btn small filter-btn ${m.advActive ? "on" : ""}`}
          aria-label="فیلتر"
          onClick={openFilters}
        >
          <svg>
            <use href="#i-filter" />
          </svg>
        </button>
      </div>
      {m.advActive ? (
        <div className="adv-filter-chip">
          <button type="button" className="adv-filter-edit" onClick={openFilters}>
            <svg aria-hidden="true">
              <use href="#i-filter" />
            </svg>
            {m.advLabel}
          </button>
          <button
            type="button"
            className="adv-clear"
            aria-label="پاک‌کردن فیلترها"
            onClick={m.clearAdvanced}
          >
            پاک‌کردن
          </button>
        </div>
      ) : null}

      <div className="search-box">
        <input
          type="search"
          aria-label="جست‌وجو در تراکنش‌ها"
          placeholder="جست‌وجو در تراکنش‌ها…"
          value={m.search}
          onChange={(e) => m.setSearch(e.target.value)}
        />
      </div>
      </div>

      {transactionStatus() ?? <>
      {monthly && offline && <p role="status">آفلاین هستید. فقط تراکنش‌های ذخیره‌شده روی این دستگاه نمایش داده می‌شوند.</p>}
      {monthly && <TransactionSummary summary={m.summary} currency={cur} />}
      {m.totalTransferFees !== "0" || m.adv.hasTransferFee ? <p className="tx-simple-hint" role="status">
        مجموع کارمزد انتقال: {formatMoneyInput(m.totalTransferFees, cur)} <CurrencyUnit />
      </p> : null}

      {m.groups.length ? (
        <div className="tx-list grouped" onFocus={monthly ? revealFocusedCard : undefined}>
          {m.groups.map((g) => (
            <div key={g.key}>
              <div className="tx-group-title">
                {g.weekday}
                <span className="day-sum">
                  {g.income !== "0" ? (
                    <span style={{ color: "var(--income)" }}>
                      {formatMoneyInput(g.income, cur)}
                      <CurrencyUnit className="cur-tag" />
                    </span>
                  ) : null}
                  {g.income !== "0" && g.expense !== "0" ? " · " : ""}
                  {g.expense !== "0" ? (
                    <span style={{ color: "var(--expense)" }}>
                      {formatMoneyInput(g.expense, cur)}
                      <CurrencyUnit className="cur-tag" />
                    </span>
                  ) : null}
                </span>
              </div>
              <div className="tx-list">
                {g.items.map((t) => (
                  <TxRow
                    key={t.id}
                    tx={t}
                    currency={cur}
                    memberName={m.memberNameOf(t.memberId)}
                    memberHue={hues.get(t.memberId)}
                    subcategoryName={subNameOf(t.subcategoryId)}
                    fromAccountName={accountNameOf(t.accountId)}
                    toAccountName={accountNameOf(t.toAccountId)}
                    resolve={resolve}
                    accountScope={fixedAccountId || m.adv.accountId}
                    onClick={() => form.openEdit(t)}
                  />
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="empty-state tx-list-empty">
          <div className="empty-icon">
            <svg>
              <use href="#i-receipt" />
            </svg>
          </div>
          {monthly && txs.length && !m.advActive && !m.search.trim() && m.filter === "all" ? <>
            <p>در این ماه تراکنشی ثبت نشده است.</p>
            <button type="button" className="btn-secondary" onClick={showAllMonths}>نمایش همهٔ ماه‌ها</button>
          </> : txs.length ? <>
            <p>نتیجه‌ای پیدا نشد</p>
            <button type="button" className="btn-secondary" onClick={clearView}>پاک‌کردن جست‌وجو و فیلترها</button>
          </> : <>
            <p>هنوز تراکنشی ثبت نکرده‌اید</p>
            <button type="button" className="btn-primary" onClick={form.openNew}>ثبت اولین تراکنش</button>
          </>}
        </div>
      )}
      </>}

      {/* فیلتر پیشرفته: بازه زمانی / حساب / دسته */}
      <Modal open={filterOpen} onClose={() => setFilterOpen(false)} title="فیلتر تراکنش‌ها">
        <div className="form-grid">
          <div className="form-row full">
            <label id={rangeId} className="form-label">بازه زمانی</label>
            <div role="group" aria-labelledby={rangeId}>
              <Segmented
                value={filterDraft.range}
                onChange={(v) => setFilterDraft({ ...filterDraft, range: v as TxRange })}
                options={[
                  { value: "all", label: "همه" },
                  { value: "month", label: monthly ? "ماه انتخابی" : "این ماه" },
                  { value: "3m", label: "۳ ماه" },
                ]}
              />
            </div>
          </div>
          {monthly && <div className="form-row full">
            <label htmlFor={memberId} className="form-label">عضو خانواده</label>
            <select id={memberId} className="select-input" value={filterDraft.memberId ?? ""}
              onChange={event => setFilterDraft({ ...filterDraft, memberId: event.target.value })}>
              <option value="">همهٔ اعضا</option>
              {members.map(member => <option key={member.id} value={member.id}>{member.name}</option>)}
            </select>
          </div>}
          {!fixedAccountId ? <div className="form-row full">
            <label htmlFor={accountId} className="form-label">حساب</label>
            <select
              id={accountId}
              className="select-input"
              value={filterDraft.accountId}
              onChange={(e) => setFilterDraft({ ...filterDraft, accountId: e.target.value })}
            >
              <option value="">همه حساب‌ها</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.title}
                </option>
              ))}
            </select>
          </div> : <p className="modal-sub">فقط تراکنش‌های همین کیف پول نمایش داده می‌شوند؛ پاک‌کردن فیلترها حساب را تغییر نمی‌دهد.</p>}
          <div className="form-row full">
            <label htmlFor={categoryId} className="form-label">دسته‌بندی</label>
            <select
              id={categoryId}
              className="select-input"
              value={filterDraft.categoryId}
              onChange={(e) => setFilterDraft({ ...filterDraft, categoryId: e.target.value })}
            >
              <option value="">همه دسته‌ها</option>
              <optgroup label="هزینه">
                {CATEGORIES.filter((c) => c.type === "expense").map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </optgroup>
              <optgroup label="درآمد">
                {CATEGORIES.filter((c) => c.type === "income").map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </optgroup>
              <optgroup label="سفارشی">
                {customCategories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </optgroup>
            </select>
          </div>
          <div className="form-row full">
            <label className="form-label">
              <input type="checkbox" checked={!!filterDraft.hasTransferFee}
                onChange={event => setFilterDraft({ ...filterDraft, hasTransferFee: event.target.checked })} />
              فقط تراکنش‌های دارای کارمزد انتقال
            </label>
          </div>
          <div className="form-row full">
            <Field label="از تاریخ (شامل این روز)">
              <JalaliDateInput value={draftFrom} onChange={value => { setDraftFrom(value); setDateError(null); }} aria-label="تاریخ شروع تراکنش‌ها" />
            </Field>
          </div>
          <div className="form-row full">
            <Field label="تا تاریخ (شامل این روز)">
              <JalaliDateInput value={draftTo} onChange={value => { setDraftTo(value); setDateError(null); }} aria-label="تاریخ پایان تراکنش‌ها" />
            </Field>
          </div>
          {dateError !== null ? <p className="field-error" role="alert">{dateError}</p> : null}
        </div>
        <div className="modal-actions">
          <button
            type="button"
            className="btn-secondary"
            onClick={() => { setFilterDraft({ range: m.defaultRange, accountId: "", categoryId: "" }); setDraftFrom(""); setDraftTo(""); setDateError(null); }}
          >
            حذف فیلترها
          </button>
          <button type="button" className="btn-secondary" onClick={() => setFilterOpen(false)}>
            انصراف
          </button>
          <button type="button" className="btn-primary" onClick={applyFilters}>
            اعمال
          </button>
        </div>
      </Modal>
    </div>
  );
}

export function TxRow({
  tx,
  currency,
  memberName,
  memberHue,
  subcategoryName,
  fromAccountName,
  toAccountName,
  resolve,
  onClick,
  accountScope = "",
}: {
  tx: Transaction;
  currency: string;
  memberName: string;
  memberHue?: number;
  subcategoryName?: string | null;
  fromAccountName?: string | null;
  toAccountName?: string | null;
  resolve?: ReturnType<typeof buildCategoryResolver>;
  onClick: () => void;
  accountScope?: string;
}) {
  const { members, txs, cur, accounts } = useApp();
  const hue = useMemo(() => memberHue ?? memberHues([...members.map(member => member.id), ...txs.map(item => item.memberId)]).get(tx.memberId) ?? 0, [memberHue, members, txs, tx.memberId]);
  const [detailOpen, setDetailOpen] = useState(false);
  const cat = resolve ? resolve(tx.category) : { name: tx.category, icon: "i-more" };
  const sub = subcategoryName ? ` (${subcategoryName})` : "";
  const isTransfer = tx.type === "transfer";
  const fromName = fromAccountName ?? accounts.find(account => account.id === tx.accountId)?.title;
  const toName = toAccountName ?? accounts.find(account => account.id === tx.toAccountId)?.title;
  const feeAmount = tx.sourceKind === "transfer_fee" || (accountScope && tx.accountId !== accountScope) ? "0" : transactionFeeAmount(tx);

  /* عنوان انتقال: از حساب مبدأ به مقصد */
  const title = isTransfer
    ? tx.note ||
      `انتقال از «${fromName ?? "حساب"}» به «${toName ?? "حساب"}»`
    : tx.note || cat.name + sub;

  const subtitle = `${formatISO(isoToJalali(tx.date))}${tx.time ? ` · ${toFa(tx.time)}` : ""}`;

  return (
    <><div className={`tx-item tx-item--${tx.type}`} role="button" tabIndex={0} onClick={() => setDetailOpen(true)} onKeyDown={event => {
      if (event.target !== event.currentTarget) return;
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        setDetailOpen(true);
      }
    }}>
      <div className={`tx-icon ${tx.type}`}>
        <svg>
          <use href={`#${isTransfer ? "i-swap" : cat.icon}`} />
        </svg>
      </div>
      <div className="tx-info">
        <div className="tx-line-one">
          <h4><span className="tx-description-preview" title={title}>
            {title}
          </span></h4>
          <span className="tx-member-label" title={memberName} style={{ "--member-hue": hue } as CSSProperties}>{memberFirstName(memberName)}</span>
        </div>
        <p className="tx-category-line" title={`${cat.name}${sub}${fromName ? ` · ${fromName}` : ""}`}>
          <span className={`tx-type-label ${tx.type}`}>{isTransfer ? "انتقال" : tx.type === "income" ? "درآمد" : "هزینه"}</span>
          <span>{cat.name}{sub}</span>{fromName ? <span> · {fromName}</span> : null}
          {tx.syncStatus === "pending" ? <span role="status">در انتظار همگام‌سازی</span> : null}
          {tx.paymentMethod ? <span> · {tx.paymentMethod === "card" ? "کارت" : tx.paymentMethod === "online" ? "اینترنتی" : "انتقال بانکی"}</span> : null}
        </p>
        <div className="tx-footer">
        <time className="tx-date-time" dateTime={tx.date} dir="ltr">{subtitle}</time>
        <div className={`tx-amount ${tx.type}`}>
          <b dir="ltr">{formatMoneyInput(tx.amount, currency)}</b>
          <CurrencyUnit currency={currency} />
        </div>
        </div>
      </div>
    </div>
    <Modal open={detailOpen} onClose={() => setDetailOpen(false)} title="جزئیات تراکنش" sheetClassName="tx-detail-sheet">
      <p className="tx-description-full" dir="auto">{title}</p>
      <p>{memberName} · {cat.name}{sub}</p>
      {isTransfer ? <p>از حساب «{fromName ?? "حساب"}» به حساب «{toName ?? "حساب"}»</p> : null}
      <p dir="ltr">{subtitle}</p>
      <p className="tx-detail-amount"><b dir="ltr">{formatMoneyInput(tx.amount, cur)}</b> <CurrencyUnit /></p>
      {tx.allocations?.length ? <ShareDetails shares={tx.allocations} /> : null}
      <div className="tx-detail-badges">
          {tx.photos?.length ? (
            <span className="tx-photo-badge" aria-label="تصاویر پیوست">
              <svg>
                <use href="#i-image" />
              </svg>
              {toFa(tx.photos.length)}
            </span>
          ) : null}
          {tx.repeat && tx.repeat !== "none" ? (
            <span className="tx-repeat-badge" aria-label="تکرارشونده">
              <svg>
                <use href="#i-repeat" />
              </svg>
            </span>
          ) : null}
      </div>
        {feeAmount !== "0" ? <p>
          کارمزد انتقال: {formatMoneyInput(feeAmount, cur)} <CurrencyUnit />
          <br />
          جمع برداشت از حساب: {formatMoneyInput(addMoney(tx.amount, feeAmount), cur)} <CurrencyUnit />
        </p> : null}
      <div className="modal-actions"><button type="button" className="btn-secondary" onClick={() => setDetailOpen(false)}>بستن</button>
        <button type="button" className="btn-primary" onClick={() => { setDetailOpen(false); onClick(); }}>بازکردن تراکنش</button></div>
    </Modal></>
  );
}
