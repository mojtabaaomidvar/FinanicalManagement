import { CurrencyUnit } from "@/shared/ui/CurrencyUnit";
/* ویجت پنل گزارش ماهانه — ستونی روزانه، خطی ۶ ماهه، دسته‌بندی */

import { useMemo, useState } from "react";
import { useApp } from "@/app/providers/AppProvider";
import { BarChart, Card, LineChart, useChartColors } from "@/shared/ui";
import { txsInJalaliMonth } from "@/domain/transaction/transaction.rules";
import {
  categoryBreakdown,
  dailyExpenses,
  memberExpenseShare,
  monthTotals,
  sixMonthSeries,
} from "@/domain/report/report.rules";
import { today, formatMonth, nextMonth, prevMonth } from "@/shared/lib/jalali";
import { toFa } from "@/shared/lib/digits";
import { toDisplay } from "@/shared/lib/currency";
import { formatAmount, formatPercent } from "@/shared/lib/format";
import { buildCategoryResolver } from "@/domain/category/resolve";
import { moneyRatio } from "@/shared/lib/money";
import { currencyDisplayLabel } from "@/shared/lib/uiLabels";
import { ExpenseBehaviorCard } from "./ExpenseBehaviorCard";
import { TransactionExport } from "@/features/transaction-list/TransactionExport";

export function MonthlyReportPanelWidget() {
  const { txs, cur, members, customCategories, family, member } = useApp();
  const resolve = useMemo(() => buildCategoryResolver(customCategories), [customCategories]);
  const [jy, setJy] = useState(() => today()[0]);
  const [jm, setJm] = useState(() => today()[1]);

  const report = useMemo(() => {
    const mtx = txsInJalaliMonth(txs, jy, jm);
    return {
      daily: dailyExpenses(mtx),
      rows: mtx,
      series: sixMonthSeries((y, m) => txsInJalaliMonth(txs, y, m), jy, jm),
      cats: categoryBreakdown(mtx, resolve),
      shares: memberExpenseShare(mtx),
      total: monthTotals(mtx).expense,
    };
  }, [txs, jy, jm, resolve]);

  const C = useChartColors();

  return (
    <>
      <div className="month-nav">
        <button
          className="icon-btn small"
          aria-label="ماه قبل"
          onClick={() => {
            const [y, m] = prevMonth(jy, jm);
            setJy(y);
            setJm(m);
          }}
        >
          <svg>
            <use href="#i-arrow-r" />
          </svg>
        </button>
        <span>{formatMonth(jy, jm)}</span>
        <button
          className="icon-btn small"
          aria-label="ماه بعد"
          onClick={() => {
            const [y, m] = nextMonth(jy, jm);
            setJy(y);
            setJm(m);
          }}
        >
          <svg>
            <use href="#i-arrow-l" />
          </svg>
        </button>
      </div>

      <Card title="خروجی تراکنش‌های ماه">
        <TransactionExport month={{ rows: report.rows, label: formatMonth(jy, jm) }} />
      </Card>
      <Card
        title="روند روزانه"
        action={<CurrencyUnit className="badge" />}
      >
        <div className="chart-box">
          <BarChart
            aria-label="هزینه‌های روزانهٔ ماه انتخاب‌شده"
            unitLabel={currencyDisplayLabel(cur)}
            data={
              report.daily.length
                ? report.daily.map((d) => ({
                    label: toFa(d.day),
                    value: toDisplay(d.value, cur),
                  }))
                : [{ label: "—", value: 0 }]
            }
          />
        </div>
      </Card>

      <Card title="مقایسه ۶ ماه اخیر">
        <div className="chart-box">
          <LineChart
            aria-label="مقایسهٔ درآمد و هزینه در شش ماه اخیر"
            unitLabel={currencyDisplayLabel(cur)}
            labels={report.series.labels}
            series={[
              {
                values: report.series.income.map((v) => toDisplay(v, cur)),
                color: C.income,
                kind: "income",
              },
              {
                values: report.series.expense.map((v) => toDisplay(v, cur)),
                color: C.expense,
                kind: "expense",
              },
            ]}
          />
        </div>
        <div className="legend horiz">
          <div className="legend-item">
            <span className="mini-dot income" />
            درآمد
          </div>
          <div className="legend-item">
            <span className="mini-dot expense" />
            هزینه
          </div>
        </div>
      </Card>

      {family && member?.familyId === family.id && (
        <ExpenseBehaviorCard key={`${family.id}:${member.id}`} familyId={family.id} year={jy} month={jm} resolve={resolve} />
      )}

      <Card title="هزینه به تفکیک دسته">
        <div className="cat-report">
          {report.cats.length ? (
            report.cats.map((c, i) => {
              const color = C.palette[i % C.palette.length];
              const pct = Math.round(moneyRatio(c.value, report.total) * 100);
              return (
                <div className="cat-row" key={c.id}>
                  <div className="cat-row-top">
                    <span className="mini-dot" style={{ background: color }} />
                    <span>{c.name}</span>
                    <b>
                      {formatAmount(toDisplay(c.value, cur))}
                      <CurrencyUnit className="cur-tag" />
                    </b>
                    <span className="pct">{formatPercent(pct)}</span>
                  </div>
                  <div className="cat-bar">
                    <div
                      className="cat-bar-fill"
                      style={{ width: `${pct}%`, background: color }}
                    />
                  </div>
                </div>
              );
            })
          ) : (
            <p
              style={{
                fontSize: 13,
                color: "var(--text-3)",
                textAlign: "center",
                padding: "16px 0",
              }}
            >
              هزینه‌ای در این ماه ثبت نشده
            </p>
          )}
        </div>
      </Card>

      {/* سهم اعضا از هزینه‌های ماه */}
      <Card title="سهم اعضا از هزینه‌ها">
        {report.shares.length ? (
          <div className="member-share">
            {report.shares.map((s, i) => {
              const m = members.find((x) => x.id === s.memberId);
              const pct = Math.round(moneyRatio(s.amount, report.total) * 100);
              const color = C.palette[i % C.palette.length];
              return (
                <div className="member-share-row" key={s.memberId}>
                  <span
                    className="ms-avatar"
                    style={{ background: color }}
                    aria-hidden="true"
                  >
                    {(m?.name ?? "؟").slice(0, 1)}
                  </span>
                  <div className="ms-body">
                    <div className="ms-top">
                      <b>{m?.name ?? "عضو حذف‌شده"}</b>
                      <span>
                        {formatAmount(toDisplay(s.amount, cur))} <CurrencyUnit />
                      </span>
                    </div>
                    <div className="cat-bar">
                      <div
                        className="cat-bar-fill"
                        style={{ width: `${pct}%`, background: color }}
                      />
                    </div>
                    <span className="ms-pct">{formatPercent(pct)} از هزینه‌های ماه</span>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <p
            style={{
              fontSize: 13,
              color: "var(--text-3)",
              textAlign: "center",
              padding: "16px 0",
            }}
          >
            هزینه‌ای در این ماه ثبت نشده
          </p>
        )}
      </Card>
    </>
  );
}
