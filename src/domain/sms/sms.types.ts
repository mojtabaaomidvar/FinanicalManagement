/* انتیتی پیامک بانکی */

export type SmsStatus = "pending" | "recorded" | "ignored";

/** نوعی که از متن پیامک تشخیص داده می‌شود؛ نوع ذخیره‌شدهٔ رکورد پیامک محدودتر است. */
export type SmsTxType = import("@/shared/lib/sms-parser").SmsTxType;
export type StoredSmsTxType = Exclude<SmsTxType, "transfer">;

export interface BankSms {
  id: string;
  familyId: string;
  memberId: string | null;
  rawText: string;
  bank: string | null;
  type: StoredSmsTxType | null;
  amount: number | null;
  balance: number | null;
  /** "YYYY-MM-DD" میلادی */
  date: string | null;
  time?: string | null;
  receivedAt?: string | null;
  transportId?: string | null;
  parserVersion?: string | null;
  transactionId?: string | null;
  status: SmsStatus;
  /** فرستنده همان‌طور که رسیده (سرشماره یا نام) — برای ساختن فرستنده مجاز */
  sender: string | null;
  /**
   * حسابی که پیامک به آن نسبت داده شد.
   *
   * null یعنی «نیازمند بررسی»: پیامک از منبعی مجاز آمده ولی سرور نتوانسته
   * قطعی بگوید مال کدام حساب است (مثلا دو حساب از یک بانک). هرگز به معنای
   * «رد شد» نیست؛ پیامک رد شده اصلا ذخیره نمی‌شود.
   */
  accountId: string | null;
  createdAt: string;
}

export interface NewBankSms {
  rawText: string;
  bank: string | null;
  type: StoredSmsTxType | null;
  amount: number | null;
  balance: number | null;
  /** "YYYY-MM-DD" میلادی */
  date: string | null;
  time?: string | null;
}

/** پل پیامک — کلید اتصال اپ فوروادر اندروید برای عضو */
export interface SmsBridge {
  token: string;
  memberId: string;
}

export interface SmsAssistantProposal {
  eventId: string;
  sourceIndex: number;
  candidateIndex: number;
  candidateTotal: number;
  rawText: string;
  type: StoredSmsTxType;
  amount: number | null;
  amountUnit: "rial" | "toman" | null;
  bank: string | null;
  date: string | null;
  category: string;
  accountId: string | null;
  accountTitle: string | null;
  accountMatch: "card" | "card_tail" | "account_number" | "iban" | "sender" | "unique_bank" | null;
  confidence: number;
}
