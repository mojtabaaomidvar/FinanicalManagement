/* مدل فرم تراکنش — افزودن/ویرایش با اعتبارسنجی */

import { useEffect, useRef, useState } from "react";
import { useServerConnection } from "@/app/useServerConnection";
import { useAssetShares } from "./useAssetShares";
import type { Subcategory } from "@/domain/category/subcategory.types";
import type {
  AssetAllocation,
  Transaction,
  TxRepeat,
  TransferFeeMethod,
  PaymentMethod,
} from "@/domain/transaction/transaction.types";
import type { UseCases } from "@/application/useCases";
import type { Member } from "@/domain/family/family.types";
import { defaultCategoryOf } from "@/domain/category/category.catalog";
import { parse } from "@/shared/lib/jalali";
import { jalaliToIso } from "@/shared/lib/jalali";
import {
  liveFormatJalaliDate,
  nowTime,
} from "@/shared/lib/format";
import { normalizeExpressionInput, formatExpressionValue } from "@/shared/ui";
import { compressImage } from "@/shared/lib/image";
import { toInputAmount } from "@/shared/lib/currency";
import { addMoney, compareMoney, convertMoney, moneyFits, multiplyMoney } from "@/shared/lib/money";
import { isoToJalali, today, formatISO } from "@/shared/lib/jalali";
import { expenseBalanceWarning, type ExpenseBalanceWarning } from "./expenseBalance";
import { occurrenceStatus, parseScheduledAmount, recurringTemplate } from "@/domain/transaction/recurring.rules";
import { clearPendingOccurrence, readPendingOccurrence, rememberPendingOccurrence } from "./pendingOccurrence";
import type { FamilySavingsGoal, FamilyWallet, SavingsScope, SavingsReceipt } from "@/domain/savings/savings.types";
import { toTransactionBody } from "@/infrastructure/repositories/transactionRepository";
import { smsEntryDraft, smsEntryType } from "@/domain/transaction/smsEntry";
import { splitSmsBlocks } from "@/shared/lib/sms-parser";
import { suggestSmsAccount } from "@/domain/sms/sms-parser-account-suggestion";
import type { BankSms, SmsTxType } from "@/domain/sms/sms.types";
import type { Account } from "@/domain/account/account.types";
import { clearSmsReceipt, readSmsReceipt } from "@/features/pending-sms/model/pendingSmsReceipt";
import { clearPendingDraft, readPendingDraft } from "@/features/pending-sms/model/smsDraftStorage";

export interface SavingsTxContext { scope: SavingsScope; wallet?: FamilyWallet; goal?: FamilySavingsGoal }
export interface SavingsEntryDraft {
  form: TxFormState;
  currency: string;
  photos: TxPhotoItem[];
  shares?: AssetAllocation[];
}

export interface TxFormState {
  type: "expense" | "income" | "transfer";
  amount: string;
  categoryId: string;
  date: string;
  /** ساعت ثبت — "HH:MM" یا "" */
  time: string;
  memberId: string;
  note: string;
  /** حساب منشا (هزینه/انتقال) یا مقصد واریز (درآمد) — الزامی */
  accountId: string;
  /** حساب مقصد انتقال — الزامی برای type=transfer */
  toAccountId: string;
  feeChoice: "" | "yes" | "no";
  paymentMethod: "" | PaymentMethod;
  feeMethod: "" | TransferFeeMethod;
  /** لیبل آزاد (زیردسته) — اختیاری؛ در صورت پر بودن ساخته/یافته می‌شود */
  label: string;
  /** دوره تکرار */
  repeat: TxRepeat;
  /** تاریخ پایان تکرار — الزامی وقتی repeat ≠ none ("۱۴۰۴/۰۶/۱۵") */
  repeatEnd: string;
}

/** تصویر پیوست در فرم — موجود (سمت سرور) یا در صف آپلود */
export interface TxPhotoItem {
  key: string;
  existing?: { id: string; url: string; caption: string | null };
  dataUrl?: string;
  /** Keep a successful upload when linking the receipt needs another attempt. */
  uploadedUrl?: string;
  caption: string;
}

const MAX_PHOTOS = 8;

