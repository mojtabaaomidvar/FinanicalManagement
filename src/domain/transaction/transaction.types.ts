/* انتیتی تراکنش و ورودی آن */

import type { Money } from "@/shared/lib/money";
export type TxType = "expense" | "income" | "transfer";
export type TransferFeeMethod = "internal" | "card_to_card" | "paya" | "satna" | "pol";
export type PaymentMethod = "card" | "online" | "bank_transfer";
export type EntrySource = "manual" | "bank_sms" | "system" | "imported" | "unknown";

/** دوره تکرار تراکنش (برای قسط/حقوق/اجاره و…) */
export type TxRepeat = "none" | "weekly" | "monthly" | "yearly";

export const TX_REPEATS: { value: TxRepeat; label: string }[] = [
  { value: "none", label: "بدون تکرار" },
  { value: "weekly", label: "هفتگی" },
  { value: "monthly", label: "ماهانه" },
  { value: "yearly", label: "سالانه" },
];

/** تصویر پیوست تراکنش — رسید خرید، عکس محصول و… */
export interface TransactionPhoto {
  id: string;
  url: string;
  caption: string | null;
}

export interface AllocationInput {
  assetKind: "vehicle" | "equipment";
  assetId: string;
  amount: Money;
}

export interface AssetAllocation extends AllocationInput {
  id?: string;
  assetTitle: string;
  assetExists: boolean;
}

export interface Transaction {
  allocations?: AssetAllocation[];
  allocationExcluded?: boolean;
  syncVersion?: string;
  syncStatus?: "pending";
  recurringPlan?: { amount: Money; category: string; note: string | null; startDate: string | null; revision: number } | null;
  recurringSourceId?: string | null;
  recurringDueDate?: string | null;
  id: string;
  /** Server-assigned provenance survives removal of the originating vehicle. */
  sourceKind?: "vehicle_service" | "transfer_fee" | "wallet_correction" | null;
  entrySource?: EntrySource;
  transferFeeMethod?: TransferFeeMethod | null;
  paymentMethod?: PaymentMethod | null;
  transferFeeRial?: Money | null;
  transferFeeForId?: string | null;
  familyId: string;
  memberId: string;
  type: TxType;
  amount: Money;
  category: string;
  /** تاریخ میلادی ISO — "YYYY-MM-DD" */
  date: string;
  /** ساعت ثبت — "HH:MM" یا null */
  time: string | null;
  note: string | null;
  /** حساب منشا (هزینه/انتقال) یا مقصد واریز (درآمد) — الزامی */
  accountId: string | null;
  /** حساب مقصد انتقال — فقط type=transfer */
  toAccountId: string | null;
  familyWalletIds?: string[];
  accountReferenceState?: { source: "restricted" | "visible" | "none"; destination: "restricted" | "visible" | "none" } | null;
  /** زیردسته (اختیاری) */
  subcategoryId: string | null;
  /** تکرار دوره‌ای — پیش‌فرض none */
  repeat: TxRepeat;
  /** تاریخ پایان تکرار (میلادی ISO) — الزامی وقتی repeat ≠ none */
  repeatEnd: string | null;
  /** سررسیدهایی از این تراکنش تکرارشونده که مدیر رسیدگی کرده (ثبت یا رد) —
      فهرست تاریخ‌های میلادی ISO. برای تراکنش عادی خالی است. */
  handledOccurrences: string[];
  photos: TransactionPhoto[];
  createdAt: string;
}

export interface TransactionInput {
  allocations?: AllocationInput[];
  syncVersion?: string;
  /** Multi-step photo/occurrence flows wait for an authoritative transaction ID. */
  serverConfirmation?: boolean;
  bankSms?: string | null;
  smsId?: string | null;
  entryLabel?: string | null;
  paymentMethod?: PaymentMethod | null;
  transferFeeMethod?: TransferFeeMethod | null;
  requireAvailableBalance?: boolean;
  memberId: string;
  type: TxType;
  amount: Money;
  category: string;
  /** "YYYY-MM-DD" میلادی */
  date: string;
  /** "HH:MM" — اختیاری */
  time?: string | null;
  note?: string | null;
  /** حساب منشا (هزینه/انتقال) یا مقصد واریز (درآمد) — الزامی */
  accountId?: string | null;
  /** حساب مقصد انتقال — الزامی برای type=transfer */
  toAccountId?: string | null;
  /** زیردسته (اختیاری) */
  subcategoryId?: string | null;
  /** تکرار دوره‌ای */
  repeat?: TxRepeat;
  /** تاریخ پایان تکرار (میلادی ISO) — الزامی وقتی repeat ≠ none؛ باید بعد از date باشد */
  repeatEnd?: string | null;
}

export interface RecurringUpdate {
  amount: Money; category: string; note: string | null; startDate: string;
  repeat: TxRepeat; repeatEnd: string | null; revision: number;
}
export interface OccurrenceSettle {
  dueDate: string; revision: number; accountId: string | null; toAccountId?: string | null;
  transaction?: TransactionInput;
}
