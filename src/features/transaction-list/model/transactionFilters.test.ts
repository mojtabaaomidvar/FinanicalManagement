import { describe, expect, it } from "vitest";
import type { Transaction } from "@/domain/transaction/transaction.types";
import { transactionMonthBounds, transactionSummary } from "@/domain/transaction/monthlyTransactions";
import { tehranTodayIso } from "@/shared/lib/useTehranDay";
import { isoToJalali } from "@/shared/lib/jalali";
import { filterTransactions, validTransactionDateRange, type TxAdvFilter } from "./transactionFilters";

const row = (id: string, patch: Partial<Transaction> = {}): Transaction => ({
  id, familyId: "family", memberId: "member", type: "expense", amount: "10",
  accountId: "source", toAccountId: null, category: "food", date: "2026-11-24",
  time: null, note: null, subcategoryId: null, repeat: "none", repeatEnd: null,
  photos: [], handledOccurrences: [], createdAt: "2026-11-24T12:00:00Z", ...patch,
});
const clear: TxAdvFilter = { range: "all", accountId: "", categoryId: "" };
const ids = (rows: Transaction[]) => rows.map(tx => tx.id);

describe("monthly transaction view", () => {
  const month: TxAdvFilter = { ...clear, range: "month" };
  it("includes leap Esfand 30 and excludes both adjacent months", () => {
    const dates = ["2025-02-18", "2025-02-19", "2025-03-20", "2025-03-21"];
    const rows = dates.map(date => row(date, { date }));
    expect(ids(filterTransactions(rows, "all", month, "", [1403, 12, 1]))).toEqual(dates.slice(1, 3));
    expect(ids(filterTransactions(rows, "all", month, "", [1404, 1, 1]))).toEqual(dates.slice(3));
    expect(transactionMonthBounds([1404, 12])).toEqual({ start: "2026-02-20", end: "2026-03-21" });
  });
  it("switches the default financial month at Tehran midnight", () => {
    const rows = [row("before", { date: "2025-03-20" }), row("after", { date: "2025-03-21" })];
    const at = (utc: string) => ids(filterTransactions(rows, "all", month, "", isoToJalali(tehranTodayIso(new Date(utc)))));
    expect(at("2025-03-20T20:29:59Z")).toEqual(["before"]);
    expect(at("2025-03-20T20:30:00Z")).toEqual(["after"]);
  });
  it("keeps three months across Nowruz, and intersects optional filters with visible rows", () => {
    const rows = [row("old", { date: "2025-01-19" }), row("first", { date: "2025-01-20" }),
      row("last", { date: "2025-04-20", memberId: "other" }), row("future", { date: "2025-04-21" })];
    const filter: TxAdvFilter = { ...clear, range: "3m", categoryId: "food", accountId: "source" };
    expect(ids(filterTransactions(rows, "expense", filter, "", [1404, 1, 1]))).toEqual(["first", "last"]);
    expect(ids(filterTransactions(rows, "expense", { ...filter, memberId: "other" }, "", [1404, 1, 1]))).toEqual(["last"]);
    expect(filterTransactions(rows, "expense", { ...filter, memberId: "absent" }, "", [1404, 1, 1])).toEqual([]);
    expect(filterTransactions(rows, "expense", { ...filter, fromDate: "2025-04-21" }, "", [1404, 1, 1])).toEqual([]);
  });
  it("keeps exact amounts, counts a split once, and excludes transfer principal", () => {
    const rows = [row("credit", { type: "income", amount: "9007199254740993.01", sourceKind: "wallet_correction" }),
      row("split", { amount: "9007199254740993.02", allocations: [
        { assetKind: "vehicle", assetId: "v", amount: "9007199254740993", assetTitle: "v", assetExists: true },
        { assetKind: "equipment", assetId: "e", amount: "0.02", assetTitle: "e", assetExists: true },
      ] }), row("transfer", { type: "transfer", transferFeeRial: "2", toAccountId: "dest" }),
      row("fee", { sourceKind: "transfer_fee", transferFeeForId: "transfer", amount: "0.2" })];
    const visible = filterTransactions(rows, "all", month, "", [1405, 9, 1]);
    expect(transactionSummary(visible)).toMatchObject({ count: 3, income: "9007199254740993.01", expense: "9007199254740993.22", net: "-0.21" });
    expect(transactionSummary(filterTransactions(rows, "all", month, "dest", [1405, 9, 1]), "dest")).toMatchObject({ count: 1, expense: "0", net: "0" });
    expect(transactionSummary(filterTransactions(rows.slice(-1), "expense", clear))).toMatchObject({ count: 1, expense: "0.2" });
  });
  it("uses one linear comparison scale and clears both bars on empty results", () => {
    expect(transactionSummary([row("a"), row("b", { type: "income", amount: "40" })])).toEqual({
      count: 2, income: "40", expense: "10", net: "30", incomeRatio: 1, expenseRatio: 0.25,
    });
    expect(transactionSummary([])).toEqual({ count: 0, income: "0", expense: "0", net: "0", incomeRatio: 0, expenseRatio: 0 });
  });
});