export function useTxFormModel(
  useCases: UseCases,
  members: Member[],
  currentMemberId: string,
  notify: (m: string) => void,
  currency: string = "تومان",
  subcategories: Subcategory[] = [],
  mayWrite: () => boolean = () => true,
) {
  const { offline, canSend, startCheck } = useServerConnection();
  const saving = useRef(false);
  const generation = useRef(0);
  const mounted = useRef(true);
  const scope = useRef({ currentMemberId, useCases });
  if (scope.current.currentMemberId !== currentMemberId || scope.current.useCases !== useCases) {
    scope.current = { currentMemberId, useCases };
  }
  const savedTransaction = useRef<Transaction | null>(null);
  const confirmedSavings = useRef<SavingsReceipt | null>(null);
  const [savings, setSavings] = useState<SavingsTxContext | null>(null);
  const [savingsUnknown, setSavingsUnknown] = useState(false);
  const [savingsCommitted, setSavingsCommitted] = useState(false);
  const reviewedBalance = useRef<ExpenseBalanceWarning | null>(null);
  const [editing, setEditing] = useState<Transaction | null>(null);
  const serviceExpense = editing?.sourceKind === "vehicle_service";
  const [open, setOpen] = useState(false);
  const [entryMethod, setEntryMethod] = useState<"manual" | "sms" | "receipt" | null>(null);
  const [bankSms, setBankSms] = useState("");
  const [smsId, setSmsId] = useState<string | null>(null);
  const [smsEntryNotice, setSmsEntryNotice] = useState("");
  const [smsType, setSmsType] = useState<SmsTxType | null>(null);
  const [smsNeedsTypeReview, setSmsNeedsTypeReview] = useState(false);
  const [smsBatch, setSmsBatch] = useState<{ messages: string[]; index: number } | null>(null);
  const smsAutoProcessTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const processLatestBankSms = useRef(processBankSms);
  processLatestBankSms.current = processBankSms;
  const [fullscreenOnMobile, setFullscreenOnMobile] = useState(false);
  const [form, writeForm] = useState<TxFormState>(defaults());
  const [photos, setPhotos] = useState<TxPhotoItem[]>([]);
  const [activity, setActivity] = useState<"checkBalance" | "checkOccurrence" | "save" | "saveCategory" | "delete" | "preparePhotos" | "removePhoto" | null>(null);
  const [categoryError, setCategoryError] = useState<string | null>(null);
  const busy = activity !== null;
  const [receiptError, setReceiptError] = useState<string | null>(null);
  const [balanceWarning, setBalanceWarning] = useState<ExpenseBalanceWarning | null>(null);
  const [occurrenceError, setOccurrenceError] = useState<string | null>(null);
  /* وقتی فرم برای «تحقق» یک سررسید تراکنش تکرارشونده باز شده باشد:
     تراکنش واقعی جدید ثبت می‌شود و بعد همان سررسید علامت رسیدگی می‌خورد
     تا دوباره پرسیده نشود. (بخش ۳.۲) */
  const [occurrence, setOccurrence] = useState<{
    recurringId: string;
    dueDate: string;
    familyId: string;
    acknowledged?: boolean;
  } | null>(null);
  const occurrencePending = occurrence !== null && editing !== null;
  const needsServer = Boolean(occurrence || savings || serviceExpense || photos.length);
  /** ارز ورودی مبلغ — مستقل از ارز اصلی، همان لحظه ثبت */
  const [entryCurrency, setEntryCurrency] = useState<string>(currency);
  const shares = useAssetShares(useCases, open && (entryMethod === "manual" || Boolean(savings?.wallet)) && !editing?.sourceKind
    && !editing?.allocationExcluded && !occurrencePending && form.type === "expense" && form.repeat === "none",
    editing, parseScheduledAmount(form.amount, entryCurrency), entryCurrency);

  function setForm(update: Parameters<typeof writeForm>[0]) {
    if (!saving.current && !occurrencePending && !savingsUnknown && !savingsCommitted) {
      setCategoryError(null);
      reviewedBalance.current = null;
      setBalanceWarning(null);
      writeForm(previous => {
        const next = typeof update === "function" ? update(previous) : update;
        return next.accountId !== previous.accountId || next.toAccountId !== previous.toAccountId || next.type !== previous.type
          ? { ...next, feeChoice: "", feeMethod: "", paymentMethod: "" } : next;
      });
    }
  }

  function currentRequest() {
    const capturedScope = scope.current;
    const capturedGeneration = generation.current;
    return () => mounted.current && scope.current === capturedScope && generation.current === capturedGeneration;
  }

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; generation.current += 1; clearSmsAutoProcess(); };
  }, []);

  useEffect(() => {
    clearSmsAutoProcess();
    generation.current += 1;
    saving.current = false;
    savedTransaction.current = null;
    reviewedBalance.current = null;
    setBalanceWarning(null);
    setActivity(null); setOpen(false); setEditing(null); setOccurrence(null);
    shares.reset();
    setPhotos([]); setReceiptError(null); writeForm(defaults());
    setCategoryError(null);
    setOccurrenceError(null);
    setSavings(null); setSavingsUnknown(false); setSavingsCommitted(false); confirmedSavings.current = null;
    setSmsType(null); setSmsNeedsTypeReview(false);
    setSmsBatch(null);
  }, [currentMemberId, useCases]);

  function defaults(): TxFormState {
    return {
      type: "expense",
      amount: "",
      categoryId: "" /* بدون دسته → گرید انتخاب دسته نمایش داده می‌شود */,
      date: formatISO(today()),
      time: nowTime(),
      memberId: currentMemberId,
      note: "",
      accountId: "",
      toAccountId: "",
      feeChoice: "",
      paymentMethod: "",
      feeMethod: "",
      label: "",
      repeat: "none",
      repeatEnd: "",
    };
  }

  function clearSmsAutoProcess() {
    if (smsAutoProcessTimer.current !== null) {
      clearTimeout(smsAutoProcessTimer.current);
      smsAutoProcessTimer.current = null;
    }
  }

  function openNew(options: { fullscreenOnMobile?: boolean } = {}) {
    if (!mayWrite()) return;
    if (saving.current) return;
    shares.reset();
    clearSmsAutoProcess();
    generation.current += 1;
    savedTransaction.current = null;
    setSavings(null); setSavingsUnknown(false); setSavingsCommitted(false); confirmedSavings.current = null;
    setFullscreenOnMobile(options.fullscreenOnMobile ?? false);
    setEditing(null);
    setEntryMethod(null); setBankSms(""); setSmsId(null); setSmsEntryNotice("");
    setSmsType(null); setSmsNeedsTypeReview(false);
    setSmsBatch(null);
    setOccurrence(null);
    setOccurrenceError(null);
    writeForm(defaults());
    setPhotos([]);
    setReceiptError(null);
    setCategoryError(null);
    setEntryCurrency(currency);
    setOpen(true);
  }

  function openEdit(tx: Transaction, savingsContext?: SavingsTxContext) {
    if (!mayWrite()) return;
    clearSmsAutoProcess();
    setEntryMethod("manual"); setBankSms(""); setSmsId(null); setSmsEntryNotice("");
    setSmsBatch(null);
    setFullscreenOnMobile(false);
    if (saving.current) return;
    if (!savingsContext && tx.familyWalletIds?.length) {
      void prepareSavingsEdit(tx);
      return;
    }
    if (tx.sourceKind === "transfer_fee") return notify("برای تغییر کارمزد، پرداخت اصلی را ویرایش کنید.");
    if (tx.sourceKind === "wallet_correction") return notify("تراکنش اصلاح موجودی تغییرناپذیر است؛ اصلاح تازه را از کیف پول ثبت کنید.");
    generation.current += 1;
    setSavings(null); setSavingsUnknown(false); setSavingsCommitted(false); confirmedSavings.current = null;
    savedTransaction.current = tx;
    shares.reset();
    setEditing(tx);
    setOccurrence(null);
    setOccurrenceError(null);
    writeForm({
      type: tx.type,
      amount: formatExpressionValue(toInputAmount(tx.amount, currency)),
      categoryId: tx.category,
      date: formatISO(isoToJalali(tx.date)),
      time: tx.time ?? "",
      memberId: tx.memberId,
      note: tx.note ?? "",
      accountId: tx.accountId ?? "",
      toAccountId: tx.toAccountId ?? "",
      feeChoice: tx.transferFeeMethod ? "yes" : tx.type === "expense" ? "" : "no",
      paymentMethod: tx.paymentMethod ?? (tx.transferFeeMethod && tx.type === "expense" ? "bank_transfer" : ""),
      feeMethod: tx.transferFeeMethod ?? "",
      label: subcategories.find((s) => s.id === tx.subcategoryId)?.name ?? "",
      repeat: tx.repeat,
      repeatEnd: tx.repeatEnd ? formatISO(isoToJalali(tx.repeatEnd)) : "",
    });
    setPhotos(
      tx.photos.map((p) => ({
        key: p.id,
        existing: { id: p.id, url: p.url, caption: p.caption },
        caption: p.caption ?? "",
      })),
    );
    setEntryCurrency(currency);
    setReceiptError(null);
    setCategoryError(null);
    setOpen(true);
  }

  async function openSms(sms: BankSms) {
    if (!mayWrite()) return;
    if (saving.current) return;
    const receiptScope = { familyId: sms.familyId, memberId: currentMemberId, smsId: sms.id };
    const existingId = readSmsReceipt(receiptScope);
    if (existingId) {
      saving.current = true; setActivity("checkOccurrence");
      const current = currentRequest();
      try {
        const existing = (await useCases.listTransactions.execute()).find(tx => tx.id === existingId
          && tx.familyId === sms.familyId && tx.memberId === currentMemberId);
        if (!current()) return;
        if (!existing) throw new Error("تراکنش قبلی این پیامک پیدا نشد؛ پیش از ثبت دوباره، سابقه را بررسی کنید.");
        await useCases.recordSms.execute(sms, existing, { transactionId: existingId, isCurrent: current });
        if (!current()) return;
        clearSmsReceipt(receiptScope); clearPendingDraft(receiptScope);
        saving.current = false; setActivity(null); openEdit(existing);
        return;
      } catch (error) { if (current()) notify((error as Error).message || "بازیابی ثبت قبلی پیامک انجام نشد؛ دوباره تلاش کنید."); }
      finally { if (current()) { saving.current = false; setActivity(null); } }
      return;
    }
    const previous = readPendingDraft(receiptScope);
    openNew(); setEntryMethod("sms"); setBankSms(sms.rawText); setSmsId(sms.id);
    const detected = smsEntryType(sms.rawText);
    const type = detected === "transfer" ? detected : previous?.type ?? detected;
    const draft = smsEntryDraft(sms.rawText, type, currency);
    const compatible = previous?.type === type ? previous : null;
    setSmsType(type); setSmsNeedsTypeReview(type === null);
    if (type === null) setSmsEntryNotice("نوع پیامک مشخص نیست؛ هزینه، درآمد یا انتقال است؟");
    const previousAmount = previous ? parseScheduledAmount(previous.amount, previous.currency) : null;
    writeForm(values => ({ ...values, type: type ?? "expense",
      amount: previousAmount !== null ? formatExpressionValue(toInputAmount(previousAmount, currency)) : draft?.amount ?? "",
      date: previous?.date ?? draft?.date ?? values.date, time: previous?.time ?? draft?.time ?? "",
      accountId: previous?.accountId ?? sms.accountId ?? "", toAccountId: type === "transfer" ? compatible?.toAccountId ?? "" : "",
      categoryId: type === "transfer" ? "transfer" : compatible?.categoryId ?? draft?.category ?? "",
      note: previous?.note ?? "", label: type === "transfer" ? "" : compatible?.label ?? "",
      paymentMethod: type === "expense" ? compatible?.paymentMethod ?? "" : "", feeMethod: compatible?.feeMethod ?? "", feeChoice: compatible?.feeChoice ?? "" }));
  }

  function openSavings(context: SavingsTxContext, tx?: Transaction, draft?: SavingsEntryDraft) {
    if (!mayWrite() || !canSend()) return;
    if (saving.current || context.scope.memberId !== currentMemberId) return;
    if (tx) openEdit(tx, context); else openNew();
    setSavings(context);
    if (!tx && draft && draft.form.memberId === currentMemberId) {
      writeForm(draft.form);
      setEntryCurrency(draft.currency);
      setPhotos(draft.photos);
      shares.restore(draft.shares);
    } else if (!tx) writeForm(previous => ({ ...previous, type: context.wallet ? "expense" : "transfer",
      accountId: context.wallet?.id ?? "", toAccountId: context.goal?.myAccounts.find(item => item.active)?.accountId ?? "" }));
    const current = currentRequest();
    void useCases.familySavings.pending(context.scope).then(pending => {
      if (current()) setSavingsUnknown(pending !== null);
    }).catch(error => { if (current()) { setSavingsUnknown(true); notify((error as Error).message); } });
  }

  async function prepareSavingsEdit(tx: Transaction) {
    if (!canSend()) return notify("برای ویرایش تراکنش کیف خانوادگی به اینترنت وصل شوید.");
    const connected = startCheck();
    saving.current = true; setActivity("checkBalance");
    const current = currentRequest();
    const financialScope = { familyId: tx.familyId, memberId: currentMemberId };
    try {
      const wallets = await useCases.familySavings.wallets(financialScope);
      if (!current() || !connected()) return;
      const wallet = wallets.find(item => tx.familyWalletIds?.includes(item.id));
      if (!wallet) throw new Error("دسترسی فعلی به کیف خانوادگی تأیید نشد.");
      saving.current = false; setActivity(null);
      openSavings({ scope: financialScope, wallet }, tx);
    } catch (error) { if (current()) notify((error as Error).message); }
    finally { if (current()) { saving.current = false; setActivity(null); } }
  }

  async function resolveSavings(onDone: () => Promise<void>) {
    if (!canSend()) return;
    if (!savings || saving.current) return;
    saving.current = true; setActivity("save");
    const current = currentRequest();
    try {
      const receipt = confirmedSavings.current ?? await useCases.familySavings.resolve(savings.scope);
      if (!current()) return;
      if (!receipt) { setSavingsUnknown(false); return; }
      confirmedSavings.current = receipt; setSavingsCommitted(true); setSavingsUnknown(false);
      await onDone();
      if (!current()) return;
      if (receipt.kind === "delete_transaction") setOpen(false);
      else notify("ذخیرهٔ تراکنش تأیید شد؛ برای تکمیل تصویرهای رسید، ذخیره را بزنید.");
    } catch (error) { if (current()) notify((error as Error).message); }
    finally { if (current()) { saving.current = false; setActivity(null); } }
  }

  /** فرم را برای «تحقق» یک سررسید تراکنش تکرارشونده باز می‌کند (بخش ۳.۲).
      یک تراکنش واقعی تازه ثبت می‌شود (نه ویرایش): مبلغ/دسته/توضیح از الگو
      پیش‌پر می‌شوند، ولی «تاریخ» عمداً روی امروز است نه سررسید — چون ممکن
      است پرداخت دیرتر انجام شده باشد و کاربر باید تاریخ/ساعت را خودش نهایی
      کند. repeat=none چون این رخداد یک تراکنش عادی است، نه تعهدی دوباره. */
  async function openForOccurrence(tx: Transaction, dueDate: string) {
    if (!mayWrite()) return;
    if (!canSend()) return notify("برای ثبت سررسید به اینترنت وصل شوید.");
    const connected = startCheck();
    setEntryMethod("manual"); setBankSms(""); setSmsId(null); setSmsEntryNotice("");
    setSmsBatch(null);
    if (saving.current) return;
    setSavings(null); setSavingsUnknown(false); setSavingsCommitted(false); confirmedSavings.current = null;
    setFullscreenOnMobile(false);
    generation.current += 1;
    saving.current = true;
    savedTransaction.current = null;
    setEditing(null);
    setOccurrence(null);
    setOccurrenceError(null);
    setActivity("checkOccurrence");
    const current = currentRequest();
    try {
      const transactions = await useCases.listTransactions.execute();
      if (!current()) return;
      if (!connected()) return notify("اتصال قطع شد. سررسید را دوباره باز کنید.");
      const recurring = transactions.find(item => item.id === tx.id);
      const receiptScope = { familyId: tx.familyId, memberId: currentMemberId, recurringId: tx.id, dueDate };
      if (!recurring || occurrenceStatus(recurring, dueDate) !== "pending") {
        clearPendingOccurrence(receiptScope);
        return notify("این سررسید دیگر نیاز به ثبت ندارد؛ اطلاعات را بازخوانی کنید");
      }
      const pendingId = readPendingOccurrence(receiptScope);
      const stored = pendingId ? transactions.find(item => item.id === pendingId) : null;
      if (pendingId && !stored) {
        return notify("تراکنش قبلی این نوبت پیدا نشد؛ پیش از ثبت دوباره، هزینه‌ها را بررسی کنید");
      }
      const source = stored ?? recurringTemplate(recurring);
      savedTransaction.current = stored ?? null;
      shares.reset();
      setEditing(stored ?? null);
      setOccurrence({ recurringId: tx.id, dueDate, familyId: tx.familyId });
      writeForm({
      type: source.type,
      amount: formatExpressionValue(toInputAmount(source.amount, currency)),
      categoryId: source.category,
      date: formatISO(today()),
      time: nowTime(),
      memberId: source.memberId,
      note: source.note ?? "",
      accountId: source.accountId ?? "",
      toAccountId: source.toAccountId ?? "",
      feeChoice: !stored && source.type === "expense" ? "" : source.transferFeeMethod ? "yes" : "",
      paymentMethod: stored?.paymentMethod ?? (stored?.transferFeeMethod && stored.type === "expense" ? "bank_transfer" : ""),
      feeMethod: !stored && source.type === "expense" ? "" : source.transferFeeMethod ?? "",
      label: subcategories.find((s) => s.id === source.subcategoryId)?.name ?? "",
      repeat: "none",
      repeatEnd: "",
      });
      if (stored) writeForm(previous => ({ ...previous, date: formatISO(isoToJalali(stored.date)), time: stored.time ?? "" }));
      setPhotos(stored?.photos.map(photo => ({ key: photo.id, existing: photo, caption: photo.caption ?? "" })) ?? []);
      setReceiptError(null);
      setCategoryError(null);
      setEntryCurrency(currency);
      setOpen(true);
    } catch {
      if (current()) notify("بررسی سررسید ممکن نشد؛ دوباره تلاش کنید");
    } finally {
      if (current()) { saving.current = false; setActivity(null); }
    }
  }

  function setType(type: "expense" | "income" | "transfer") {
    if (saving.current || serviceExpense || occurrence) return;
    if (shares.enabled && shares.rows.length) return notify("برای تغییر نوع تراکنش، ابتدا سهم‌ها را حذف کنید.");
    setForm((f) => ({
      ...f,
      type,
      /* انتقال دسته ثابت دارد؛ هزینه/درآمد دوباره از گرید انتخاب می‌شوند */
      categoryId: type === "transfer" ? defaultCategoryOf("transfer").id : "",
      label: "" /* دسته عوض شد — لیبل قبلی نامعتبر می‌شود */,
    }));
  }


  /** تعویض ارز ورودی — مقدار تایپ‌شده (حتی عبارت ریاضی) به واحد جدید تبدیل می‌شود */
  function switchEntryCurrency(next: string) {
    if (saving.current || occurrencePending) return;
    const v = parseScheduledAmount(form.amount, entryCurrency);
    if (form.amount.trim() && v === null) return notify("مبلغ معتبر وارد کنید");
    if (!shares.convert(next)) return notify("برای تغییر واحد پول، مبلغ سهم‌ها را اصلاح کنید.");
    if (v === null) { setEntryCurrency(next); return; }
    setForm((f) => ({
      ...f,
      amount: formatExpressionValue(toInputAmount(v, next)),
    }));
    setEntryCurrency(next);
  }

  async function save(onDone: () => Promise<void>, accountsCount: number, _confirmBalance = false, localAccounts: Account[] = []) {
    if (!mayWrite()) return;
    if (saving.current || !open) return;
    if (needsServer && !canSend()) return;
    const connected = needsServer ? startCheck() : null;
    let interrupted = false;
    function checkConnection() {
      if (connected && !connected()) {
        interrupted = true;
        throw new Error("اتصال قطع شد. پس از اتصال، دوباره ذخیره کنید.");
      }
    }
    if (savingsUnknown) return notify("ابتدا نتیجهٔ عملیات قبلی را از رسید بررسی کنید.");
    if (savings && !_confirmBalance && !confirmedSavings.current) return notify("هدف یا کیف و مبلغ این تراکنش را تأیید کنید.");
    if (entryMethod === "sms" && !bankSms.trim() && !smsId) return notify("متن پیامک بانکی را وارد کنید یا ثبت دستی را انتخاب کنید.");
    if (entryMethod === "sms" && (!smsType || form.type !== smsType))
      return notify("منتظر آماده‌شدن اطلاعات پیامک بمانید و در صورت نیاز نوع هزینه، درآمد یا انتقال را مشخص کنید.");
    const amount = parseScheduledAmount(form.amount, entryCurrency);
    if (amount === null) return notify("لطفاً مبلغ معتبر وارد کنید");
    if (shares.blocked) return notify("پیش از ذخیره، سهم خودروها و وسایل را بررسی کنید.");
    const baseAmount = occurrencePending && editing ? editing.amount : amount;
    if (compareMoney(baseAmount, "0") <= 0) return notify("لطفاً مبلغ معتبر وارد کنید");
    const parsedDate = parse(form.date);
    if (!parsedDate) return notify("تاریخ تراکنش را انتخاب کنید");

    const isTransfer = form.type === "transfer";

    /* هزینه/درآمد بدون دسته مجاز نیست (گرید انتخاب دسته) */
    if (!isTransfer && !form.categoryId) {
      return notify("دسته‌بندی را انتخاب کنید");
    }

    /* حساب الزامی — با پیام دقیق. استثنا: تحقق سررسید تراکنش تکرارشونده
       (بخش ۳.۱ حساب را برای تعهد دوره‌ای اختیاری کرد؛ اینجا هم بن‌بست
       «خانواده بدون حساب» پیش نیاید) */
    if (!form.accountId && !occurrence && !serviceExpense) {
      if (!accountsCount && !savings?.wallet) {
        return notify(
          "هنوز هیچ کارت/حسابی ثبت نشده — ابتدا از بخش «حساب‌ها» یک حساب اضافه کنید",
        );
      }
      return notify(
        isTransfer
          ? "حساب مبدأ را انتخاب کنید — انتقال از کدام حساب انجام شود؟"
          : form.type === "expense"
            ? "انتخاب حساب الزامی است — این هزینه از کدام حساب پرداخت شد؟"
            : "انتخاب حساب الزامی است — این درآمد به کدام حساب واریز شد؟",
      );
    }

    /* انتقال: مقصد الزامی و متفاوت از مبدأ */
    if (isTransfer) {
      if (!form.toAccountId) {
        return notify(
          "حساب مقصد را انتخاب کنید — پول به کدام حساب/کیف‌پول برود؟",
        );
      }
      if (form.toAccountId === form.accountId) {
        return notify("حساب مبدأ و مقصد نباید یکی باشد");
      }
    }

    /* تراکنش تکرارشونده حتماً تاریخ پایان معتبر دارد */
    const repeat = form.repeat;
    if (savings && repeat !== "none") return notify("تراکنش پس‌انداز باید بدون تکرار باشد.");
    if (savings?.goal && !savings.wallet && form.type !== "transfer") return notify("مشارکت شخصی به انتقال واقعی نیاز دارد.");
    if (savings?.wallet && form.accountId !== savings.wallet.id && form.toAccountId !== savings.wallet.id)
      return notify("کیف خانوادگی انتخاب‌شده باید در تراکنش باشد.");
    let repeatEndIso: string | null = null;
    if (repeat !== "none") {
      const parsedEnd = parse(form.repeatEnd);
      if (!parsedEnd) {
        return notify(
          "تاریخ پایان تکرار را انتخاب کنید — این تراکنش تا چه زمانی تکرار شود؟",
        );
      }
      const endIso = jalaliToIso(parsedEnd);
      if (endIso < jalaliToIso(parsedDate)) {
        return notify("تاریخ پایان تکرار نمی‌تواند قبل از تاریخ تراکنش باشد");
      }
      repeatEndIso = endIso;
    }

    const locallyQueued = !needsServer && localAccounts.length > 0;
    const localAccount = localAccounts.find(account => account.id === form.accountId);
    const localDestination = localAccounts.find(account => account.id === form.toAccountId);
    if (locallyQueued) {
      const owner = editing?.memberId ?? currentMemberId;
      if (!localAccount || localAccount.memberId !== owner) return notify("فقط حساب‌های خودتان قابل انتخاب‌اند");
      if (form.type === "expense" && localAccount.kind === "bank" && !form.paymentMethod)
        return notify("روش پرداخت هزینه را انتخاب کنید: کارت، پرداخت آنلاین یا انتقال بانکی.");
      if (isTransfer && localAccount.kind === "bank" && localDestination?.kind === "bank" && !form.feeChoice) return notify("مشخص کنید این انتقال کارمزد داشته است یا خیر.");
      if ((form.type === "expense" && form.paymentMethod === "bank_transfer" || isTransfer && form.feeChoice === "yes") && !form.feeMethod)
        return notify("نوع انتقال را انتخاب کنید.");
    }
    // The ref protects the local commit too; it is released without awaiting background delivery.
    saving.current = true;
    const checkingBalance = !locallyQueued && !savings && !occurrencePending && !!form.accountId;
    setActivity(occurrence ? "checkOccurrence" : checkingBalance ? "checkBalance" : "save");
    setReceiptError(null);
    const current = currentRequest();
    let original = savedTransaction.current;
    let recurringRevision = 0;
    let transactionSaved = false;
    let receiptsSaved = false;
    let occurrenceHandled = occurrence === null;
    let phase: "occurrence" | "balance" | "label" | "transaction" | "receipts" = occurrence ? "occurrence" : checkingBalance ? "balance" : "label";
    let transferFeeMethod: TransferFeeMethod | null = locallyQueued && (form.paymentMethod === "bank_transfer" || form.feeChoice === "yes") ? form.feeMethod || null : null;
    let transferFeeRial = "0";
    try {
      if (occurrence) {
        const transactions = await useCases.listTransactions.execute();
        if (!current()) return;
        checkConnection();
        const recurring = transactions.find(item => item.id === occurrence.recurringId);
        recurringRevision = recurring?.recurringPlan?.revision ?? 0;
        const status = recurring ? occurrenceStatus(recurring, occurrence.dueDate) : "invalid";
        if (!original) {
          original = transactions.find(item => item.recurringSourceId === occurrence.recurringId
            && item.recurringDueDate === occurrence.dueDate) ?? null;
          if (original) { savedTransaction.current = original; setEditing(original); }
        }
        if (status !== "pending" && !original) return notify("این سررسید دیگر نیاز به ثبت ندارد؛ اطلاعات را بازخوانی کنید");
        if (original && !transactions.some(item => item.id === original?.id)) return notify("تراکنش قبلی این نوبت پیدا نشد؛ هزینه‌ها را بررسی کنید");
        if (status === "invalid" && original) return notify("تکرار متوقف یا تغییر کرده است؛ تراکنش ثبت‌شده در هزینه‌ها باقی می‌ماند");
        occurrenceHandled = status === "handled";
      }
      if (checkingBalance) {
        checkConnection();
        phase = "balance";
        const [accounts, transactions, transferTargets] = await Promise.all([
          useCases.listAccounts.execute(),
          useCases.listTransactions.execute(),
          isTransfer ? useCases.listAccounts.transferTargets() : Promise.resolve([]),
        ]);
        if (!current()) return;
        checkConnection();
        const account = accounts.find(item => item.id === form.accountId);
        if (!account) {
          notify("حساب انتخاب‌شده در دسترس نیست؛ حساب دیگری انتخاب کنید");
          return;
        }
        const ownerId = original && !occurrence ? original.memberId : currentMemberId;
        if (account.memberId !== ownerId) {
          notify("فقط حساب‌های خودتان قابل انتخاب‌اند");
          return;
        }
        const destination = accounts.find(item => item.id === form.toAccountId)
          ?? transferTargets.find(item => item.id === form.toAccountId && item.familyId === account.familyId);
        if (isTransfer) {
          if (!destination) return notify("حساب مقصد در دسترس نیست؛ حساب دیگری انتخاب کنید.");
          if (account.kind === "bank" && destination.kind === "bank") {
            if (!form.feeChoice) return notify("مشخص کنید این انتقال کارمزد داشته است یا خیر.");
          }
        }
        if (form.type === "expense" && account.kind === "bank" && !form.paymentMethod)
          return notify("روش پرداخت هزینه را انتخاب کنید: کارت، پرداخت آنلاین یا انتقال بانکی.");
        const bankFeePayment = account.kind === "bank" && (form.type === "expense"
          || (isTransfer && destination?.kind === "bank"));
        if (bankFeePayment && (form.type === "expense" ? form.paymentMethod === "bank_transfer" : form.feeChoice === "yes")) {
          if (!form.feeMethod) return notify("نوع انتقال را انتخاب کنید.");
          transferFeeMethod = form.feeMethod;
           const rial = convertMoney(baseAmount, "ریال");
           if (!moneyFits(rial, { scale: 0, min: "1", max: "9999999999990" })) return notify("مبلغ پرداخت باید عدد صحیح مثبت به ریال باشد.");
          checkConnection();
          transferFeeRial = await useCases.quoteTransferFee.execute(transferFeeMethod, rial);
          if (!current()) return;
        }
        if (form.type === "income") {
          setBalanceWarning(null);
        } else {
        checkConnection();
        const authoritative = await useCases.walletCorrections.balance({ familyId: account.familyId, memberId: currentMemberId, accountId: account.id });
        if (!current()) return;
        checkConnection();
        const warning = expenseBalanceWarning(account, transactions, addMoney(baseAmount, multiplyMoney(transferFeeRial, "0.1")), original?.id, authoritative.currentBalance);
        if (warning) {
          reviewedBalance.current = null;
          writeForm(previous => ({ ...previous, accountId: "" }));
          notify("موجودی این حساب برای مبلغ واردشده کافی نیست؛ حساب دیگری انتخاب کنید");
          return;
        }
        reviewedBalance.current = warning;
        setBalanceWarning(null);
        }
      }
      checkConnection();
      if (savings) transferFeeMethod = form.feeMethod || null;
      setActivity("save");
      phase = "label";
      let subcategoryId: string | null = null;
      const label = form.label.trim();
      if (!locallyQueued && !occurrencePending && !isTransfer && label) {
        const sub = await useCases.addSubcategory.execute(form.categoryId, label);
        if (!current()) return;
        subcategoryId = sub.id;
      }
      const input = {
        ...(shares.input !== undefined ? { allocations: shares.input } : {}),
        syncVersion: original?.syncVersion,
        serverConfirmation: !locallyQueued,
        entryLabel: locallyQueued && !isTransfer ? label || null : null,
        bankSms: entryMethod === "sms" && !smsId ? bankSms.trim() || null : null,
        smsId,
        transferFeeMethod,
        paymentMethod: form.type === "expense" ? form.paymentMethod || null : null,
        requireAvailableBalance: true,
        memberId: form.memberId || currentMemberId,
        type: form.type,
        amount: baseAmount,
        category: isTransfer ? "transfer" : form.categoryId,
        date: jalaliToIso(parsedDate),
        time: form.time || null,
        note: form.note.trim() || null,
        accountId: form.accountId || null,
        toAccountId: isTransfer ? form.toAccountId : null,
        subcategoryId: isTransfer ? null : subcategoryId,
        repeat,
        repeatEnd: repeatEndIso,
      };

      checkConnection();
      phase = "transaction";
      let stored: Transaction;
      if (savings) {
        const action = savings.wallet ? { path: `/family-wallets/${savings.wallet.id}/transactions`, method: "POST" as const,
          values: { action: original ? "update" : "create", base_revision: savings.wallet.revision,
            ...(original ? { transaction_id: original.id } : {}), transaction: toTransactionBody(input) } }
          : { path: `/family-savings/${savings.goal!.id}/transfers`, method: "POST" as const,
            values: { base_revision: savings.goal!.revision, transaction: toTransactionBody(input) } };
        const receipt = confirmedSavings.current ?? await useCases.familySavings.execute(savings.scope, action);
        if (!current()) return;
        confirmedSavings.current = receipt; setSavingsCommitted(true); transactionSaved = true;
        const saved = (await useCases.listTransactions.execute()).find(item => item.id === receipt.transactionId);
        if (!current()) return;
        if (!saved) throw new Error("ذخیره تأیید شد؛ دریافت تراکنش برای تکمیل رسید انجام نشد.");
        stored = saved;
      } else if (original && occurrence) {
        stored = original;
      } else if (original) {
        await useCases.updateTransaction.execute(original.id, input);
        if (!current()) return;
        stored = { ...original, ...input };
      } else if (occurrence) {
        stored = await useCases.settleOccurrence.execute(occurrence.recurringId, {
          dueDate: occurrence.dueDate, revision: recurringRevision, accountId: input.accountId,
          toAccountId: input.toAccountId, transaction: input,
        });
        if (!current()) return;
        occurrenceHandled = true;
      } else {
        stored = await useCases.addTransaction.execute(input);
        if (!current()) return;
      }
      savedTransaction.current = stored;
      shares.reset();
      setEditing(stored);
      transactionSaved = true;

      // Preserve the successful financial identity before acknowledging its due date.
      if (occurrence) {
        const receiptScope = { ...occurrence, memberId: currentMemberId };
        const remembered = rememberPendingOccurrence(receiptScope, stored.id);
        try {
          if (!occurrenceHandled) {
            checkConnection();
            await useCases.markRecurringOccurrence.execute(occurrence.recurringId, occurrence.dueDate);
          }
          if (!current()) return;
          occurrenceHandled = true;
          clearPendingOccurrence(receiptScope);
          setOccurrence(previous => previous ? { ...previous, acknowledged: true } : null);
          setOccurrenceError(null);
        } catch {
          if (!current()) return;
          setOccurrenceError(remembered
            ? "تراکنش ثبت شد؛ تأیید سررسید ناموفق بود. دوباره تأیید کنید"
            : "تراکنش ثبت شد؛ این فرم را باز نگه دارید و سررسید را دوباره تأیید کنید");
        }
      }
      if (!current()) return;

      /* تصاویر: کپن‌های ویرایش‌شده + صف آپلود */
      phase = "receipts";
      if (stored.id) {
        for (const p of photos) {
          if (p.existing && p.caption.trim() !== (p.existing.caption ?? "")) {
            checkConnection();
            await useCases.updateTxPhotoCaption.execute(
              p.existing.id,
              p.caption.trim() || null,
            );
            if (!current()) return;
            setPhotos((items) => items.map((item) => item.key === p.key
              ? { ...item, existing: { ...p.existing!, caption: p.caption.trim() || null } } : item));
          }
        }
        for (const p of photos) {
          if (!p.existing && p.dataUrl) {
            checkConnection();
            const url = p.uploadedUrl ?? await useCases.uploadTxPhoto.execute(p.dataUrl);
            if (!current()) return;
            setPhotos((items) => items.map((item) => item.key === p.key ? { ...item, uploadedUrl: url } : item));
            checkConnection();
            const attached = await useCases.addTxPhoto.execute(
              stored.id,
              url,
              p.caption.trim() || null,
            );
            if (!current()) return;
            setPhotos((items) => items.map((item) => item.key === p.key
              ? { key: item.key, caption: item.caption, existing: attached } : item));
          }
        }
      }

      receiptsSaved = true;
    } catch (e) {
      if (!current()) return;
      if (savings && !confirmedSavings.current) {
        try { const pending = await useCases.familySavings.pending(savings.scope); if (current()) setSavingsUnknown(pending !== null); }
        catch { if (current()) setSavingsUnknown(true); }
        if (!current()) return;
      }
      if (!transactionSaved && interrupted) {
        notify((e as Error).message);
        return;
      }
      if (phase === "occurrence") {
        notify("بررسی سررسید ممکن نشد؛ دوباره تلاش کنید");
        return;
      }
      if (phase === "balance") {
        notify("بررسی موجودی حساب ممکن نشد؛ دوباره تلاش کنید");
        return;
      }
      const message = (e as Error).message || "خطا در ذخیره";
      if (transactionSaved) {
        setReceiptError(message);
        notify("تراکنش ذخیره شد، اما بعضی رسیدها ذخیره نشدند؛ دوباره تلاش کنید");
      } else {
        notify((e as Error).message || (phase === "label" ? "خطا در ثبت لیبل" : "خطا در ذخیره"));
      }
    } finally {
      if (transactionSaved && current()) {
        if (locallyQueued && receiptsSaved && occurrenceHandled) {
          if (!advanceSmsBatch(localAccounts)) setOpen(false);
          saving.current = false; setActivity(null);
          notify("ثبت شد");
          void onDone().catch(() => { if (current()) notify("دادهٔ محلی حفظ شد؛ دریافت اطلاعات تازه انجام نشد."); });
          return;
        }
        let refreshed = true;
        try { await onDone(); }
        catch {
          refreshed = false;
          if (current()) notify("تراکنش ذخیره شد، اما اطلاعات صفحه تازه نشد؛ صفحه را بازخوانی کنید");
        }
        if (current() && receiptsSaved && occurrenceHandled) {
          setOccurrence(null);
          if (!advanceSmsBatch(localAccounts)) setOpen(false);
          if (refreshed) notify(occurrence ? "سررسید تأیید شد" : original ? "تراکنش ویرایش شد" : "تراکنش ثبت شد");
        }
      }
      if (current()) { saving.current = false; setActivity(null); }
    }
  }

  async function remove(onDone: () => Promise<void>) {
    if (!mayWrite()) return;
    if (saving.current || !editing) return;
    if ((savings || serviceExpense) && !canSend()) return;
    if (!confirm("این تراکنش حذف شود؟")) return;
    if ((savings || serviceExpense) && !canSend()) return;
    saving.current = true; setActivity("delete");
    const current = currentRequest();
    try {
      if (savings?.wallet) {
        await useCases.familySavings.execute(savings.scope, { path: `/family-wallets/${savings.wallet.id}/transactions`, method: "POST",
          values: { action: "delete", transaction_id: editing.id, base_revision: savings.wallet.revision } });
      } else await useCases.deleteTransaction.execute(editing.id, editing.syncVersion);
      if (!current()) return;
      const localDelete = !savings && !editing.sourceKind && !editing.familyWalletIds?.length;
      notify(localDelete ? "حذف روی این دستگاه ثبت شد؛ نتیجهٔ سرور در همگام‌سازی مشخص می‌شود." : "تراکنش حذف شد");
      setOpen(false);
      if (localDelete) {
        saving.current = false; setActivity(null);
        void onDone().catch(() => { if (current()) notify("دادهٔ محلی حفظ شد؛ دریافت اطلاعات تازه انجام نشد."); });
        return;
      }
      await onDone();
    } catch (e) {
      if (savings && current()) {
        try { const pending = await useCases.familySavings.pending(savings.scope); if (current()) setSavingsUnknown(pending !== null); }
        catch { if (current()) setSavingsUnknown(true); }
      }
      if (current()) notify((e as Error).message || "خطا در حذف");
    } finally {
      if (current()) { saving.current = false; setActivity(null); }
    }
  }

  /* همگام‌سازی عضو پیش‌فرض وقتی لیست اعضا آماده شد */
  useEffect(() => {
    if (open && !members.find((m) => m.id === form.memberId)) {
      setForm((f) => ({ ...f, memberId: currentMemberId }));
    }
  }, [members, open, form.memberId, currentMemberId]);

  async function addCategory(name: string, after: () => void | Promise<void>): Promise<boolean> {
    if (!open || saving.current || form.type === "transfer" || serviceExpense) return false;
    const trimmed = name.trim();
    if (!trimmed) { setCategoryError("نام دسته را وارد کنید"); return false; }
    if (trimmed.length > 30) { setCategoryError("نام دسته حداکثر ۳۰ کاراکتر است"); return false; }
    saving.current = true;
    setActivity("saveCategory");
    setCategoryError(null);
    const current = currentRequest();
    let created = false;
    try {
      const category = await useCases.addCustomCategory.execute(form.type, trimmed);
      created = true;
      if (!current()) return false;
      await after();
      if (!current()) return false;
      writeForm(previous => ({ ...previous, categoryId: category.id, label: "" }));
      notify("دسته اضافه شد");
      return true;
    } catch (error) {
      if (current()) setCategoryError(created
        ? "دسته ساخته شد؛ اطلاعات صفحه تازه نشد. دوباره تلاش کنید"
        : (error as Error).message || "خطا در افزودن دسته");
      return false;
    } finally {
      if (current()) { saving.current = false; setActivity(null); }
    }
  }

  function fillBankSms(raw: string, accounts: Account[], chosenType: SmsTxType | null = null, fresh = false) {
    const draft = smsEntryDraft(raw, chosenType, entryCurrency);
    if (!draft) {
      setSmsType(null); setSmsNeedsTypeReview(false);
      setSmsEntryNotice("متن پیامک را وارد کنید و اطلاعات تراکنش را بررسی کنید.");
      return;
    }
    const type = draft.type;
    // A transfer may mention only the recipient's card. Never use that as the source.
    const account = type === "transfer" ? null : suggestSmsAccount(raw, accounts, members, currentMemberId).account;
    setSmsType(type); setSmsNeedsTypeReview(type === null);
    writeForm(current => {
      const previous = fresh ? defaults() : current;
      const typeChanged = type !== null && type !== previous.type;
      const accountId = account?.id ?? (type === "transfer" && !smsId ? "" : previous.accountId);
      return { ...previous, type: type ?? previous.type, amount: draft.amount ?? (chosenType ? previous.amount : ""),
        date: draft.date ?? previous.date, time: draft.time ?? previous.time,
        categoryId: type === "transfer" ? "transfer" : draft.category ?? (typeChanged ? "" : previous.categoryId),
        label: typeChanged || type === "transfer" ? "" : previous.label, accountId, toAccountId: "",
        ...(typeChanged || type === "transfer" || accountId !== previous.accountId ? { feeChoice: "" as const, feeMethod: "" as const, paymentMethod: "" as const } : {}),
      };
    });
    setSmsEntryNotice(type === null ? "نوع پیامک مشخص نیست؛ هزینه، درآمد یا انتقال است؟"
      : draft.needsAmountReview ? "مبلغ یا واحد مشخص نیست؛ مبلغ دقیق را در فرم وارد کنید."
        : "اطلاعات در فرم قرار گرفت؛ پیش از ثبت آن‌ها را بررسی کنید.");
  }

  function advanceSmsBatch(accounts: Account[]) {
    if (entryMethod !== "sms" || !smsBatch || smsBatch.index + 1 >= smsBatch.messages.length) return false;
    const index = smsBatch.index + 1;
    const raw = smsBatch.messages[index];
    setSmsBatch({ ...smsBatch, index });
    savedTransaction.current = null; setEditing(null); setSmsId(null);
    setPhotos([]); setReceiptError(null); setCategoryError(null); setBalanceWarning(null);
    setBankSms(raw); fillBankSms(raw, accounts, null, true);
    return true;
  }

  function processBankSms(accounts: Account[] = [], chosenType: SmsTxType | null = null, rawOverride?: string) {
    if (!open || entryMethod !== "sms" || saving.current) return;
    clearSmsAutoProcess();
    const raw = rawOverride ?? bankSms;
    const blocks = splitSmsBlocks(raw);
    if (blocks.length > 1) {
      const messages = smsBatch ? [...smsBatch.messages.slice(0, smsBatch.index), ...blocks, ...smsBatch.messages.slice(smsBatch.index + 1)] : blocks;
      const index = smsBatch?.index ?? 0;
      setSmsBatch({ messages, index }); setBankSms(blocks[0]);
      fillBankSms(blocks[0], accounts, null, true);
    } else {
      fillBankSms(raw, accounts, chosenType);
    }
  }

  return {
    open,
    offline,
    needsServer,
    shares,
    entryMethod, bankSms, smsEntryNotice, smsType, smsNeedsTypeReview, smsBatch,
    chooseEntryMethod: (method: typeof entryMethod) => {
      if (saving.current) return;
      clearSmsAutoProcess();
      setEntryMethod(method);
      if (method === "sms") {
        setSmsType(null); setSmsNeedsTypeReview(false);
      }
    },
    changeBankSms: (value: string, accounts: Account[] = []) => {
      if (open && entryMethod === "sms" && !saving.current) {
        clearSmsAutoProcess();
        setBankSms(value); setSmsId(null); setSmsEntryNotice("");
        setSmsType(null); setSmsNeedsTypeReview(false);
        if (value.trim()) {
          const current = currentRequest();
          smsAutoProcessTimer.current = setTimeout(() => {
            smsAutoProcessTimer.current = null;
            if (current() && !saving.current) processLatestBankSms.current(accounts, null, value);
          }, 1000);
        }
      }
    },
    processBankSms,
    reviewSmsType: () => { setSmsNeedsTypeReview(true); setSmsType(null); setSmsEntryNotice("نوع تراکنش را انتخاب کنید."); },
    chooseSmsType: (type: SmsTxType) => {
      if (!smsNeedsTypeReview) return;
      setSmsType(type); setSmsNeedsTypeReview(false);
      setType(type);
      setSmsEntryNotice("پیش از ثبت، مبلغ و حساب‌ها را بررسی کنید.");
    },
    openSms,
    savings,
    savingsUnknown,
    savingsCommitted,
    openSavings,
    resolveSavings,
    fullscreenOnMobile,
    editing,
    serviceExpense,
    recurringOccurrence: occurrence !== null,
    occurrencePending,
    occurrenceAcknowledged: occurrence?.acknowledged === true,
    occurrenceError,
    form,
    setForm,
    photos,
    busy,
    activity,
    receiptError,
    categoryError,
    addCategory,
    clearCategoryError: () => { if (!saving.current) setCategoryError(null); },
    balanceWarning,
    dismissBalanceWarning: () => {
      if (saving.current) return;
      reviewedBalance.current = null;
      setBalanceWarning(null);
    },
    openNew: () => openNew(),
    openQuickAdd: () => openNew({ fullscreenOnMobile: true }),
    openEdit,
    openForOccurrence,
    setType,
    save,
    remove,
    close: () => { if (!saving.current) { clearSmsAutoProcess(); generation.current += 1; setOpen(false); } },
    setAmount: (v: string) =>
      /* نویسهٔ نامعتبر حفظ می‌شود تا اعتبارسنجی آن را رد کند؛ حذفش مبلغ را تغییر می‌دهد. */
      setForm((f) => ({
        ...f,
        amount: normalizeExpressionInput(v),
      })),
    setDate: (v: string) =>
      !serviceExpense && setForm((f) => ({ ...f, date: liveFormatJalaliDate(v) })),
    setTime: (v: string) => setForm((f) => ({ ...f, time: v })),
    setRepeat: (v: TxRepeat) => !serviceExpense && !occurrence && setForm((f) => ({ ...f, repeat: v })),
    setRepeatEnd: (v: string) =>
      setForm((f) => ({ ...f, repeatEnd: liveFormatJalaliDate(v) })),
    /* ارز ورودی مبلغ */
    entryCurrency,
    switchEntryCurrency,
    /* انتخاب فایل‌های تصویر → فشرده‌سازی و افزودن به صف آپلود */
    addPhotoFiles: async (files: File[]) => {
      if (saving.current) return;
      if (serviceExpense) return notify("رسید سرویس خودرو را در اسناد خانه ثبت و به خودرو وصل کنید.");
      const room = MAX_PHOTOS - photos.length;
      if (room <= 0) {
        return notify(`حداکثر ${MAX_PHOTOS} تصویر برای هر تراکنش`);
      }
      saving.current = true; setActivity("preparePhotos");
      const current = currentRequest();
      const items: TxPhotoItem[] = [];
      try {
        for (const file of files.slice(0, room)) {
          try {
            /* رسید/عکس محصول — ۱۰۲۴px برای خوانایی متن رسید */
            const dataUrl = await compressImage(file, 1024, 0.85);
            if (!current()) return;
            items.push({
              key: Math.random().toString(36).slice(2),
              dataUrl,
              caption: "",
            });
          } catch {
            /* فایل خراب — رد می‌شود */
          }
        }
        if (items.length && current()) setPhotos((ps) => [...ps, ...items]);
      } finally {
        if (current()) { saving.current = false; setActivity(null); }
      }
    },
    setPhotoCaption: (key: string, v: string) =>
      !saving.current && setPhotos((ps) =>
        ps.map((p) => (p.key === key ? { ...p, caption: v.slice(0, 100) } : p)),
      ),
    /* حذف: عکس موجود فوراً از سرور؛ عکس صف فقط از لیست */
    removePhoto: async (key: string) => {
      if (saving.current) return;
      const item = photos.find((p) => p.key === key);
      if (!item) return;
      if (item.existing) {
        if (!confirm("این تصویر حذف شود؟")) return;
        if (!canSend()) return;
        saving.current = true; setActivity("removePhoto");
        const current = currentRequest();
        try {
          await useCases.deleteTxPhoto.execute(item.existing.id);
          if (!current()) return;
          setPhotos((ps) => ps.filter((p) => p.key !== key));
        } catch (e) {
          if (current()) notify((e as Error).message || "خطا در حذف تصویر");
        } finally {
          if (current()) { saving.current = false; setActivity(null); }
        }
        return;
      }
      setPhotos((ps) => ps.filter((p) => p.key !== key));
    },
  };
}

export type TxFormModel = ReturnType<typeof useTxFormModel>;
