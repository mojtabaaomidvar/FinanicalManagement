import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useApp } from "@/app/providers/AppProvider";
import { useToast } from "@/app/providers/ToastProvider";
import type { UseCases } from "@/application/useCases";
import type { EligibleSavingsTransfer, FamilySavingsGoal, FamilyWallet, SavingsAction, SavingsTransfer } from "@/domain/savings/savings.types";
import { useTxFormModel, type SavingsEntryDraft } from "@/features/transaction-form/model/useTxFormModel";
import { TransactionFormFeature } from "@/features/transaction-form/ui/TransactionFormFeature";
import { parseScheduledAmount } from "@/domain/transaction/recurring.rules";
import { Card, Field, JalaliDateInput, Modal } from "@/shared/ui";
import { compareMoney, formatMoney } from "@/shared/lib/money";
import { toInputAmount } from "@/shared/lib/currency";
import { formatISO, formatLong, isoToJalali, jalaliToIso, parse } from "@/shared/lib/jalali";
import { currencyDisplayLabel } from "@/shared/lib/uiLabels";
import { useOnline } from "@/shared/lib/useOnline";
import { useHouseholdRefresh } from "@/shared/lib/useHouseholdRefresh";
import { isAccessDenied, isAppError } from "@/shared/lib/appError";
import "./FamilySavingsFeature.css";

const errorText = (error: unknown) => error instanceof Error ? error.message : "دریافت اطلاعات پس‌انداز انجام نشد؛ دوباره تلاش کنید.";
const emptyForm = () => ({ title: "", note: "", amount: "", date: "", mode: "family_wallet" as FamilySavingsGoal["fundingMode"] });
const goalPath = (goal: FamilySavingsGoal) => `/family-savings/${goal.id}`;

// Keep only unsent input, never balances, permission grants or financial confirmation.
export type SavingsDraft =
  | { kind: "goal"; id?: string; revision?: number; currency: string; form: ReturnType<typeof emptyForm> }
  | { kind: "entry"; walletId?: string; walletRevision?: number; goalId?: string; goalRevision?: number; input: SavingsEntryDraft };
export type SavingsDraftRef = React.MutableRefObject<SavingsDraft | null>;

export function FamilySavingsFeature({ walletsOnly = false, draft }: { walletsOnly?: boolean; draft: SavingsDraftRef }) {
  const { phase, member, family, useCases, shoppingSync, offlineSession } = useApp();
  const online = useOnline();
  const available = phase === "ready" && member?.status === "active" && member.membershipState === "active"
    && Boolean(family && useCases) && online && !shoppingSync.offline && !offlineSession;
  if (!available) return <Card><p className="form-note" role="status">پس‌انداز و کیف خانوادگی به اتصال اینترنت و نشست معتبر نیاز دارند.</p>
    {draft.current && <p className="form-note">بعد از اتصال، همان فرم را در این نشست دوباره باز کنید. اطلاعات و دسترسی شما دوباره بررسی می‌شود.</p>}</Card>;
  return <SavingsContent key={`${family!.id}:${member!.id}:${member!.role}:${walletsOnly}`} useCases={useCases!} walletsOnly={walletsOnly} draft={draft} />;
}

