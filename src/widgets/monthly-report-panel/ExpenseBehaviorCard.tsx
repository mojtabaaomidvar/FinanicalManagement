import { useState } from "react";
import { useApp } from "@/app/providers/AppProvider";
import { expenseBehavior } from "@/domain/report/expenseBehavior";
import { toFa } from "@/shared/lib/digits";
import { formatPercent } from "@/shared/lib/format";
import { formatMonth, prevMonth, today } from "@/shared/lib/jalali";
import { formatMoneyInput } from "@/shared/lib/money";
import { Card } from "@/shared/ui";
import { CurrencyUnit } from "@/shared/ui/CurrencyUnit";
import "./expense-behavior.css";

const labels = {
  manual: /* @copy-text reports.entry.manual */ "دستی",
  bank_sms: /* @copy-text reports.entry.sms */ "پیامک بانکی",
  system: /* @copy-text reports.entry.system */ "سیستمی",
  imported: /* @copy-text reports.entry.imported */ "واردشده",
  unknown: /* @copy-text reports.entry.unknown */ "نامشخص",
  card: /* @copy-text reports.payment.card */ "کارت‌خوان",
  online: /* @copy-text reports.payment.online */ "پرداخت آنلاین",
  bank_transfer: /* @copy-text reports.payment.transfer */ "انتقال بانکی",
};

type Month = ReturnType<typeof expenseBehavior>["current"];
type Rows = Month["bySource"] | Month["byPayment"];

function Breakdown({ title, rows, previous, cur }: {
  title: string; rows: Rows; previous?: Rows; cur: string;
}) {
  return <section className="behavior-breakdown">
    <h4>{title}</h4>
    <ul>
      {rows.map(row => {
        const prior = previous?.find(item => item.key === row.key);
        if (!row.count && !prior?.count) return null;
        return <li key={row.key}>
          <div className="behavior-line">
            <strong>{labels[row.key]}</strong>
            <bdi>{formatMoneyInput(row.amount, cur)}</bdi>
          </div>
          <div className="behavior-line">
            <span>{toFa(row.count)} هزینه</span>
            {row.average !== null && <span>میانگین <bdi>{formatMoneyInput(row.average, cur)}</bdi></span>}
          </div>
          {row.countShare !== null && row.amountShare !== null && <div className="behavior-line">
            <span>سهم از تعداد {formatPercent(row.countShare * 100)}</span>
            <span>سهم از مبلغ {formatPercent(row.amountShare * 100)}</span>
          </div>}
          {!!prior?.count && <div className="behavior-line">
            <span>ماه قبل: {toFa(prior.count)} هزینه</span>
            <bdi>{formatMoneyInput(prior.amount, cur)}</bdi>
          </div>}
        </li>;
      })}
    </ul>
  </section>;
}

export function ExpenseBehaviorCard({ year, month, familyId }: { year: number; month: number; familyId: string }) {
  const { txs, members, accounts, cur, homeSources, offlineSession, shoppingSync, retryHomeSource } = useApp();
  const [member, setMember] = useState("");
  const [account, setAccount] = useState("");
  const status = homeSources.transactions;
  const offline = offlineSession || shoppingSync.offline || !navigator.onLine;
  if (status === "disabled") return null;
  const title = /* @copy-text reports.behavior.title */ "تحلیل رفتار ثبت و پرداخت هزینه‌ها";
  if (status === "error") return <Card title={title} className="behavior-card">
    <p role="alert">تراکنش‌ها بارگیری نشدند.</p>
    <button className="link-btn" type="button" onClick={() => void retryHomeSource("transactions")}>تلاش دوباره</button>
  </Card>;
  if ((status === "loading" && !txs.length) || (!status && !offline)) return <Card title={title}>
    <p role="status">در حال دریافت تراکنش‌ها…</p>
  </Card>;
  if (offline && !txs.length) return <Card title={title}>
    <p role="status">برای دریافت تراکنش‌ها به اینترنت وصل شوید.</p>
  </Card>;

  const people = members.filter(m => m.familyId === familyId && m.membershipState !== "pending");
  const choices = accounts.filter(a => a.familyId === familyId);
  const memberId = people.some(m => m.id === member) ? member : "";
  const accountId = choices.some(a => a.id === account) ? account : "";
  const { current, previous, partial } = expenseBehavior(txs, { familyId, year, month, today: today(), memberId, accountId });

  return <Card title={title} action={<CurrencyUnit className="badge" />} className="behavior-card">
    <div className="behavior-filters">
      <label>عضو مرتبط با هزینه
        <select value={memberId} onChange={event => setMember(event.target.value)}>
          <option value="">همهٔ اعضا</option>
          {people.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select>
      </label>
      <label>حساب پرداخت
        <select value={accountId} onChange={event => setAccount(event.target.value)}>
          <option value="">همهٔ حساب‌ها</option>
          {choices.map(a => <option key={a.id} value={a.id}>{a.title}</option>)}
        </select>
      </label>
    </div>
    {offline && <p>گزارش بر اساس آخرین اطلاعات ذخیره‌شده روی این دستگاه است.</p>}
    <div className="behavior-summary" role="status">
      <strong>{formatMonth(year, month)}</strong>
      {current.count ? <>
        <div className="behavior-line"><strong>{toFa(current.count)} هزینه</strong><strong><bdi>{formatMoneyInput(current.amount, cur)}</bdi></strong></div>
        <p>روش ثبت {toFa(current.known)} از {toFa(current.count)} هزینه مشخص است. تعداد نامشخص: {toFa(current.count - current.known)}</p>
      </> : <p>برای این انتخاب هزینهٔ نهایی ثبت نشده است.</p>}
      {previous && <>
        {partial && <p>مقایسه تا امروز و روز متناظر در ماه قبل است.</p>}
        {previous.count ? <div className="behavior-line">
          <span>{formatMonth(...prevMonth(year, month))}، {toFa(previous.count)} هزینه</span>
          <bdi>{formatMoneyInput(previous.amount, cur)}</bdi>
        </div> : <p>برای مقایسه در ماه قبل هزینه‌ای ثبت نشده است.</p>}
      </>}
    </div>
    {current.count > 0 && <>
      <p>سهم‌ها شامل موارد نامشخص هم می‌شوند. انتقال بین حساب‌ها، کارمزد وابسته، اصلاح موجودی، سرویس خودرو و هزینه‌های در انتظار همگام‌سازی در این محاسبه نمی‌آیند.</p>
      <div className="behavior-groups">
        <Breakdown title="روش ثبت" rows={current.bySource} previous={previous?.bySource} cur={cur} />
        <Breakdown title="روش پرداخت" rows={current.byPayment} previous={previous?.byPayment} cur={cur} />
      </div>
    </>}
  </Card>;
}
