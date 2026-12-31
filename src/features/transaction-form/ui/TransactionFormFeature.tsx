import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type KeyboardEvent } from "react";
import { useApp } from "@/app/providers/AppProvider";
import type { TxFormModel } from "../model/useTxFormModel";
import { transactionAccountChoices } from "../model/transactionAccounts";
import { useTransferFeeQuote } from "../model/useTransferFeeQuote";
import { useTransferTargets } from "../model/useTransferTargets";
import { BankPaymentFields } from "./BankPaymentFields";
import { AssetShares } from "./AssetShares";
import { TransactionEntryMethodPicker } from "./TransactionEntryMethod";
import { ReceiptReview } from "@/features/receipt-scan/ReceiptScanner";
import { Modal, Select, TextInput, JalaliDateInput, expressionInputCaret, normalizeExpressionInput } from "@/shared/ui";
import { categoriesFor, categoryById, CUSTOM_CATEGORY_ICON } from "@/domain/category/category.catalog";
import { isValidCategoryId } from "@/domain/transaction/transaction.rules";
import { TX_REPEATS, type TxRepeat } from "@/domain/transaction/transaction.types";
import { parseScheduledAmount } from "@/domain/transaction/recurring.rules";
import { currencyDisplayLabel } from "@/shared/lib/uiLabels";
import { formatAccountAmount } from "@/shared/lib/format";
import "./TransactionForm.css";
import { addMoney, compareMoney, multiplyMoney } from "@/shared/lib/money";
import { useWalletBalances } from "@/features/accounts/model/useWalletBalances";
import { pendingWalletOptions, WalletAccountStatus } from "@/features/accounts/ui/WalletAccountStatus";
import { TransactionCategoryPicker } from "./TransactionCategoryPicker";
import { transactionDetailChoices } from "../model/expenseCategoryChoices";
import { toFa } from "@/shared/lib/digits";

const TYPE_TABS: { value: "expense" | "income" | "transfer"; label: string }[] =
  [
    { value: "expense", label: "هزینه" },
    { value: "income", label: "درآمد" },
    { value: "transfer", label: "انتقال" },
  ];

