import { CurrencyUnit } from "@/shared/ui/CurrencyUnit";
import { currencyDisplayLabel } from "@/shared/lib/uiLabels";
/* ⚠️ بازنشسته (بازطراحی خانه) — دیگر در هیچ صفحه‌ای استفاده نمی‌شود.
   جانشین‌ها: widgets/home-summary (موجودی + دفتر ماه + قابل خرج)،
   widgets/month-expenses (نمودار ماه) و widgets/recent-tx (تراکنش‌های اخیر).
   این پوشه را می‌توانید پاک کنید؛ فقط برای مرجع نگه داشته شده است. */

/* ویجت خلاصه داشبورد — کارت مالی بازطراحی‌شده (موجودی + روند ماه)،
   نمودار هزینه ماه با نوع انتخابی کاربر، ۳ تراکنش آخر */

import { useMemo, useState } from "react";
import { useApp } from "@/app/providers/AppProvider";
import { Card, BarChart, DonutChart, themeColors } from "@/shared/ui";
import { TxRow } from "@/features/transaction-list";
import { txsInJalaliMonth } from "@/domain/transaction/transaction.rules";
import {
  categoryBreakdown,
  monthTotals,
  recentTransactions,
  totalBalance,
} from "@/domain/report/report.rules";
import { buildCategoryResolver } from "@/domain/category/resolve";
import { today, formatMonth } from "@/shared/lib/jalali";
import { formatAmount } from "@/shared/lib/format";
import { toDisplay } from "@/shared/lib/currency";
import { toFa } from "@/shared/lib/digits";
import type { TxFormModel } from "@/features/transaction-form";
import { absMoney, compareMoney, moneyRatio, subtractMoney } from "@/shared/lib/money";

/** نوع نمودار هزینه ماه — انتخاب کاربر؛ در localStorage ماندگار است */
type ChartKind = "donut" | "bar";

const CHART_KINDS: { value: ChartKind; label: string }[] = [
  { value: "donut", label: "حلقه‌ای" },
  { value: "bar", label: "ستونی" },
];

const CHART_KEY = "khaneyar.chartKind";

function loadChartKind(): ChartKind {
  try {
    const v = localStorage.getItem(CHART_KEY);
    return v === "bar" ? "bar" : "donut";
  } catch {
    return "donut";
  }
}

