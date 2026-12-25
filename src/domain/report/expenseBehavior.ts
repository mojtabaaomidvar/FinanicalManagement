import type { EntrySource, PaymentMethod, Transaction } from "../transaction/transaction.types";
import type { Account } from "../account/account.types";
import type { Member } from "../family/family.types";
import { addDays, daysInMonth, jalaliToIso, nextMonth, prevMonth, type JDate } from "@/shared/lib/jalali";
import { addMoney, averageMoney, moneyFits, moneyRatio, multiplyMoney, subtractMoney, type Money } from "@/shared/lib/money";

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

function bucket() {
  return { total: { count: 0, amount: "0" }, source: groups<EntrySource>(ENTRY_SOURCES),
    payment: groups<PaymentMethod | "unknown">(PAYMENT_METHODS) };
}

type Bucket = ReturnType<typeof bucket>;
type Matrix = Map<string, Bucket>;

function record(group: Bucket, row: Transaction) {
  add(group.total, row.amount);
  add(group.source.get(row.entrySource ?? "unknown") ?? group.source.get("unknown")!, row.amount);
  add(group.payment.get(row.paymentMethod ?? "unknown") ?? group.payment.get("unknown")!, row.amount);
}

function recordIn(matrix: Matrix, key: string, row: Transaction) {
  const group = matrix.get(key) ?? bucket();
  record(group, row);
  matrix.set(key, group);
}

function summarize({ total, source, payment }: Bucket) {
  const manual = source.get("manual")!, sms = source.get("bank_sms")!;
  // Compute the difference before rounding either mean.
  const meanDifference = manual.count && sms.count ? averageMoney(subtractMoney(
    multiplyMoney(manual.amount, String(sms.count)), multiplyMoney(sms.amount, String(manual.count)),
  ), manual.count * sms.count) : null;
  return {
    ...total, meanDifference, manualMajority: manual.count * 2 > total.count,
    known: total.count - source.get("unknown")!.count,
    bySource: breakdown(source, total), byPayment: breakdown(payment, total),
  };
}

function summarizeMatrix(matrix: Matrix) {
  return Array.from(matrix, ([key, group]) => ({ key, ...summarize(group) })).sort((a, b) => b.count - a.count);
}

interface Scope {
  familyId: string; year: number; month: number; today: JDate; memberId?: string; accountId?: string;
  accounts?: readonly Pick<Account, "id" | "familyId" | "kind">[];
  members?: readonly Pick<Member, "id" | "familyId" | "membershipState">[];
}

function calculate(rows: readonly Transaction[], start: string, end: string, scope: Scope) {
  const { familyId, memberId, accountId, accounts = [], members = [] } = scope;
  const banks = new Set(accounts.filter(a => a.familyId === familyId && a.kind === "bank").map(a => a.id));
  const people = new Set(members.filter(m => m.familyId === familyId && m.membershipState !== "pending").map(m => m.id));
  const all = bucket();
  const categories: Matrix = new Map(), attributedMembers: Matrix = new Map(), bankAccounts: Matrix = new Map();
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
    record(all, row);
    recordIn(categories, row.category, row);
    if (people.has(row.memberId)) recordIn(attributedMembers, row.memberId, row);
    if (row.accountId && banks.has(row.accountId) && row.accountReferenceState?.source !== "restricted") {
      recordIn(bankAccounts, row.accountId, row);
    }
  }
  return {
    ...summarize(all), start, endExclusive: end,
    categories: summarizeMatrix(categories), attributedMembers: summarizeMatrix(attributedMembers),
    bankAccounts: summarizeMatrix(bankAccounts),
  };
}

export function expenseBehavior(rows: readonly Transaction[], scope: Scope) {
  const { year, month, today } = scope;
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
    current: calculate(rows, start, future ? start : currentEnd, scope),
    previous: future ? null : calculate(rows, previousStart, previousEnd, scope),
    partial,
  };
}