function SavingsContent({ useCases, walletsOnly, draft }: { useCases: UseCases; walletsOnly: boolean; draft: SavingsDraftRef }) {
  const { member, family, members, accounts, txs, subcategories } = useApp();
  const { show } = useToast();
  const scope = useMemo(() => ({ familyId: family!.id, memberId: member!.id }), [family!.id, member!.id]);
  const currency = family?.currency ?? "تومان";
  const [goals, setGoals] = useState<FamilySavingsGoal[]>([]);
  const [wallets, setWallets] = useState<FamilyWallet[]>([]);
  const [canCreate, setCanCreate] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [selectedId, setSelectedId] = useState("");
  const [editing, setEditing] = useState<FamilySavingsGoal | null | undefined>();
  const [form, setForm] = useState(emptyForm);
  const [formError, setFormError] = useState("");
  const [confirmation, setConfirmation] = useState<{ action: SavingsAction; message: string; label: string } | null>(null);
  const [history, setHistory] = useState<SavingsTransfer[]>([]);
  const [eligible, setEligible] = useState<EligibleSavingsTransfer[]>([]);
  const [historyError, setHistoryError] = useState("");
  const [historyLoading, setHistoryLoading] = useState(false);
  const [management, setManagement] = useState(false);
  const [accessWallet, setAccessWallet] = useState<FamilyWallet | null>(null);
  const [accessMember, setAccessMember] = useState("");
  const mounted = useRef(true);
  const sequence = useRef(0);
  const detailSequence = useRef(0);
  const writing = useRef(false);
  const txForm = useTxFormModel(useCases, members, member!.id, show, currency, subcategories);
  const wasOpen = useRef(false);
  useLayoutEffect(() => {
    const { savings, open, activity, savingsCommitted, savingsUnknown } = txForm;
    if (busy || pending || savingsCommitted || savingsUnknown || activity === "save" || activity === "delete") {
      draft.current = null;
    } else if (editing !== undefined) {
      draft.current = { kind: "goal", id: editing?.id, revision: editing?.revision, currency, form };
    } else if (open && savings && !txForm.editing) {
      draft.current = { kind: "entry", walletId: savings.wallet?.id, walletRevision: savings.wallet?.revision,
        goalId: savings.goal?.id, goalRevision: savings.goal?.revision,
        input: { form: txForm.form, currency: txForm.entryCurrency, photos: txForm.photos, shares: txForm.shares.draft } };
    } else if (wasOpen.current) draft.current = null;
    wasOpen.current = open || editing !== undefined;
  }, [draft, busy, pending, editing, form, currency, txForm]);
  const selected = goals.find(goal => goal.id === selectedId);
  const amountText = (amount: string | null) => amount === null ? "نامعلوم" : formatMoney(amount, currency) + " " + currencyDisplayLabel(currency);
  const reload = useCallback(async () => {
    const request = ++sequence.current;
    setLoading(true); setError("");
    const [goalResult, walletResult, retained] = await Promise.allSettled([
      walletsOnly ? Promise.resolve({ goals: [], canCreate: false }) : useCases.familySavings.list(scope),
      useCases.familySavings.wallets(scope), useCases.familySavings.pending(scope),
    ]);
    if (!mounted.current || request !== sequence.current) return;
    const saved = draft.current;
    if (retained.status === "rejected" || retained.value !== null ||
      [goalResult, walletResult].some(result => result.status === "rejected" && isAccessDenied(result.reason))) {
      draft.current = null;
    } else if (saved && goalResult.status === "fulfilled" && walletResult.status === "fulfilled") {
      const goalId = saved.kind === "goal" ? saved.id : saved.goalId;
      const goal = goalResult.value.goals.find(item => item.id === goalId);
      const allowed = saved.kind === "goal"
        ? saved.currency === currency && (saved.id ? goal?.canManage && goal.revision === saved.revision : goalResult.value.canCreate)
        : (!saved.goalId || goal?.status === "active" && goal.revision === saved.goalRevision) &&
          (!saved.walletId || walletResult.value.some(wallet => wallet.id === saved.walletId && wallet.revision === saved.walletRevision
            && !wallet.archived && wallet.balance !== null && (!saved.goalId || wallet.goalId === saved.goalId)));
      if (!allowed) draft.current = null;
    }
    setGoals(goalResult.status === "fulfilled" ? goalResult.value.goals : []);
    setCanCreate(goalResult.status === "fulfilled" && goalResult.value.canCreate);
    setWallets(walletResult.status === "fulfilled" ? walletResult.value : []);
    setPending(retained.status === "rejected" || retained.value !== null);
    const failures = [goalResult, walletResult, retained].filter(result => result.status === "rejected");
    if (failures.length) setError(failures.map(result => errorText((result as PromiseRejectedResult).reason)).join(" "));
    setLoading(false);
  }, [useCases, scope, walletsOnly, draft, currency]);
  useEffect(() => { mounted.current = true; void reload(); return () => { mounted.current = false; sequence.current += 1; detailSequence.current += 1; }; }, [reload]);
  useHouseholdRefresh(reload);
  useEffect(() => {
    const request = ++detailSequence.current;
    setHistory([]); setEligible([]); setHistoryError("");
    if (!selected) { setHistoryLoading(false); return; }
    setHistoryLoading(true);
    void Promise.allSettled([useCases.familySavings.transfers(scope, selected.id, management && selected.canManage),
      selected.fundingMode === "personal_accounts" && selected.status === "active" ? useCases.familySavings.eligible(scope, selected.id) : Promise.resolve([]),
    ]).then(([rows, choices]) => {
      if (!mounted.current || request !== detailSequence.current) return;
      if (rows.status === "fulfilled") setHistory(rows.value); else setHistoryError(errorText(rows.reason));
      if (choices.status === "fulfilled") setEligible(choices.value); else setHistoryError(errorText(choices.reason));
      setHistoryLoading(false);
    });
  }, [selected, management, scope, useCases]);

  async function run(action: SavingsAction) {
    if (writing.current || pending || txForm.open || navigator.onLine === false) return;
    writing.current = true; setBusy(true); setFormError("");
    let saved = false;
    try {
      await useCases.familySavings.execute(scope, action);
      saved = true;
      if (!mounted.current) return;
      setConfirmation(null); setEditing(undefined); setAccessWallet(null); show("تغییر پس‌انداز ذخیره شد.");
    } catch (failure) {
      if (!mounted.current) return;
      setFormError(errorText(failure)); show(errorText(failure));
      if (isAppError(failure) && [401, 403, 404].includes(failure.status ?? 0)) { setGoals([]); setWallets([]); setSelectedId(""); setEditing(undefined); setConfirmation(null); }
    } finally {
      if (mounted.current) {
        try { setPending((await useCases.familySavings.pending(scope)) !== null); } catch { setPending(true); }
        if (saved) await reload();
        writing.current = false; setBusy(false);
      }
    }
  }
  async function resolve() {
    if (writing.current) return;
    writing.current = true; setBusy(true);
    try {
      const receipt = await useCases.familySavings.resolve(scope);
      if (!mounted.current) return;
      if (receipt) { setEditing(undefined); setConfirmation(null); show("ذخیرهٔ عملیات قبلی با رسید تأیید شد."); }
      await reload();
    } catch (failure) { if (mounted.current) { setError(errorText(failure)); show(errorText(failure)); } }
    finally { if (mounted.current) { writing.current = false; setBusy(false); } }
  }
  function openForm(goal: FamilySavingsGoal | null) {
    setSelectedId(""); setFormError(""); setEditing(goal);
    const saved = draft.current;
    if (saved?.kind === "goal" && saved.id === goal?.id && saved.revision === goal?.revision && saved.currency === currency) {
      setForm(saved.form);
      return;
    }
    setForm(goal ? { title: goal.title, note: goal.note ?? "", amount: toInputAmount(goal.targetAmount, currency),
      date: goal.targetDate ? formatISO(isoToJalali(goal.targetDate)) : "", mode: goal.fundingMode } : emptyForm());
  }
  function saveGoal() {
    const amount = parseScheduledAmount(form.amount, currency);
    const date = form.date ? parse(form.date) : null;
    if (!form.title.trim() || amount === null || compareMoney(amount, "0") <= 0 || form.date && !date) {
      setFormError("عنوان، مبلغ مثبت و تاریخ انتخاب‌شده را بررسی کنید."); return;
    }
    void run({ path: editing ? goalPath(editing) : "/family-savings", method: editing ? "PATCH" : "POST",
      values: { title: form.title.trim(), note: form.note.trim() || null, target_amount: amount,
        target_date: date ? jalaliToIso(date) : null, ...(editing ? { base_revision: editing.revision } : { funding_mode: form.mode }) } });
  }
  const locked = busy || loading || pending;
  const confirmAction = (goal: FamilySavingsGoal, suffix: string, method: SavingsAction["method"], message: string, label: string, extra = {}) => {
    setSelectedId(""); setFormError(""); setConfirmation({ action: { path: goalPath(goal) + suffix, method,
      values: { base_revision: goal.revision, ...extra } }, message, label });
  };
  const startPayment = (wallet: FamilyWallet | undefined, goal?: FamilySavingsGoal) => {
    const saved = draft.current;
    let input = saved?.kind === "entry" && saved.walletId === wallet?.id && saved.walletRevision === wallet?.revision &&
      saved.goalId === goal?.id && saved.goalRevision === goal?.revision ? saved.input : undefined;
    if (input) {
      const valid = (id: string, source: boolean) => !id || id === wallet?.id || accounts.some(account =>
        account.id === id && account.familyId === scope.familyId && (!source || account.memberId === scope.memberId));
      const { accountId, toAccountId } = input.form;
      const sourceValid = valid(accountId, true);
      const destinationValid = valid(toAccountId, false);
      if (!sourceValid || !destinationValid) {
        input = { ...input, form: { ...input.form, accountId: sourceValid ? accountId : "",
          toAccountId: destinationValid ? toAccountId : "", paymentMethod: "", feeChoice: "", feeMethod: "" } };
      }
    }
    setSelectedId(""); txForm.openSavings({ scope, wallet, goal }, undefined, input);
  };
  return <section className="family-savings" aria-label={walletsOnly ? "کیف‌های خانوادگی" : "خرید بزرگ و پس‌انداز خانوادگی"} aria-busy={loading || busy}>
    <div className="savings-heading"><div><h2>{walletsOnly ? "کیف‌های خانوادگی" : "خرید بزرگ خانوادگی"}</h2>
      <p className="form-note">{walletsOnly ? "ماندهٔ دفتر واقعی؛ جدا از جمع حساب‌های شخصی بالا" : "پیشرفت از تراکنش واقعی محاسبه می‌شود."}</p></div>
      <button type="button" className="btn-secondary" disabled={busy || loading} onClick={() => void reload()}>تازه‌سازی</button></div>
    {pending ? <Card><p role="status">نتیجهٔ یک عملیات قبلی مشخص نیست؛ ابتدا رسید همان عملیات را بررسی کنید.</p>
      <button type="button" className="btn-secondary" disabled={busy} onClick={() => void resolve()}>بررسی رسید عملیات قبلی</button></Card> : null}
    {error ? <Card><p role="alert">{error}</p></Card> : null}
    {loading ? <p className="form-note" role="status">در حال دریافت پس‌انداز خانوادگی…</p> : null}
    {!walletsOnly ? <><button type="button" className="btn-primary" disabled={locked || !canCreate} onClick={() => openForm(null)}>ساخت هدف خانوادگی</button>
      {goals.map(goal => <Card key={goal.id}><button type="button" className="savings-goal" disabled={busy} onClick={() => { setManagement(false); setSelectedId(goal.id); }}>
        <span className="savings-heading"><b>{goal.title}</b><span>{goal.status === "archived" ? "آرشیو" : "فعال"}</span></span>
        <span>{goal.fundingMode === "family_wallet" ? "ماندهٔ کیف خانوادگی" : "مبلغ تخصیص‌یافته"}: <b>{amountText(goal.progress)}</b></span>
        <span>مبلغ هدف: {amountText(goal.targetAmount)}</span>
        {goal.surplus !== null && compareMoney(goal.surplus, "0") > 0 ? <span>مازاد: {amountText(goal.surplus)}</span> : null}
        {goal.progress !== null && compareMoney(goal.progress, "0") < 0 ? <span>تخصیص منفی است؛ انتقال‌های پیوندخورده را بررسی کنید.</span> : null}
      </button></Card>)}
      {!loading && !error && !goals.length ? <p className="form-note">هنوز هدف خانوادگی قابل مشاهده‌ای ندارید.</p> : null}</> : null}
    {wallets.filter(wallet => walletsOnly || !wallet.goalId).map((wallet, index) => <Card key={wallet.id}><div className="savings-wallet">
      <h3>{wallet.title} · {index + 1}</h3><p>{wallet.goalId ? "متصل به هدف خانوادگی" : "کیف مستقل؛ هدف فعالی به آن متصل نیست"}</p><b>{amountText(wallet.balance)}</b>
      <button type="button" className="btn-secondary" disabled={locked || wallet.balance === null} onClick={() => startPayment(wallet)}>ثبت تراکنش کیف</button>
      <details><summary>تراکنش‌های این کیف</summary>{txs.filter(tx => tx.accountId === wallet.id || tx.toAccountId === wallet.id).map(tx => <div className="savings-history" key={tx.id}>
        <span>{formatLong(isoToJalali(tx.date))} · {amountText(tx.amount)}</span><button type="button" className="link-btn" disabled={locked || tx.sourceKind === "transfer_fee" || tx.memberId !== member!.id && !["owner", "admin"].includes(member!.role)}
          onClick={() => txForm.openSavings({ scope, wallet }, tx)}>ویرایش تراکنش</button></div>)}</details>
      {!wallet.goalId && wallet.canManage ? <button type="button" className="link-btn" disabled={locked} onClick={() => { setAccessMember(""); setAccessWallet(wallet); }}>مدیریت دسترسی کیف</button> : null}
    </div></Card>)}
    <Modal open={Boolean(selected) && !txForm.open} onClose={() => setSelectedId("")} title={selected?.title} sheetClassName="goals-sheet" dragToClose>
      {selected ? <div className="savings-detail"><dl className="goals-facts"><div><dt>مبلغ هدف</dt><dd>{amountText(selected.targetAmount)}</dd></div>
        <div><dt>{selected.fundingMode === "family_wallet" ? "ماندهٔ کیف" : "تخصیص کل"}</dt><dd>{amountText(selected.progress)}</dd></div>
        <div><dt>سهم خالص من</dt><dd>{amountText(selected.myContribution)}</dd></div><div><dt>باقی‌مانده</dt><dd>{amountText(selected.remaining)}</dd></div>
        <div><dt>مازاد</dt><dd>{amountText(selected.surplus)}</dd></div><div><dt>موعد</dt><dd>{selected.targetDate ? formatLong(isoToJalali(selected.targetDate)) : "بدون موعد"}</dd></div></dl>
        {selected.note ? <p className="goals-note">{selected.note}</p> : null}
        {selected.fundingMode === "personal_accounts" ? <><p className="form-note">تخصیص، موجودی تضمین‌شده یا رزرو پول نیست. انتخاب حساب، انتقال‌های قبلی را خودکار به هدف وصل نمی‌کند.</p>
          <fieldset disabled={locked || selected.status !== "active"}><legend>حساب‌های مشارکت من</legend>{accounts.filter(account => account.memberId === member!.id).map(account => <label className="goals-check" key={account.id}>
            <input type="checkbox" checked={selected.myAccounts.some(item => item.accountId === account.id && item.active)} onChange={event => confirmAction(selected, `/accounts/${account.id}`, "PUT", "انتخاب این حساب فقط برای انتقال‌های صریح بعدی به کار می‌رود؛ سهم قبلی حفظ می‌شود.", "تأیید انتخاب حساب", { active: event.target.checked })} /><span>{account.title}</span></label>)}</fieldset>
          <button type="button" className="btn-primary" disabled={locked || selected.status !== "active" || !selected.myAccounts.some(item => item.active)} onClick={() => startPayment(undefined, selected)}>انتقال جدید و تخصیص به هدف</button>
          <details><summary>پیوند انتقال ثبت‌شده</summary>{eligible.map(tx => <div className="savings-history" key={tx.id}><span>{formatLong(isoToJalali(tx.date))} · {amountText(tx.amount)}</span>
            <button type="button" className="link-btn" disabled={locked} onClick={() => confirmAction(selected, `/transfers/${tx.id}`, "PUT", "این انتقال واقعی به همین هدف پیوند می‌خورد؛ پول تازه‌ای ساخته نمی‌شود.", "تأیید پیوند انتقال", { transaction_fingerprint: tx.fingerprint })}>انتخاب این انتقال</button></div>)}
            {!eligible.length && !historyLoading && !historyError ? <p className="form-note">انتقال قابل پیوندی پیدا نشد.</p> : null}</details></> : <button type="button" className="btn-primary" disabled={locked || !wallets.some(wallet => wallet.id === selected.walletAccountId && wallet.balance !== null)}
            onClick={() => startPayment(wallets.find(wallet => wallet.id === selected.walletAccountId), selected)}>ثبت تراکنش کیف این هدف</button>}
        {selected.canManage ? <details><summary>مدیریت هدف و دعوت‌ها</summary><div className="savings-actions">
          <button type="button" className="btn-secondary" disabled={locked} onClick={() => openForm(selected)}>ویرایش هدف خانوادگی</button>
          <button type="button" className="btn-secondary" disabled={locked} onClick={() => confirmAction(selected, selected.status === "active" ? "/archive" : "/reopen", "POST", "وضعیت هدف تغییر می‌کند؛ پول کیف و تراکنش‌ها حفظ می‌شوند.", selected.status === "active" ? "تأیید آرشیو" : "تأیید بازگشایی")}>{selected.status === "active" ? "آرشیو هدف" : "بازگشایی هدف"}</button>
          {members.filter(person => person.status === "active" && person.membershipState === "active" && person.id !== selected.createdBy && !["owner", "admin"].includes(person.role)).map(person => {
            const invited = selected.participants.some(item => item.memberId === person.id && item.active);
            return <button type="button" key={person.id} className="btn-secondary" disabled={locked || selected.status !== "active" && !invited}
              onClick={() => confirmAction(selected, `/members/${person.id}`, invited ? "DELETE" : "PUT", invited ? "دسترسی این عضو به هدف و کیف متصل قطع می‌شود؛ تاریخچه و پول حفظ می‌شوند." : "این عضو عنوان و پیشرفت کل و سهم خودش را می‌بیند و در حالت کیف، امکان پرداخت از کیف را خواهد داشت.", invited ? "تأیید لغو دعوت" : "تأیید دعوت")}>{invited ? "لغو دعوت" : "دعوت"} · {person.name}</button>;
          })}
          <button type="button" className="btn-secondary goals-danger-text" disabled={locked} onClick={() => confirmAction(selected, "", "DELETE", "عنوان، یادداشت و پیوندهای هدف حذف می‌شوند؛ کیف، دسترسی مستقل و همهٔ تراکنش‌ها باقی می‌مانند.", "تأیید حذف هدف")}>حذف هدف خانوادگی</button>
        </div></details> : null}
        <h3>تاریخچهٔ مشارکت</h3>{selected.canManage ? <label className="goals-check"><input type="checkbox" checked={management} onChange={event => setManagement(event.target.checked)} /><span>نمای مدیریتیِ مشارکت‌ها</span></label> : <p className="form-note">فقط سهم خودتان نمایش داده می‌شود.</p>}
        {historyLoading ? <p role="status">در حال دریافت تاریخچه…</p> : null}{historyError ? <p role="alert">{historyError}</p> : null}
        {history.map(row => <div className="savings-history" key={`${row.transactionId}:${row.direction}`}><span>{row.direction === "credit" ? "افزایش سهم" : "کاهش سهم"} · {amountText(row.amount)} · {formatLong(isoToJalali(row.date))}</span>
          {management ? <span>{members.find(person => person.id === row.memberId)?.name ?? "عضو خارج‌شده"}</span> : null}
          {selected.fundingMode === "personal_accounts" ? <button type="button" className="link-btn" disabled={locked} onClick={() => confirmAction(selected, `/transfers/${row.transactionId}`, "DELETE", "پیوند این انتقال از هدف جدا می‌شود؛ خود تراکنش و پول تغییری نمی‌کند.", "تأیید جداسازی انتقال")}>جداسازی پیوند</button> : null}</div>)}
        {!historyLoading && !historyError && !history.length ? <p className="form-note">مشارکتی در این نما ثبت نشده است.</p> : null}
      </div> : null}
    </Modal>
    <Modal open={editing !== undefined} onClose={() => { if (!busy) setEditing(undefined); }} title={editing ? "ویرایش هدف خانوادگی" : "هدف خانوادگی جدید"} sheetClassName="goals-sheet" dragToClose>
      <form autoComplete="off" onSubmit={event => { event.preventDefault(); saveGoal(); }}><fieldset className="goals-fields" disabled={locked}>
        <Field label="عنوان هدف خانوادگی"><input className="text-input" aria-label="عنوان هدف خانوادگی" required maxLength={120} value={form.title} onChange={event => setForm(previous => ({ ...previous, title: event.target.value }))} /></Field>
        <Field label="مبلغ هدف"><input className="text-input" aria-label="مبلغ هدف" required inputMode="decimal" dir="ltr" value={form.amount} onChange={event => setForm(previous => ({ ...previous, amount: event.target.value }))} /></Field><p className="form-note">{currencyDisplayLabel(currency)}</p>
        <Field label="روش تأمین"><select className="text-input" aria-label="روش تأمین" disabled={Boolean(editing)} value={form.mode} onChange={event => setForm(previous => ({ ...previous, mode: event.target.value as FamilySavingsGoal["fundingMode"] }))}>
          <option value="family_wallet">کیف خانوادگی اختصاصی</option><option value="personal_accounts">حساب‌های شخصی مشارکت‌کنندگان</option></select></Field>
        <p className="form-note">{form.mode === "family_wallet" ? "کیف از صفر ساخته می‌شود؛ افزایش مانده فقط با تراکنش واقعی است. دعوت‌شده‌ها می‌توانند از کیف پرداخت کنند." : "فقط انتقالی که صریحاً انتخاب شود در تخصیص محاسبه می‌شود؛ پول در حساب شخصی می‌ماند."}</p>
        <Field label="موعد هدف"><JalaliDateInput value={form.date} onChange={date => setForm(previous => ({ ...previous, date }))} placeholder="اختیاری؛ انتخاب تاریخ" minYear={1300} maxYear={1500} /></Field>
        {form.date ? <button type="button" className="link-btn" onClick={() => setForm(previous => ({ ...previous, date: "" }))}>پاک‌کردن موعد هدف</button> : null}
        <Field label="یادداشت مدیریتی"><textarea className="text-input" aria-label="یادداشت مدیریتی" maxLength={2000} rows={3} value={form.note} onChange={event => setForm(previous => ({ ...previous, note: event.target.value }))} /></Field>
        <p className="form-note">روش تأمین پس از ساخت ثابت است. یادداشت فقط برای سازنده و مدیرهای فعال نمایش داده می‌شود.</p>
      </fieldset>{formError ? <p className="form-error" role="alert">{formError}</p> : null}
        <button type="submit" className="btn-primary" disabled={locked}>{busy ? "در حال ذخیره…" : editing ? "تأیید و ذخیرهٔ هدف" : "تأیید و ساخت هدف"}</button></form>
    </Modal>
    <Modal open={Boolean(confirmation)} onClose={() => { if (!busy) setConfirmation(null); }} title="تأیید تغییر پس‌انداز" sheetClassName="goals-sheet">
      <p className="modal-sub">{confirmation?.message}</p>{formError ? <p className="form-error" role="alert">{formError}</p> : null}
      <button type="button" className="btn-primary" disabled={locked} onClick={() => { if (confirmation) void run(confirmation.action); }}>{confirmation?.label}</button>
      <button type="button" className="btn-secondary" disabled={busy} onClick={() => setConfirmation(null)}>انصراف</button>
    </Modal>
    <Modal open={Boolean(accessWallet)} onClose={() => { if (!busy) setAccessWallet(null); }} title="دسترسی کیف مستقل" sheetClassName="goals-sheet">
      <p className="modal-sub">عضو مجاز می‌تواند مانده را ببیند و از این کیف پرداخت کند. لغو دسترسی پول یا تاریخچه را حذف نمی‌کند.</p>
      <Field label="عضو خانواده"><select className="text-input" aria-label="عضو خانواده برای دسترسی کیف" value={accessMember} disabled={locked} onChange={event => setAccessMember(event.target.value)}><option value="">انتخاب عضو…</option>
        {members.filter(person => person.status === "active" && person.membershipState === "active" && person.id !== member!.id && !["owner", "admin"].includes(person.role)).map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</select></Field>
      {[true, false].map(active => <button type="button" key={String(active)} className="btn-secondary" disabled={locked || !accessMember} onClick={() => {
        if (!accessWallet) return;
        const wallet = accessWallet; setAccessWallet(null); setFormError("");
        setConfirmation({ action: { path: `/family-wallets/${wallet.id}/members/${accessMember}`, method: "PUT", values: { base_revision: wallet.revision, active } },
          message: active ? "این عضو امکان مشاهده و پرداخت از کیف را خواهد داشت." : "دسترسی این عضو از کیف قطع می‌شود؛ پول و تاریخچه حفظ می‌شوند.", label: active ? "تأیید اعطای دسترسی" : "تأیید لغو دسترسی" });
      }}>{active ? "اعطای دسترسی" : "لغو دسترسی"}</button>)}
    </Modal>
    <TransactionFormFeature form={txForm} onSaved={reload} />
  </section>;
}