export function DashboardSummaryWidget({
  form,
  onNavTransactions,
}: {
  form: TxFormModel;
  onNavTransactions: () => void;
}) {
  const { txs, members, cur, subcategories, customCategories } = useApp();
  const [jy, jm] = today();
  const [chartKind, setChartKind] = useState<ChartKind>(loadChartKind);

  const resolve = useMemo(
    () => buildCategoryResolver(customCategories),
    [customCategories],
  );

  const data = useMemo(() => {
    const mtx = txsInJalaliMonth(txs, jy, jm);
    return {
      balance: totalBalance(txs),
      totals: monthTotals(mtx),
      cats: categoryBreakdown(mtx, resolve),
      recent: recentTransactions(txs, 3),
    };
  }, [txs, jy, jm, resolve]);

  const palette = themeColors().palette;
  const slices = data.cats.slice(0, 8).map((c, i) => ({
    label: c.name,
    value: toDisplay(c.value, cur),
    color: palette[i % palette.length],
  }));

  /* مانده ماه = درآمد − هزینه (خروج ماه) */
  const monthNet = subtractMoney(data.totals.income, data.totals.expense);

  function switchChart(kind: ChartKind) {
    setChartKind(kind);
    try {
      localStorage.setItem(CHART_KEY, kind);
    } catch {
      /* حالت private browsing */
    }
  }

  return (
    <>
      {/* ── کارت مالی اصلی (بازطراحی v7) ── */}
      <div className="fin-hero">
        <div className="fin-hero-top">
          <p className="fin-hero-label">موجودی کل خانواده</p>
          <h2
            className="fin-hero-balance"
            style={compareMoney(data.balance, "0") < 0 ? { color: "var(--danger)" } : undefined}
          >
            {formatAmount(toDisplay(data.balance, cur))}
            <CurrencyUnit className="fin-hero-cur" />
          </h2>
        </div>
        <div className="fin-hero-grid">
          <div className="fin-cell">
            <span className="fin-cell-label">
              <i className="fin-dot income" />
              درآمد ماه
            </span>
            <b className="fin-cell-value income">
              {formatAmount(toDisplay(data.totals.income, cur))}
              <CurrencyUnit className="cur-tag" />
            </b>
          </div>
          <div className="fin-cell">
            <span className="fin-cell-label">
              <i className="fin-dot expense" />
              هزینه ماه
            </span>
            <b className="fin-cell-value expense">
              {formatAmount(toDisplay(data.totals.expense, cur))}
              <CurrencyUnit className="cur-tag" />
            </b>
          </div>
          <div className="fin-cell wide">
            <span className="fin-cell-label">مانده ماه</span>
            <b
              className={`fin-cell-value net ${compareMoney(monthNet, "0") >= 0 ? "income" : "expense"}`}
            >
              {formatAmount(toDisplay(absMoney(monthNet), cur))}
              <CurrencyUnit className="cur-tag" />
            </b>
          </div>
        </div>
      </div>

      {/* ── نمودار هزینه‌های ماه — نوع انتخابی کاربر ── */}
      <Card
        title="هزینه‌های ماه جاری"
        action={
          <div className="chart-kind-switch">
            {CHART_KINDS.map((k) => (
              <button
                key={k.value}
                type="button"
                className={`chart-kind-btn ${chartKind === k.value ? "active" : ""}`}
                onClick={() => switchChart(k.value)}
              >
                {k.label}
              </button>
            ))}
          </div>
        }
      >
        {chartKind === "donut" ? (
          <div className="donut-wrap">
            <DonutChart data={slices} aria-label="هزینه‌های ماه جاری به تفکیک دسته" unitLabel={currencyDisplayLabel(cur)} />
            <div className="donut-center">
              <b>
                {formatAmount(toDisplay(data.totals.expense, cur))}
                <CurrencyUnit className="cur-tag" />
              </b>
              <span>جمع هزینه</span>
            </div>
          </div>
        ) : (
          <BarChart
            aria-label="هزینه‌های ماه جاری به تفکیک دسته"
            unitLabel={currencyDisplayLabel(cur)}
            data={slices.map((s) => ({
              label: s.label.length > 10 ? s.label.slice(0, 10) + "…" : s.label,
              fullLabel: s.label,
              value: s.value,
            }))}
            height={200}
          />
        )}
        <div className="legend">
          {slices.length ? (
            slices.map((d) => (
              <div className="legend-item" key={d.label}>
                <span className="mini-dot" style={{ background: d.color }} />
                <span>{d.label}</span>
                <b>
                  {formatAmount(d.value)}
                  <CurrencyUnit className="cur-tag" />
                </b>
                <span className="pct">
                  {toFa(
                    Math.round(moneyRatio(d.value, toDisplay(data.totals.expense, cur)) * 100),
                  )}
                  ٪
                </span>
              </div>
            ))
          ) : (
            <div className="legend-item">
              <span>هنوز هزینه‌ای ثبت نشده</span>
            </div>
          )}
        </div>
        <p className="chart-kind-hint">{formatMonth(jy, jm)}</p>
      </Card>

      {/* ── ۳ تراکنش آخر ── */}
      <Card
        title="آخرین تراکنش‌ها"
        action={
          <button className="link-btn" onClick={onNavTransactions}>
            مشاهده همه
          </button>
        }
      >
        <div className="tx-list">
          {data.recent.length ? (
            data.recent.map((t) => (
              <TxRow
                key={t.id}
                tx={t}
                currency={cur}
                memberName={
                  members.find((x) => x.id === t.memberId)?.name ?? "—"
                }
                subcategoryName={
                  t.subcategoryId
                    ? (subcategories.find((s) => s.id === t.subcategoryId)
                        ?.name ?? null)
                    : null
                }
                resolve={resolve}
                onClick={() => form.openEdit(t)}
              />
            ))
          ) : (
            <div className="empty-state" style={{ padding: "24px 8px" }}>
              <p>هنوز تراکنشی ثبت نشده</p>
              <p style={{ fontSize: 11.5, marginTop: 4 }}>
                برای شروع، دکمه سبز + پایین صفحه را بزنید
              </p>
            </div>
          )}
        </div>
      </Card>
    </>
  );
}
