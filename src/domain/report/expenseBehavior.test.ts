import { describe, expect, it } from "vitest";
import { jalaliToIso, type JDate } from "@/shared/lib/jalali";
import type { Transaction } from "../transaction/transaction.types";
import { expenseBehavior } from "./expenseBehavior";

const scope = { familyId: "f", year: 1405, month: 1, today: [1405, 1, 4] as JDate };
function row(id: string, changes: Partial<Transaction> = {}): Transaction {
  return { id, familyId: "f", memberId: "a", type: "expense", amount: "10", category: "food",
    date: jalaliToIso(scope.today), time: null, note: null, accountId: "x", toAccountId: null,
    subcategoryId: null, repeat: "none", repeatEnd: null, handledOccurrences: [], photos: [], createdAt: "",
    ...changes };
}

describe("monthly expense behavior", () => {
  it("uses all eligible expenses in both denominators, keeping unknowns independent", () => {
    const { current } = expenseBehavior([
      row("1", { entrySource: "manual", paymentMethod: "online" }),
      row("2", { entrySource: "bank_sms", paymentMethod: "online", amount: "20" }),
      row("3", { paymentMethod: "card", amount: "5" }),
      row("4", { entrySource: "system", amount: "5" }),
    ], scope);
    expect(current).toMatchObject({ count: 4, known: 3, amount: "40" });
    expect(current.bySource.find(r => r.key === "bank_sms")).toMatchObject({ countShare: .25, amountShare: .5, average: "20" });
    expect(current.bySource.find(r => r.key === "unknown")).toMatchObject({ count: 1, amount: "5" });
    expect(current.byPayment.find(r => r.key === "online")).toMatchObject({ countShare: .5, amountShare: .75, average: "15" });
    expect(current.byPayment.find(r => r.key === "unknown")?.count).toBe(1);
  });

  it("keeps exact decimal sums and rounds only the final mean", () => {
    const { current } = expenseBehavior([row("1", { amount: "9007199254740993.01" }), row("2", { amount: "0.02" })], scope);
    expect(current.amount).toBe("9007199254740993.03");
    expect(current.bySource.find(r => r.key === "unknown")?.average).toBe("4503599627370496.52");
  });

  it("counts a posted series start and each settled occurrence once without merging similar expenses", () => {
    const series = row("start", { repeat: "monthly", handledOccurrences: ["2026-03-01", "2026-04-01"] });
    const paid = row("paid", { recurringSourceId: "start", recurringDueDate: "2026-03-01" });
    expect(expenseBehavior([series, series, paid, { ...paid, id: "copy" }, row("other")], scope).current.count).toBe(3);
  });

  it("rejects pending, non-expense, derived, malformed and out-of-family records", () => {
    const changes: Partial<Transaction>[] = [{ syncStatus: "pending" }, { type: "income" }, { type: "transfer" },
      { transferFeeForId: "tx" }, { sourceKind: "transfer_fee" }, { sourceKind: "wallet_correction" },
      { sourceKind: "vehicle_service" }, { familyId: "other" }, { amount: "0" }, { amount: "bad" },
      { amount: "-1" }, { amount: "0.001" }, { date: "2026-03-32" }, { id: "" }];
    const { current } = expenseBehavior(changes.map((c, i) => row(String(i), c)), { ...scope, today: [1405, 2, 1] });
    expect(current.count).toBe(0);
    for (const group of [...current.bySource, ...current.byPayment]) {
      expect(group).toMatchObject({ countShare: null, amountShare: null, average: null });
    }
  });

  it("uses the same member and visible account filters through the same Jalali day across years", () => {
    const rows = [1404, 1405].flatMap(year => [1, 4, 5].flatMap(day => {
      const date = jalaliToIso([year, year === 1404 ? 12 : 1, day]);
      return [row(date, { date }), row(date + "b", { date, memberId: "b" }), row(date + "y", { date, accountId: "y" }),
        row(date + "r", { date, accountReferenceState: { source: "restricted", destination: "none" } })];
    }));
    const selected = expenseBehavior(rows, { ...scope, memberId: "a", accountId: "x" });
    expect(selected).toMatchObject({ partial: true, current: { count: 2 }, previous: { count: 2 } });
    expect(expenseBehavior(rows, { ...scope, today: [1405, 2, 1] })).toMatchObject({ partial: false, current: { count: 12 }, previous: { count: 12 } });
  });

  it("caps the previous period at a shorter month and never presents future spending", () => {
    const rows = [row("end", { date: jalaliToIso([1404, 12, 29]) }), row("first", { date: jalaliToIso([1405, 1, 1]) }),
      row("last", { date: jalaliToIso([1405, 1, 31]) }), row("next", { date: jalaliToIso([1405, 2, 1]) })];
    expect(expenseBehavior(rows, { ...scope, today: [1405, 1, 31] })).toMatchObject({ current: { count: 2 }, previous: { count: 1 } });
    expect(expenseBehavior(rows, { ...scope, month: 2 })).toMatchObject({ current: { count: 0 }, previous: null });
  });
});
