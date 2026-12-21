import { describe, expect, it } from "vitest";
import {
  parseSms,
  detectType,
  extractBalance,
  splitSmsBlocks,
} from "./sms-parser";

describe("sms-parser", () => {
  it("برداشت بانک ملت با مانده و تاریخ جلالی", () => {
    const p = parseSms(
      "بانک ملت؛ برداشت مبلغ ۲۵۰,۰۰۰ ریال؛ مانده حساب ۱۲,۵۰۰,۰۰۰؛ ۱۴۰۴/۰۶/۱۵-۱۴:۳۰",
    );
    expect(p).not.toBeNull();
    expect(p!.type).toBe("expense");
    expect(p!.bank).toBe("بانک ملت");
    expect(p!.amount).toBe(250000);
    expect(p!.balance).toBe(12500000);
    expect(p!.date!.jalali).toEqual([1404, 6, 15]);
  });

  it("واریز حقوق", () => {
    const p = parseSms(
      "بانک سامان: واریز مبلغ 45,000,000 ریال به حساب شما. 2025-08-29",
    );
    expect(p!.type).toBe("income");
    expect(p!.amount).toBe(45000000);
    expect(p!.date!.gy).toBe(2025);
  });

  it("نامشخص بدون کلیدواژه", () => {
    expect(detectType("سلام حال شما")).toBeNull();
  });
  it.each([
    ["انتقال وجه از حساب شما به کارت مقصد؛ مبلغ 20000 ریال", "transfer"],
    ["کارت به کارت مبلغ 20000 ریال", "transfer"],
    ["حواله از حساب شما مبلغ 20000 ریال", "transfer"],
    ["برداشت بابت كارت‌به‌كارت مبلغ 20000 ریال", "transfer"],
    ["حواله پایا مبلغ ۲۰۰۰۰ ریال", "transfer"],
    ["واریز کارت به کارت مبلغ 20000 ریال", "income"],
    ["انتقال وجه به کارت شما مبلغ 20000 ریال", "income"],
    ["برداشت بابت کارمزد انتقال وجه", "expense"],
    ["انتقال ناموفق مبلغ 20000 ریال", null],
    ["برداشت و واریز کارت به کارت", null],
    ["انتقال به حساب شما؛ مبلغ 20000 ریال", "income"],
    ["مبلغ 20000 ریال", null],
  ] as const)("detects bank transfer direction: %s", (raw, type) => {
    expect(parseSms(raw)?.type ?? null).toBe(type);
  });

  it("استخراج موجودی با الگوی مانده", () => {
    expect(
      extractBalance("مانده حساب شما: 9,800,000 ریال"),
    ).toBe(9800000);
  });

  it("تفکیک چند پیامک با خط خالی", () => {
    const blocks = splitSmsBlocks("پیامک اول\n\nپیامک دوم\n\n\nپیامک سوم");
    expect(blocks).toEqual(["پیامک اول", "پیامک دوم", "پیامک سوم"]);
  });
  it("separates consecutive transaction lines and preserves their details", () => {
    const first = "برداشت مبلغ 1005 ریال\nمانده 50000 ریال\n1405/09/03-14:37:52";
    const second = "واریز مبلغ 25000 ریال\nمانده 75000 ریال";
    expect(splitSmsBlocks(first + "\r\n" + second)).toEqual([first, second]);
  });
  it("keeps a bank header with the next transaction and separates repeated headers", () => {
    const first = "بانک ملت\nبرداشت مبلغ 1005 ریال\nمانده 50000 ریال";
    const second = "بانک ملی\nواریز مبلغ 2005 ریال\n1405/09/03-14:37:52";
    expect(splitSmsBlocks(first + "\n" + second)).toEqual([first, second]);
    expect(splitSmsBlocks(second)).toEqual([second]);
  });
  it("accepts explicit separators without splitting balances or fee details", () => {
    const first = "برداشت مبلغ 1005 ریال\nکارمزد مبلغ 100 ریال\nمانده حساب 40000 ریال";
    const second = "مبلغ 2005 ریال";
    expect(splitSmsBlocks(first + "\n---\n" + second)).toEqual([first, second]);
  });

  it("مبلغ پس از کلیدواژه «مبلغ» بر موجودی مقدم است", () => {
    /* موجودی اول آمده اما مبلغ تراکنش بعد از کلیدواژه «مبلغ» است */
    const p = parseSms(
      "بانک ملی؛ موجودی شما 8,500,000 ریال؛ پرداخت اینترنتی به مبلغ 320,000 ریال انجام شد",
    );
    expect(p!.type).toBe("expense");
    expect(p!.amount).toBe(320000);
    expect(p!.balance).toBe(8500000);
  });

  it("مبلغ همراه جداکننده بدون کلیدواژه", () => {
    const p = parseSms("خرید 1,250,000 تومان از درگاه؛ موجودی 4,000,000");
    expect(p!.amount).toBe(1250000);
    expect(p!.balance).toBe(4000000);
  });

  it("برداشت بانک تجارت را از شماره حساب جدا می‌کند", () => {
    const p = parseSms(`*بانک تجارت*
حساب: 0012345678901
برداشت: 8,771,000 ریال
از طريق: شتاب
مانده: ......ریال
1405/09/18
19:39`);
    expect(p!.type).toBe("expense");
    expect(p!.amount).toBe(8771000);
    expect(p!.balance).toBeNull();
    expect(p!.date!.jalali).toEqual([1405, 9, 18]);
    expect(p!.time).toBe("19:39");
  });

  it("شماره حساب را بدون مبلغ تراکنش، مبلغ فرض نمی‌کند", () => {
    expect(parseSms("بانک تجارت\nحساب: 0012345678901\nمانده: ......ریال\n1405/09/18\n19:39")!.amount).toBeNull();
  });

  it.each(["8,771,000", "۸٬۷۷۱٬۰۰۰", "٨،٧٧١،٠٠٠", "8771000"])("recognizes a labelled deposit with %s digits", amount => {
    expect(parseSms(`بانک تجارت\nحساب: 0012345678901\nواریز: ${amount} ریال\nمانده: 8,900,000 ریال`))
      .toMatchObject({ amount: 8771000, balance: 8900000, type: "income" });
  });
  it("preserves an explicit amount equal to the balance", () => {
    expect(parseSms("بانک تجارت\nحساب: 0012345678901\nبرداشت: 8,771,000 ریال\nمانده: 8,771,000 ریال")!.amount).toBe(8771000);
  });
  it("excludes account, card, balance, reference and fee numbers from fallback", () => {
    const metadata = "حساب: 0012345678901\nکارت: 6037991234567890\nپیگیری: 7654321\nکارمزد مبلغ 2000 ریال\nمانده: 40000000 ریال\n1405/09/18\n19:39";
    expect(parseSms(metadata)!.amount).toBeNull();
    expect(parseSms(metadata + "\n8,771,000 ریال")!.amount).toBe(8771000);
  });
  it("keeps a masked balance unknown without consuming a date or next transaction", () => {
    expect(extractBalance("مانده: ......ریال\n1405/09/18")).toBeNull();
    expect(extractBalance("مانده: ......ریال؛ برداشت: 8771000 ریال")).toBeNull();
  });
  it("splits consecutive starred bank headers with each account and amount", () => {
    const first = "*بانک تجارت*\nحساب: 0012345678901\nبرداشت: 8,771,000 ریال\nمانده: ......ریال\n1405/09/18\n19:39";
    const second = "*بانک تجارت*\nحساب: 0012345678902\nواریز: 1005 ریال\nمانده: ......ریال";
    expect(splitSmsBlocks(first + "\n" + second)).toEqual([first, second]);
  });
});
