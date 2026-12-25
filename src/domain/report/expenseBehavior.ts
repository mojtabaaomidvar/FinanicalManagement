import type { EntrySource, PaymentMethod, Transaction } from "../transaction/transaction.types";
import { addDays, daysInMonth, jalaliToIso, nextMonth, prevMonth, type JDate } from "@/shared/lib/jalali";
import { addMoney, averageMoney, moneyFits, moneyRatio, type Money } from "@/shared/lib/money";

export const ENTRY_SOURCES = ["manual", "bank_sms", "system", "imported", "unknown"] as const;
export const PAYMENT_METHODS = ["card", "online", "bank_transfer", "unknown"] as const;

type Totals = { count: number; amount: Money };
type Breakdown<K> = Totals & { key: K; countShare: number | null; amountShare: number | null; average: Money | null };

function groups<K extends string>(keys: readonly K[]) {
  return new Map<K, Totals>(keys.map(key => [key, { count: 0, amount: "0" }]));
}

function add(group: Totals, amount: Money) {
  group.count++;
  group.amount = addMoney(group.amount, amount);
}

function breakdown<K extends string>(groups: Map<K, Totals>, total: Totals): Breakdown<K>[] {
  return Array.from(groups, ([key, value]) => ({
    key, ...value,
    countShare: total.count ? value.count / total.count : null,
    amountShare: total.count ? moneyRatio(value.amount, total.amount) : null,
    average: averageMoney(value.amount, value.count),
  }));
}

function validDate(date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const day = new Date(date);
  return Number.isFinite(day.getTime()) && day.toISOString().startsWith(date);
}

function calculate(rows: readonly Transaction[], familyId: string, start: string, end: string,
  memberId: string, accountId: string) {
  const source = groups<EntrySource>(ENTRY_SOURCES);
  const payment = groups<PaymentMethod | "unknown">(PAYMENT_METHODS);
  const total = { count: 0, amount: "0" };
  const seen = new Set<string>();
  for (const row of rows) {
    if (!row.id || row.familyId !== familyId || row.type !== "expense" || row.syncStatus === "pending"
      || row.sourceKind || row.transferFeeForId || row.date < start || row.date >= end
      || (memberId && row.memberId !== memberId)
      || (accountId && (row.accountId !== accountId || row.accountReferenceState?.source === "restricted"))
      || !validDate(row.date) || !moneyFits(row.amount, { scale: 2, min: "0.01" })) continue;
    // A recurring series starts with a real posted expense. Only posted rows are read;
    // deduplicate both ledger IDs and settled due dates, without matching on amount/text.
    const occurrence = row.recurringSourceId && row.recurringDueDate
      ? `due:${row.recurringSourceId}:${row.recurringDueDate}` : null;
    const id = `id:${row.id}`;
    if (seen.has(id) || (occurrence && seen.has(occurrence))) continue;
    seen.add(id);
    if (occurrence) seen.add(occurrence);
    add(total, row.amount);
    add((row.entrySource && source.get(row.entrySource)) || source.get("unknown")!, row.amount);
    add((row.paymentMethod && payment.get(row.paymentMethod)) || payment.get("unknown")!, row.amount);
  }
  return {
    ...total,
    known: total.count - source.get("unknown")!.count,
    bySource: breakdown(source, total),
    byPayment: breakdown(payment, total),
  };
}

export function expenseBehavior(rows: readonly Transaction[], { familyId, year, month, today, memberId = "", accountId = "" }: {
  familyId: string; year: number; month: number; today: JDate; memberId?: string; accountId?: string;
}) {
  const start = jalaliToIso([year, month, 1]);
  const end = jalaliToIso([...nextMonth(year, month), 1]);
  const todayMonth = jalaliToIso([today[0], today[1], 1]);
  const partial = start === todayMonth;
  const future = start > todayMonth;
  const [previousYear, previousMonth] = prevMonth(year, month);
  const previousStart = jalaliToIso([previousYear, previousMonth, 1]);
  const previousDays = daysInMonth(previousYear, previousMonth);
  const currentEnd = partial ? jalaliToIso(addDays(today, 1)) : end;
  const previousEnd = partial && today[2] < previousDays
    ? jalaliToIso([previousYear, previousMonth, today[2] + 1]) : start;
  return {
    current: calculate(rows, familyId, start, future ? start : currentEnd, memberId, accountId),
    previous: future ? null : calculate(rows, familyId, previousStart, previousEnd, memberId, accountId),
    partial,
  };
}
