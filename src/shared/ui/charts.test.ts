import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BarChart, DonutChart, LineChart } from "./charts";

beforeEach(() => {
  vi.stubGlobal("document", { documentElement: {} });
  vi.stubGlobal("getComputedStyle", () => ({ getPropertyValue: () => "#000000" }));
});
afterEach(() => vi.unstubAllGlobals());

describe("chart text alternatives", () => {
  it("preserves fractional digits beyond Number precision and escapes user labels", () => {
    const html = renderToStaticMarkup(createElement(DonutChart, {
      "aria-label": "هزینه‌های ماه", unitLabel: "ریال",
      data: [{ label: "<script>label</script>", value: "9007199254740993123.45", color: "#000000" }],
    }));
    expect(html).toContain('role="img"');
    expect(html).toContain('aria-describedby="');
    expect(html).toContain("۹۰۰۷۱۹۹۲۵۴۷۴۰۹۹۳۱۲۳.۴۵");
    expect(html).toContain("ریال");
    expect(html).toContain("&lt;script&gt;label&lt;/script&gt;");
    expect(html).not.toContain("<script>");
  });

  it("retains full category labels when the drawn tick is shortened", () => {
    const html = renderToStaticMarkup(createElement(BarChart, {
      "aria-label": "هزینه‌ها", unitLabel: "تومان",
      data: [{ label: "نام کوتاه…", fullLabel: "نام کامل دستهٔ انتخاب‌شده", value: "0.01" }],
    }));
    expect(html).toContain("نام کامل دستهٔ انتخاب‌شده");
    expect(html).not.toContain("نام کوتاه…");
    expect(html).toContain("۰.۰۱");
  });

  it("identifies each period and series without inventing values for missing points", () => {
    const html = renderToStaticMarkup(createElement(LineChart, {
      "aria-label": "مقایسهٔ ماه‌ها", unitLabel: "تومان", labels: ["آذر", "دی"],
      series: [{ kind: "income", color: "#000000", values: ["120.05"] },
        { kind: "expense", color: "#000000", values: ["80.25", "0"] }],
    }));
    expect(html).toContain("آذر");
    expect(html).toContain("دی");
    expect(html).toContain("درآمد");
    expect(html).toContain("هزینه");
    expect(html).toContain("۱۲۰.۰۵");
    expect(html).toContain("۸۰.۲۵");
    expect(html).toContain("—");
  });

  it("distinguishes no data from recorded zero and keeps an empty editable name", () => {
    const empty = renderToStaticMarkup(createElement(DonutChart, { "aria-label": "", unitLabel: "", data: [] }));
    const zero = renderToStaticMarkup(createElement(DonutChart, {
      "aria-label": "هزینه‌ها", unitLabel: "تومان", data: [{ label: "خوراک", value: "0", color: "#000000" }],
    }));
    expect(empty).toContain('aria-label=""');
    expect(empty).toContain("داده‌ای برای نمایش نیست");
    expect(zero).not.toContain("داده‌ای برای نمایش نیست");
    expect(zero).toContain("خوراک: ۰");
  });
});
