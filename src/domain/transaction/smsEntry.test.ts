import { describe, expect, it } from "vitest";
import { smsEntryDraft } from "./smsEntry";
import { parseMoneyInput } from "@/shared/lib/money";

describe("bank text as canonical form input", () => {
  it.each(["تومان", "ریال"])("preserves the parsed exact amount and event time in %s", currency => {
    const draft = smsEntryDraft("برداشت مبلغ 1005 ریال; 1405/09/03-14:37:52", "expense", currency)!;
    expect(parseMoneyInput(draft.amount!, currency)).toBe("100.5");
    expect(draft.time).toBe("14:37:52"); expect(draft.date).toBeTruthy();
  });
  it("does not assign an expense category to an income and requires direction review", () => {
    const draft = smsEntryDraft("برداشت مبلغ 1005 ریال بابت خرید", "income", "تومان")!;
    expect(draft.category).toBeNull(); expect(draft.directionMismatch).toBe(true);
  });
  it("lets a transfer reuse the amount without inventing source or destination accounts", () => {
    const draft = smsEntryDraft("برداشت مبلغ 1005 ریال", "transfer", "تومان")!;
    expect(draft.category).toBeNull(); expect(draft).not.toHaveProperty("accountId");
    expect(parseMoneyInput(draft.amount!, "تومان")).toBe("100.5");
  });
  it("keeps ambiguous units and missing dates for explicit review", () => {
    const draft = smsEntryDraft("برداشت مبلغ 1005", "expense", "تومان")!;
    expect(draft.amount).toBeNull(); expect(draft.date).toBeNull(); expect(draft.needsAmountReview).toBe(true);
  });
});
