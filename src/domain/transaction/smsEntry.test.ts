import { describe, expect, it } from "vitest";
import { smsEntryDraft, smsEntryType } from "./smsEntry";
import { parseMoneyInput } from "@/shared/lib/money";

describe("bank text as canonical form input", () => {
  it("does not ask for a direction when the message is blank", () => {
    expect(smsEntryDraft("", null, "تومان")).toBeNull();
    expect(smsEntryDraft("  \n\t  ", null, "تومان")).toBeNull();
  });
  it("detects outgoing bank transfers and keeps incoming transfers as income", () => {
    expect(smsEntryType("انتقال وجه از حساب شما به کارت مقصد؛ مبلغ 20000 ریال")).toBe("transfer");
    expect(smsEntryType("کارت به کارت مبلغ 20000 ریال")).toBe("transfer");
    expect(smsEntryType("انتقال به حساب شما؛ مبلغ 20000 ریال")).toBe("income");
  });
  it.each([
    ["برداشت مبلغ 1005 ریال بابت خرید", "expense"],
    ["واریز مبلغ 1005 ریال", "income"],
  ] as const)("detects the direction without a selected tab: %s", (raw, expected) => {
    const draft = smsEntryDraft(raw, null, "تومان")!;
    expect(draft.type).toBe(expected);
    expect(parseMoneyInput(draft.amount!, "تومان")).toBe("100.5");
    expect(draft.directionMismatch).toBe(false);
  });
  it("leaves an ambiguous direction unresolved until the user chooses it", () => {
    const raw = "مبلغ 1005 ریال; 1405/09/03-14:37:52";
    expect(smsEntryDraft(raw, null, "تومان")!.type).toBeNull();
    expect(smsEntryDraft(raw, null, "تومان")!.category).toBeNull();
    expect(smsEntryDraft(raw, "expense", "تومان")!.type).toBe("expense");
    expect(smsEntryDraft(raw, "income", "تومان")!.type).toBe("income");
  });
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
  it.each(["تومان", "ریال"])("converts a labelled withdrawal after an account into exact %s form input", currency => {
    const raw = "*بانک تجارت*\nحساب: 0012345678901\nبرداشت: 8,771,000 ریال\nاز طريق: شتاب\nمانده: ......ریال\n1405/09/18\n19:39";
    const draft = smsEntryDraft(raw, null, currency)!;
    expect(draft).toMatchObject({ type: "expense", time: "19:39", needsAmountReview: false });
    expect(parseMoneyInput(draft.amount!, currency)).toBe("877100");
  });
  it("requires review instead of truncating a fractional SMS source amount", () => {
    expect(smsEntryDraft("برداشت: 1234.5 ریال", null, "تومان"))
      .toMatchObject({ amount: null, needsAmountReview: true });
  });
});