describe("fixed wallet transaction filters", () => {
  const source = row("source-expense");
  const transfer = row("transfer", { type: "transfer", toAccountId: "destination", transferFeeRial: "4000" });
  const fee = row("fee", { sourceKind: "transfer_fee", transferFeeForId: "transfer", amount: "400", category: "finance" });
  const destination = row("destination-income", { type: "income", accountId: "destination" });
  const unrelated = row("other", { accountId: "other" });
  const rows = [source, transfer, fee, destination, unrelated];

  it("keeps both sides of a transfer but never broadens a fixed scope after reset", () => {
    expect(ids(filterTransactions(rows, "all", clear, "source"))).toEqual([source.id, transfer.id]);
    expect(ids(filterTransactions(rows, "all", clear, "destination"))).toEqual([transfer.id, destination.id]);
    expect(ids(filterTransactions(rows, "all", { ...clear, accountId: "other" }, "source"))).toEqual([source.id, transfer.id]);
  });
  it("applies each transaction type inside the account scope", () => {
    expect(ids(filterTransactions(rows, "expense", clear, "source"))).toEqual([source.id]);
    expect(ids(filterTransactions(rows, "income", clear, "destination"))).toEqual([destination.id]);
    expect(ids(filterTransactions(rows, "transfer", clear, "destination"))).toEqual([transfer.id]);
  });
  it("uses inclusive dates, including a same-day interval", () => {
    const dated = [row("before", { date: "2026-11-22" }), row("start", { date: "2026-11-23" }),
      row("end", { date: "2026-11-24" }), row("after", { date: "2026-11-25" })];
    expect(ids(filterTransactions(dated, "all", { ...clear, fromDate: "2026-11-23", toDate: "2026-11-24" }, "source"))).toEqual(["start", "end"]);
    expect(ids(filterTransactions(dated, "all", { ...clear, fromDate: "2026-11-24", toDate: "2026-11-24" }, "source"))).toEqual(["end"]);
  });
  it("accepts open-ended bounds but rejects inverted or malformed dates", () => {
    expect(validTransactionDateRange("", "2026-11-24")).toBe(true);
    expect(validTransactionDateRange("2026-11-24", "")).toBe(true);
    for (const range of [["2026-11-25", "2026-11-24"], ["2026-02-30", ""], ["24/11/2026", ""]]) {
      expect(validTransactionDateRange(...range)).toBe(false);
      expect(filterTransactions(rows, "all", { ...clear, fromDate: range[0], toDate: range[1] }, "source")).toEqual([]);
    }
  });
  it("attributes a fee only to its source and keeps an orphaned fee visible", () => {
    expect(ids(filterTransactions(rows, "all", { ...clear, hasTransferFee: true }, "source"))).toEqual([transfer.id]);
    expect(filterTransactions(rows, "all", { ...clear, hasTransferFee: true }, "destination")).toEqual([]);
    expect(ids(filterTransactions([fee], "all", clear, "source"))).toEqual([fee.id]);
    expect(filterTransactions([fee], "all", clear, "destination")).toEqual([]);
  });
  it("combines category, date and type filters without changing the source rows", () => {
    const before = JSON.stringify(rows);
    expect(ids(filterTransactions(rows, "expense", { ...clear, categoryId: "food", fromDate: "2026-11-24" }, "source"))).toEqual([source.id]);
    expect(JSON.stringify(rows)).toBe(before);
  });
});
