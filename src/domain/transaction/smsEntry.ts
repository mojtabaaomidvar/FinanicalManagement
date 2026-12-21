import { detectType, parseSms } from "@/shared/lib/sms-parser";
import { smsAmountInToman } from "@/domain/sms/sms.rules";
import { formatISO } from "@/shared/lib/jalali";
import { formatMoneyInput } from "@/shared/lib/money";
import type { TxType } from "./transaction.types";
import { categoriesFor } from "@/domain/category/category.catalog";

/** Detect explicit outgoing transfers; incoming transfers remain income. */
export function smsEntryType(raw: string): TxType | null {
  return detectType(raw);
}

/** Same parser as the inbox. No transaction is created by processing text. */
export function smsEntryDraft(raw: string, type: TxType | null, currency: string) {
  if (!raw.trim()) return null;
  const parsed = parseSms(raw);
  if (!parsed) return null;
  const resolvedType = type ?? parsed.type;
  const amount = smsAmountInToman(raw, parsed.amount);
  return { type: resolvedType, amount: amount === null ? null : formatMoneyInput(amount, currency),
    date: parsed.date ? formatISO(parsed.date.jalali) : null, time: parsed.time,
    category: resolvedType !== null && resolvedType !== "transfer" && categoriesFor(resolvedType).some(category => category.id === parsed.category) ? parsed.category : null,
    directionMismatch: resolvedType !== "transfer" && parsed.type !== null && resolvedType !== parsed.type,
    needsAmountReview: amount === null };
}
