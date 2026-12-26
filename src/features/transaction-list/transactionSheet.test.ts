import { describe, it, expect } from "vitest";
import type { Transaction } from "@/domain/transaction/transaction.types";
import { transactionSheet } from "./transactionSheet";
import { wrapCell } from "@/shared/lib/reportPdf";

const tx: Transaction = { id: "1", familyId: "hidden", memberId: "m", type: "transfer", amount: "123.45", date: "2026-11-30",
  createdAt: "2026-11-30", note: "=1+1", category: "transfer", time: null, repeat: "none", repeatEnd: null,
  accountId: "a", toAccountId: "b", subcategoryId: null, handledOccurrences: [], photos: [] };
describe("transaction report", () => {
  it("keeps units and transfer destinations while omitting restricted references", () => {
    const sheet = transactionSheet([{ ...tx, accountReferenceState: { source: "restricted", destination: "visible" } }],
      [{ id: "m", name: "آوا" }], [], [{ id: "a", title: "secret" }, { id: "b", title: "مقصد" }], "ریال");
    expect(sheet.columns[5]).toContain("ریال");
    expect(sheet.rows[0].slice(4, 9)).toEqual(["=1+1", 1234.5, "آوا", "", "مقصد"]);
    expect(JSON.stringify(sheet)).not.toMatch(/hidden|secret/);
  });
  it("does not round long amounts for spreadsheets", () => {
    expect(transactionSheet([{ ...tx, amount: "1234567890123456.78" }], [], [], [], "تومان").rows[0][5]).toBe("1234567890123456.78");
  });
  it("wraps long Persian notes and identifiers without losing characters", () => {
    const text = "شرح پرداخت 1234567890123456";
    const lines = wrapCell(text, 5, s => s.length);
    expect(lines.join("")).toBe(text);
    expect(lines.every(s => s.length <= 5)).toBe(true);
  });
});
