import { parseSms } from "@/shared/lib/sms-parser";
import { smsAmountInToman } from "@/domain/sms/sms.rules";
import { formatISO } from "@/shared/lib/jalali";
import { formatMoneyInput } from "@/shared/lib/money";
import type { TxType } from "./transaction.types";
import { categoriesFor } from "@/domain/category/category.catalog";

/** Same parser as the inbox. No transaction is created by processing text. */
export function smsEntryDraft(raw: string, type: TxType, currency: string) {
  const parsed = parseSms(raw);
  if (!parsed) return null;
  const amount = smsAmountInToman(raw, parsed.amount);
  return { amount: amount === null ? null : formatMoneyInput(amount, currency),
    date: parsed.date ? formatISO(parsed.date.jalali) : null, time: parsed.time,
    category: type !== "transfer" && categoriesFor(type).some(category => category.id === parsed.category) ? parsed.category : null,
    directionMismatch: type !== "transfer" && parsed.type !== null && type !== parsed.type,
    needsAmountReview: amount === null };
}
