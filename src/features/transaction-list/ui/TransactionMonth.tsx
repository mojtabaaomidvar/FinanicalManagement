import { MONTHS, nextMonth, prevMonth } from "@/shared/lib/jalali";
import { toFa } from "@/shared/lib/digits";
import { formatMoneyInput } from "@/shared/lib/money";
import { currencyDisplayLabel } from "@/shared/lib/uiLabels";
import type { useTxListModel } from "../model/useTxListModel";

type ListModel = ReturnType<typeof useTxListModel>;

export function MonthControls({ model }: { model: ListModel }) {
  const { year, month, years, selectMonth, isCurrent } = model;
  if (model.adv.range !== "month") return (
    <button type="button" className="btn-secondary" onClick={() => selectMonth([year, month])}>بازگشت به نمای ماهانه</button>
  );
  return <div className="tx-month-controls" role="group" aria-label="انتخاب ماه و سال">
    <button type="button" className="icon-btn" aria-label="ماه قبل" disabled={year <= 1000 && month === 1}
      onClick={() => selectMonth(prevMonth(year, month))}><svg aria-hidden="true"><use href="#i-arrow-r" /></svg></button>
    <select aria-label="ماه تراکنش‌ها" value={month} onChange={event => selectMonth([year, Number(event.target.value)])}>
      {MONTHS.map((name, index) => <option key={index} value={index + 1}>{name}</option>)}
    </select>
    <select aria-label="سال تراکنش‌ها" value={year} onChange={event => selectMonth([Number(event.target.value), month])}>
      {years.map(value => <option key={value} value={value}>{toFa(value)}</option>)}
    </select>
    <button type="button" className="icon-btn" aria-label="ماه بعد" disabled={year >= 9377 && month === 12}
      onClick={() => selectMonth(nextMonth(year, month))}><svg aria-hidden="true"><use href="#i-arrow-l" /></svg></button>
    {!isCurrent && <button type="button" className="tx-current-month" onClick={() => selectMonth(null)}>این ماه</button>}
  </div>;
}

export function TransactionSummary({ summary, currency }: { summary: ListModel["summary"]; currency: string }) {
  const { income, expense, net, count, incomeRatio, expenseRatio } = summary;
  return <section className="tx-overview" aria-label="خلاصهٔ تراکنش‌های نمایش‌داده‌شده" aria-live="polite" aria-atomic="true">
    <div className="tx-compare">
      <div className="tx-incoming"><span>درآمد</span><bdi dir="ltr">{formatMoneyInput(income, currency)}</bdi>
        <div aria-hidden="true"><i style={{ width: `${incomeRatio * 100}%` }} /></div>
      </div>
      <div className="tx-outgoing"><span>هزینه</span><bdi dir="ltr">{formatMoneyInput(expense, currency)}</bdi>
        <div aria-hidden="true"><i style={{ width: `${expenseRatio * 100}%` }} /></div>
      </div>
    </div>
    <div className="tx-balance">
      <span>خالص <bdi dir="ltr">{formatMoneyInput(net, currency)}</bdi> {currencyDisplayLabel(currency)}</span>
      <span>{toFa(count)} تراکنش</span>
    </div>
  </section>;
}