export function TransactionFormFeature({ form: m, onSaved }: {
  form: TxFormModel; onSaved?: () => Promise<void>;
}) {
  const { accounts, txs, subcategories, customCategories, member, members, refreshData, useCases } = useApp();
  const blockedOffline = m.offline && m.needsServer;
  const [showAll, setShowAll] = useState(false);
  const [showAddCat, setShowAddCat] = useState(false);
  const [newCatName, setNewCatName] = useState("");
  const [tagText, setTagText] = useState("");
  const [savingsReviewed, setSavingsReviewed] = useState(false);
  const afterSave = async () => { await refreshData({ silent: true }); await onSaved?.(); };
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const amountRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const selection = useRef<{ start: number; end: number } | null>(null);
  const amountId = useId();
  const isTransfer = m.form.type === "transfer";
  const transferTargets = useTransferTargets(useCases, `${member?.familyId}:${member?.id}:${member?.role}`, m.open && isTransfer);
  const familyTargets = transferTargets.items.filter(target => target.familyId === member?.familyId);
  const locked = m.busy || m.occurrencePending || m.savingsUnknown || m.savingsCommitted;
  const savingsWallet = m.savings?.wallet ? { ...m.savings.wallet, kind: "wallet" as const } : null;
  const amount = parseScheduledAmount(m.form.amount, m.entryCurrency);
  const ordinaryEntry = !m.savings && !m.recurringOccurrence && !m.serviceExpense && m.photos.length === 0;
  // Server-confirmed saves check the selected account; avoid simultaneous list refreshes.
  const walletBalances = useWalletBalances(accounts, !m.offline && !(m.busy && m.needsServer) && m.open && m.entryMethod !== null && m.entryMethod !== "receipt");
  const ownerId = m.editing && !m.recurringOccurrence ? m.editing.memberId : member?.id ?? "";
  const sourceAccount = accounts.find(account => account.id === m.form.accountId)
    ?? (savingsWallet?.id === m.form.accountId ? savingsWallet : undefined);
  const destinationAccount = accounts.find(account => account.id === m.form.toAccountId)
    ?? familyTargets.find(account => account.id === m.form.toAccountId)
    ?? (savingsWallet?.id === m.form.toAccountId ? savingsWallet : undefined);
  const bankTransfer = isTransfer && sourceAccount?.kind === "bank" && destinationAccount?.kind === "bank";
  const bankExpense = m.form.type === "expense" && sourceAccount?.kind === "bank";
  const quote = useTransferFeeQuote(useCases, `${ownerId}:${m.open}:${m.form.type}:${m.form.accountId}:${m.form.toAccountId}`,
    m.open && !blockedOffline && ((bankTransfer && m.form.feeChoice === "yes") || (bankExpense && m.form.paymentMethod === "bank_transfer")) ? m.form.feeMethod : "", amount);
  const choices = transactionAccountChoices(accounts, txs, ownerId, amount, m.form.type !== "income", showAll || m.form.type === "income",
    m.editing?.id, walletBalances.currentBalances).filter(({ account, balance }) => m.form.type === "income" || account.kind !== "bank" || amount === null || compareMoney(balance, addMoney(amount, multiplyMoney(quote.rial, "0.1"))) >= 0);
  const destinations = transactionAccountChoices(accounts, txs, null, null, false, showAll, undefined, walletBalances.currentBalances)
    .filter(row => row.account.id !== m.form.accountId);
  const unavailableBalanceOptions = (destination = false) => ordinaryEntry
    ? accounts.filter(account => (destination ? account.id !== m.form.accountId : account.memberId === ownerId)
      && walletBalances.rows.get(account.id)?.status !== "ready")
      .map(account => ({ value: account.id, label: /* @copy-text transaction.deferred_balance_option */ `${account.title} · بررسی موجودی در همگام‌سازی` }))
    : pendingWalletOptions(destination ? accounts.filter(account => account.id !== m.form.accountId) : accounts, walletBalances.rows, destination ? null : ownerId);
  const privateDestinations = familyTargets.filter(target => target.id !== m.form.accountId
    && !accounts.some(account => account.id === target.id)).map((target, index) => {
    const ownerName = members.find(person => person.id === target.memberId)?.name ?? "عضو خانواده";
    const kindLabel = target.kind === "bank" ? "حساب بانکی" : "کیف پول";
    return { value: target.id, label: /* @copy-text transaction.private_destination */ `${ownerName} · ${kindLabel} ${index + 1}` };
  });
  const cats = useMemo(() => {
    if (isTransfer) return [];
    const choices = [
      ...categoriesFor(m.form.type),
      ...customCategories.filter(category => category.type === m.form.type)
        .map(category => ({ id: category.id, name: category.name, icon: CUSTOM_CATEGORY_ICON, type: category.type })),
    ];
    // Show the existing historical value without making it selectable for new
    // transactions or silently replacing it when only the note/amount is edited.
    if (m.editing && m.editing.type === m.form.type && m.editing.category === m.form.categoryId
      && isValidCategoryId(m.form.categoryId) && !choices.some(category => category.id === m.form.categoryId)) {
      const category = categoryById(m.form.categoryId);
      choices.unshift({ id: m.form.categoryId, name: category.name, icon: category.icon, type: m.form.type });
    }
    return choices;
  }, [isTransfer, m.form.type, m.form.categoryId, m.editing, customCategories]);
  const tags = useMemo(() => {
    if (m.form.type !== "transfer") return transactionDetailChoices(m.form.type, m.form.categoryId, subcategories);
    return [];
  }, [subcategories, m.form.categoryId, m.form.type]);
  function accountOptions(rows: typeof choices) {
    return rows.map(({ account, balance }) => ({ value: account.id,
      label: /* @copy-text transaction.account_choice */ `${account.title} · ${formatAccountAmount(balance, m.entryCurrency)} ${currencyDisplayLabel(m.entryCurrency)}`,
    }));
  }
  useLayoutEffect(() => {
    const next = selection.current; selection.current = null;
    if (next && document.activeElement === amountRef.current) amountRef.current?.setSelectionRange(next.start, next.end);
  });
  useEffect(() => {
    if (!m.open) { setShowAll(false); setShowAddCat(false); setNewCatName(""); setTagText(""); }
  }, [m.open]);
  useEffect(() => { setSavingsReviewed(false); }, [m.open, m.form, m.savings, m.shares.draft]);
  useEffect(() => {
    if (m.receiptError && detailsRef.current) detailsRef.current.open = true;
  }, [m.receiptError]);
  const accountAvailable = choices.some(row => row.account.id === m.form.accountId) || savingsWallet?.id === m.form.accountId
    || ordinaryEntry && accounts.some(account => account.id === m.form.accountId && account.memberId === ownerId);
  useEffect(() => {
    if (m.open && !locked && m.form.accountId && (walletBalances.summary.status === "ready" || walletBalances.rows.get(m.form.accountId)?.status === "ready") && !accountAvailable) m.setForm(previous => ({ ...previous, accountId: "" }));
  }, [m.open, locked, m.form.accountId, accountAvailable, walletBalances.rows, walletBalances.summary.status]);
  const destinationAvailable = destinations.some(row => row.account.id === m.form.toAccountId)
    || privateDestinations.some(row => row.value === m.form.toAccountId) || savingsWallet?.id === m.form.toAccountId;
  const savingsOptions = savingsWallet ? [{ value: savingsWallet.id,
    label: /* @copy-text savings.transaction_wallet_option */ `${savingsWallet.title} · ${savingsWallet.balance === null ? "مانده نامعلوم" : formatAccountAmount(savingsWallet.balance, m.entryCurrency) + " " + currencyDisplayLabel(m.entryCurrency)}`,
    disabled: savingsWallet.balance === null }] : [];
  useEffect(() => {
    if (m.open && !locked && isTransfer && (sourceAccount?.kind === "wallet" || destinationAccount?.kind === "wallet")
      && (m.form.feeChoice || m.form.feeMethod)) m.setForm(previous => ({ ...previous, feeChoice: "", feeMethod: "" }));
  }, [m.open, locked, isTransfer, sourceAccount?.kind, destinationAccount?.kind, m.form.feeChoice, m.form.feeMethod]);
  useEffect(() => {
    if (m.open && !locked && isTransfer && !transferTargets.loading && !transferTargets.error
      && m.form.toAccountId && (walletBalances.summary.status === "ready" || walletBalances.rows.get(m.form.toAccountId)?.status === "ready") && !destinationAvailable)
      m.setForm(previous => ({ ...previous, toAccountId: "" }));
  }, [m.open, locked, isTransfer, m.form.toAccountId, destinationAvailable, walletBalances.rows, walletBalances.summary.status, transferTargets.loading, transferTargets.error]);
  function changeAmount(raw: string, start: number, end = start) {
    const formatted = normalizeExpressionInput(raw);
    selection.current = { start: expressionInputCaret(raw, formatted, start), end: expressionInputCaret(raw, formatted, end) };
    m.setAmount(raw);
  }
  function amountChanged(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    changeAmount(input.value, input.selectionStart ?? input.value.length, input.selectionEnd ?? input.value.length);
  }
  function amountKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const input = event.currentTarget, start = input.selectionStart;
    if (start === null || start !== input.selectionEnd) return;
    if (event.key === "Backspace" && input.value[start - 1] === ",") {
      event.preventDefault(); changeAmount(input.value.slice(0, start - 2) + input.value.slice(start), start - 2);
    } else if (event.key === "Delete" && input.value[start] === ",") {
      event.preventDefault(); changeAmount(input.value.slice(0, start) + input.value.slice(start + 2), start);
    }
  }
  const saveLabel = m.activity === "checkOccurrence" ? "در حال بررسی سررسید…"
    : m.activity === "checkBalance" ? "در حال بررسی حساب…" : m.busy ? "در حال ذخیره…"
      : m.occurrencePending ? m.occurrenceAcknowledged ? "ذخیرهٔ رسیدها" : "تأیید سررسید"
        : m.editing ? "ذخیرهٔ تغییرات" : m.form.type === "expense" ? "ثبت هزینه"
          : m.form.type === "income" ? "ثبت درآمد" : "ثبت انتقال";
  const receiptService = useCases?.purchaseReceipts;
  const canScan = Boolean(receiptService && member && m.form.type === "expense" && ordinaryEntry);
  if (m.open && m.entryMethod === "receipt" && receiptService && member) {
    return <ReceiptReview key={member.id} entry="transactions" service={receiptService} offline={m.offline}
      close={() => m.chooseEntryMethod(null)} onConfirmed={m.close} onSaved={onSaved} />;
  }
  if (m.open && (m.entryMethod === null || m.entryMethod === "receipt") && !m.editing && !m.recurringOccurrence && !m.savings) return <Modal open onClose={m.close} title="روش ثبت تراکنش">
    <TransactionEntryMethodPicker choose={m.chooseEntryMethod} canScan={canScan} />
  </Modal>;
  return <Modal open={m.open} onClose={m.close} padded={false} dragToClose fullscreenOnMobile={m.fullscreenOnMobile}
    ariaLabel="تراکنش" sheetClassName="tx-sheet tx-simple-sheet">
    <form className="tx-simple" aria-busy={m.busy} onSubmit={event => { event.preventDefault(); void m.save(afterSave, accounts.filter(account => account.memberId === ownerId).length, savingsReviewed, accounts); }}>
      <header className="tx-simple-head">
        <h2>{m.occurrencePending ? "تکمیل نوبت ثبت‌شده" : m.editing ? "ویرایش تراکنش" : "تراکنش جدید"}</h2>
        <button type="button" className="icon-btn" aria-label="بستن" disabled={m.busy} onClick={m.close}><svg><use href="#i-x" /></svg></button>
      </header>
      {m.savings ? <div className="tx-save-status" role="status"><b>{m.savings.goal?.title ?? m.savings.wallet?.title}</b>
        <p>{m.savings.wallet ? m.savings.wallet.goalId ? "این تراکنش، ماندهٔ کیف و پیشرفت هدف متصل را تغییر می‌دهد." : "این کیف از هدف جداست؛ تراکنش فقط ماندهٔ کیف را تغییر می‌دهد."
          : "این انتقال واقعی به هدف انتخاب‌شده تخصیص می‌یابد؛ موجودی حساب شخصی رزرو نمی‌شود."}</p></div> : null}
      {m.savingsUnknown ? <div className="tx-save-status" role="alert"><p>نتیجهٔ درخواست قبلی مشخص نیست. ثبت تازه تا بررسی رسید متوقف است.</p>
        <button type="button" className="btn-secondary" disabled={m.busy || m.offline} onClick={() => void m.resolveSavings(afterSave)}>بررسی رسید عملیات قبلی</button></div> : null}
      {m.receiptError !== null ? <div className="tx-save-status" role="status">
        <p>تراکنش ذخیره شده است؛ با ذخیرهٔ دوباره، رسیدهای همین تراکنش تکمیل می‌شوند.</p><p>{m.receiptError}</p>
      </div> : null}
      {m.occurrencePending && !m.occurrenceAcknowledged ? <div className="tx-save-status" role="status">
        <p>تراکنش این نوبت ثبت شده؛ فقط تأیید سررسید باقی مانده است.</p><p>{m.occurrenceError}</p>
      </div> : null}
      <fieldset className="tx-simple-fields" disabled={locked}>
        {m.entryMethod === "sms" ? <section className="tx-sms-entry" aria-label="ورود پیامک بانکی">
          {m.smsBatch ? <div className="tx-sms-batch" role="status">
            <b>{/* @copy-text transaction.sms_batch_progress */ `پیامک ${toFa(m.smsBatch.index + 1)} از ${toFa(m.smsBatch.messages.length)}`}</b>
            <p>هر پیامک را جدا بررسی و ثبت کنید؛ پس از ذخیره، پیامک بعدی باز می‌شود.</p>
          </div> : null}
          <label>متن پیامک بانکی<textarea aria-label="متن پیامک بانکی" rows={3} maxLength={32000} value={m.bankSms}
            onChange={event => m.changeBankSms(event.target.value, accounts)} /></label>
          {!m.smsBatch ? <p className="tx-simple-hint">بعد از چسباندن متن، اطلاعات پیامک پس از یک ثانیه خودکار آماده می‌شود؛ چند پیامک را با خط خالی یا در خط جدا وارد کنید.</p> : null}
          {m.smsEntryNotice ? <p role="status">{m.smsEntryNotice}</p> : null}
          {m.smsNeedsTypeReview ? <div className="quick-chips" role="group" aria-label="تعیین نوع پیامک">
            {TYPE_TABS.map(tab => <button key={tab.value} type="button" className="btn-secondary" onClick={() => m.chooseSmsType(tab.value)}>{tab.label}</button>)}
          </div> : m.smsType ? <button type="button" className="link-btn" onClick={m.reviewSmsType}>تغییر نوع تراکنش</button> : null}
        </section> : null}
        {m.entryMethod !== "sms" ? <div className="tx-tabs" role="tablist" aria-label="نوع تراکنش">
          {TYPE_TABS.map(tab => <button key={tab.value} type="button" role="tab" aria-selected={m.form.type === tab.value}
            className={`tx-tab ${m.form.type === tab.value ? "on" : ""}`} disabled={m.serviceExpense || m.recurringOccurrence || Boolean(m.savings && !m.savings.wallet)}
            onClick={() => m.setType(tab.value)}>{tab.label}</button>)}
        </div> : null}
        <div className="tx-simple-amount">
          <label htmlFor={amountId}>{m.form.type === "expense" ? "مبلغ هزینه" : m.form.type === "income" ? "مبلغ درآمد" : "مبلغ انتقال"}</label>
          <div className="tx-simple-amount-row">
            <input ref={amountRef} id={amountId} className="tx-amount" dir="ltr" type="text" inputMode="decimal" autoComplete="off"
              placeholder="۰" value={m.form.amount} onChange={amountChanged} onKeyDown={amountKeyDown} />
            <button type="button" className="tx-currency-btn" aria-label="تغییر واحد ورودی مبلغ"
              onClick={() => m.switchEntryCurrency(m.entryCurrency === "تومان" ? "ریال" : "تومان")}>{currencyDisplayLabel(m.entryCurrency)}</button>
          </div>
          {m.form.amount && amount === null ? <p className="field-error" role="status">مبلغ را فقط با عدد وارد کنید</p> : null}
        </div>
        <div className="tx-simple-account">
          <div className="tx-field-label-row">
            <span>{isTransfer ? "از حساب" : m.form.type === "income" ? "واریز به" : "پرداخت از"}</span>
            {m.form.type !== "income" ? <button type="button" className="tx-all-accounts" aria-expanded={showAll} onClick={() => setShowAll(value => !value)}>
              {showAll ? "فهرست کوتاه حساب‌ها" : "نمایش همهٔ حساب‌های من"}
            </button> : null}
          </div>
          <Select aria-label={isTransfer ? "حساب مبدأ" : "حساب تراکنش"} value={m.form.accountId} onChange={accountId => m.setForm(previous => ({ ...previous, accountId }))}
             options={[{ value: "", label: m.serviceExpense || m.recurringOccurrence ? "بدون حساب مشخص" : "انتخاب حساب…" }, ...savingsOptions, ...accountOptions(choices), ...unavailableBalanceOptions()]} />
          {!m.offline && <WalletAccountStatus summary={walletBalances.summary} onRetry={walletBalances.refresh} />}
          {!choices.length && walletBalances.summary.status === "ready" ? <p className="tx-simple-hint" role="status">حساب یا کیف‌پول قابل انتخابی نیست؛ مبلغ و موجودی یا فهرست همهٔ حساب‌ها را بررسی کنید.</p> : null}
          {isTransfer ? <label>به حساب<Select aria-label="حساب مقصد" value={m.form.toAccountId}
            onChange={toAccountId => m.setForm(previous => ({ ...previous, toAccountId }))}
              options={[{ value: "", label: "انتخاب حساب مقصد…" }, ...savingsOptions.filter(item => item.value !== m.form.accountId), ...accountOptions(destinations), ...privateDestinations, ...unavailableBalanceOptions(true)]} /></label> : null}
          {isTransfer && transferTargets.loading ? <p className="tx-simple-hint" role="status">در حال دریافت مقصدهای انتقال…</p> : null}
          {isTransfer && transferTargets.error ? <div role="status">
            <p className="field-error">دریافت مقصدهای انتقال انجام نشد.</p>
            <button type="button" className="link-btn" onClick={transferTargets.retry}>تلاش دوباره</button>
          </div> : null}
        </div>
        {bankTransfer || bankExpense ? <BankPaymentFields mode={bankExpense ? "expense" : "transfer"}
          choice={m.form.feeChoice} method={m.form.feeMethod} loading={quote.loading} error={quote.error}
          paymentMethod={m.form.paymentMethod}
          onPaymentMethod={paymentMethod => m.setForm(previous => ({ ...previous, paymentMethod, feeMethod: paymentMethod === "bank_transfer" ? previous.feeMethod : "" }))}
          onChoice={feeChoice => m.setForm(previous => ({ ...previous, feeChoice, feeMethod: feeChoice === "no" ? "" : previous.feeMethod }))}
          onMethod={feeMethod => m.setForm(previous => ({ ...previous, feeMethod }))} /> : null}
        {!isTransfer ? <div className="tx-simple-category">
          <div className="tx-field-label-row"><span>دسته‌بندی</span>
            {!m.serviceExpense ? <button type="button" className="link-btn" aria-expanded={showAddCat} onClick={() => setShowAddCat(value => !value)}>دسته جدید</button> : null}
          </div>
           <TransactionCategoryPicker key={`${m.open}:${m.form.type}`} type={m.form.type === "income" ? "income" : "expense"} categories={cats} saved={subcategories}
             categoryId={m.form.categoryId} detail={m.form.label} disabled={m.serviceExpense || locked}
             onChange={(categoryId, label) => m.setForm(previous => ({ ...previous, categoryId, label }))} />
          {showAddCat ? <div className="tx-add-cat">
            <TextInput aria-label="نام دستهٔ جدید" value={newCatName} onChange={value => { setNewCatName(value); m.clearCategoryError(); }} maxLength={30} />
            <button type="button" className="btn-secondary" onClick={async () => { if (await m.addCategory(newCatName, refreshData)) { setShowAddCat(false); setNewCatName(""); } }}>ثبت دسته</button>
          </div> : null}
          {m.categoryError !== null ? <p className="field-error" role="status">{m.categoryError}</p> : null}
        </div> : null}
        <AssetShares key={m.editing?.id ?? "new"} model={m} />
        <details className="tx-simple-details" ref={detailsRef}>
          <summary>جزئیات بیشتر<span>تاریخ، تکرار، توضیح و رسید</span></summary>
          <div className="tx-details-body">
            <label>تاریخ و ساعت{m.serviceExpense ? <span>{m.form.date}</span> : <JalaliDateInput aria-label="تاریخ و ساعت تراکنش"
              value={m.form.date} onChange={m.setDate} time={m.form.time} onTimeChange={m.setTime} />}</label>
            <label>تکرار<Select aria-label="تکرار تراکنش" value={m.form.repeat} disabled={m.serviceExpense || m.recurringOccurrence || Boolean(m.savings) || m.shares.rows.length > 0}
              onChange={value => m.setRepeat(value as TxRepeat)} options={TX_REPEATS} /></label>
            {m.form.repeat !== "none" ? <label>پایان تکرار<JalaliDateInput aria-label="تاریخ پایان تکرار" value={m.form.repeatEnd} onChange={m.setRepeatEnd} /></label> : null}
            <label>توضیح<textarea aria-label="توضیح تراکنش" rows={2} maxLength={200} value={m.form.note}
              onChange={event => m.setForm(previous => ({ ...previous, note: event.target.value }))} placeholder="توضیح اختیاری" /></label>
            {!isTransfer ? <div className="tx-simple-tags">
              <p>برچسب</p><div className="tx-tags">{tags.map(tag => <button type="button" key={tag.value} className={`tx-tag ${m.form.label === tag.value ? "on" : ""}`}
                aria-pressed={m.form.label === tag.value} onClick={() => m.setForm(previous => ({ ...previous, label: previous.label === tag.value ? "" : tag.value }))}>{tag.label}</button>)}</div>
              <TextInput aria-label="نام لیبل جدید" value={tagText} onChange={setTagText} placeholder="برچسب دلخواه" maxLength={30} />
              <button type="button" className="link-btn" onClick={() => { if (tagText.trim()) m.setForm(previous => ({ ...previous, label: tagText.trim() })); }}>ثبت لیبل</button>
              {m.form.label ? <p>{m.form.label}</p> : null}
            </div> : null}
            {!m.serviceExpense ? <button type="button" className="tx-scan-btn" onClick={() => fileRef.current?.click()}><svg><use href="#i-image" /></svg>افزودن تصویر رسید</button> : null}
            {m.photos.length ? <div className="tx-photos-strip">{m.photos.map(photo => <div key={photo.key} className="tx-photo-mini">
              <a href={photo.existing?.url ?? photo.dataUrl} target="_blank" rel="noreferrer" aria-label="مشاهده تصویر"><img src={photo.existing?.url ?? photo.dataUrl} alt={photo.caption || "تصویر تراکنش"} /></a>
              <button type="button" aria-label="حذف تصویر" disabled={m.offline && !!photo.existing} onClick={() => void m.removePhoto(photo.key)}><svg><use href="#i-x" /></svg></button>
            </div>)}</div> : null}
            {m.serviceExpense ? <p className="tx-simple-hint">نوع، دسته و تاریخ هزینهٔ سرویس ثابت‌اند؛ رسید را از اسناد خانه ثبت کنید.</p> : null}
          </div>
        </details>
        <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" multiple hidden onChange={event => {
          void m.addPhotoFiles(Array.from(event.target.files ?? [])); event.target.value = "";
        }} />
      </fieldset>
      {m.savings && !m.savingsCommitted ? <label className="tx-savings-review"><input type="checkbox" checked={savingsReviewed} disabled={m.busy || m.savingsUnknown}
        onChange={event => setSavingsReviewed(event.target.checked)} /><span>هدف یا کیف، مبلغ و حساب‌های این تراکنش را بررسی و تأیید می‌کنم.</span></label> : null}
      <footer className="tx-simple-footer">
        {blockedOffline && <p role="status" className="tx-photo-offline">
          {m.recurringOccurrence ? "برای ثبت سررسید، به اینترنت وصل شوید و دوباره تأیید کنید."
            : m.serviceExpense ? "برای تغییر هزینهٔ سرویس به اینترنت وصل شوید."
            : m.savings ? "برای ثبت تراکنش خانوادگی به اینترنت وصل شوید."
            : "برای ذخیرهٔ تراکنش با تصویر، به اینترنت وصل شوید و دوباره ذخیره کنید."}
        </p>}
        {m.editing && !m.recurringOccurrence && (m.editing.memberId === member?.id || member?.role === "owner" || member?.role === "admin")
          ? <button type="button" className="icon-btn danger" aria-label="حذف تراکنش" disabled={m.busy || m.savingsUnknown || m.savingsCommitted || (blockedOffline && Boolean(m.serviceExpense || m.savings))} onClick={() => void m.remove(afterSave)}><svg><use href="#i-trash" /></svg></button> : null}
        <button type="submit" className="btn-primary tx-simple-save" data-needs-connection={blockedOffline || undefined} disabled={blockedOffline || m.busy || m.shares.blocked || m.savingsUnknown || m.entryMethod === "sms" && !m.smsType || Boolean(m.savings && !savingsReviewed && !m.savingsCommitted)} aria-busy={m.busy}>{saveLabel}</button>
      </footer>
    </form>
  </Modal>;
}
