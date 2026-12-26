import type { GrowthDemo, GrowthMetric, ProductReport } from "./analytics.types";
import { funnelLabels as funnel, growthLabels as labels } from "./report.labels";

const percent = new Intl.NumberFormat("fa-IR", { style: "percent", maximumFractionDigits: 1 });
const number = new Intl.NumberFormat("fa-IR");
const calendar = new Intl.DateTimeFormat("fa-IR", { month: "short", day: "numeric", timeZone: "Asia/Tehran" });
const day = (iso: string) => calendar.format(new Date(iso + "T12:00:00+03:30"));
const format = (metric: GrowthMetric, rate = false) => metric.status === "measured"
  ? rate ? percent.format(metric.value) : number.format(metric.value)
  : labels[metric.status];

export function ClosedWeek({ week }: { week: NonNullable<ProductReport["weekly_growth"]> }) {
  return <section className="mg-section mg-growth">
    <div className="mg-section-heading">
      <h2>{labels.weekly}</h2>
      <p>آخرین هفتهٔ کامل تهران، از {day(week.start)} تا {day(week.end)}. این گزارش با انتخاب بازه تغییر نمی‌کند.</p>
      <p>خانه‌هایی که دست‌کم دو بزرگسال داوطلب در بخش‌های روزمره تغییری ثبت کرده‌اند. آمار گروه‌های کوچک پنهان است.</p>
      <p>بازگشت بین هفته‌ها اندازه‌گیری نمی‌شود.</p>
    </div>
    <dl className="mg-analytics-stats">
      <div><dt>{labels.active}</dt><dd>{format(week.active)}</dd></div>
      <div><dt>{labels.multiple}</dt><dd>{format(week.multi_module, true)}</dd></div>
    </dl>
  </section>;
}

function InvitationFunnel({ data }: { data: NonNullable<GrowthDemo["funnel"]> }) {
  const initial = data.stages[0]?.families.value;
  return <section className="mg-funnel" aria-labelledby="mg-funnel-heading">
    <h3 id="mg-funnel-heading">از ساخت خانه تا بازگشت مشترک</h3>
    <p className="mg-hint">خانه‌های ساخته‌شده از {day(data.created_from)} تا {day(data.created_through)} که روز هفتمشان در بازهٔ گزارش است.</p>
    <table aria-labelledby="mg-funnel-heading">
      <thead><tr><th scope="col">{funnel.stageLabel}</th><th scope="col">{funnel.families}</th><th scope="col">{funnel.conversion}</th></tr></thead>
      <tbody>{data.stages.map(row => <tr key={row.stage}>
        <th scope="row">{funnel[row.stage]}
          {initial && row.families.status === "measured" ? <span className="mg-growth-track" aria-hidden="true">
            <span style={{ width: `${row.families.value / initial * 100}%` }} />
          </span> : null}
        </th>
        <td>{format(row.families)}</td>
        <td>{row.conversion ? format(row.conversion, true) : <span>مبنا</span>}</td>
      </tr>)}</tbody>
    </table>
    <p className="mg-hint">هر خانه در هر مرحله یک بار شمرده می‌شود. طول نوار سهم از همهٔ خانه‌های این گروه است.</p>
  </section>;
}

export function FamilyGrowth({ sample }: { sample?: GrowthDemo }) {
  const latest = sample?.weeks.at(-1);
  if (sample?.source !== "synthetic" || !latest) return <section className="mg-section">
    <h2>فعالیت و بازگشت خانواده‌ها</h2>
    <p className="mg-hint">اندازه‌گیری‌نشده؛ شمارنده‌های فعلی مشخص نمی‌کنند چند عضو متفاوت از هر خانواده فعالیت داشته‌اند.</p>
  </section>;
  const peak = Math.max(1, ...sample.weeks.map(week => week.active.value ?? 0));
  return <section className="mg-section mg-growth" aria-labelledby="mg-growth-title">
    <div className="mg-section-heading">
      <h2 id="mg-growth-title">{labels.sample}</h2>
      <p>این نمونه با خانواده‌های ساختگی و مستقل از آمار بالای صفحه محاسبه شده است.</p>
      <p>از {day(sample.from)} تا {day(sample.through)}، فقط روزهای کامل به وقت تهران</p>
    </div>
    <dl className="mg-analytics-stats">
      <div><dt>{labels.active}</dt><dd>{format(latest.active)}</dd>
        <dd className="mg-hint">از {day(latest.start)} تا {day(latest.end)}</dd></div>
      <div><dt>{labels.multiple}</dt><dd>{format(sample.multi_module, true)}</dd>
        <dd className="mg-hint">از خانواده‌های فعال همان هفته</dd></div>
      <div><dt>{labels.activation}</dt><dd>{format(sample.activation, true)}</dd>
        <dd className="mg-hint">خانه‌هایی که هفت روز اولشان در این بازه تمام شد</dd></div>
    </dl>
    {sample.weeks.length > 1 && <details>
      <summary>روند هفتگی خانواده‌های فعال</summary>
      <ol>{sample.weeks.map(week => <li key={week.end}>
        <span>تا {day(week.end)}</span>
        <span className="mg-growth-track" aria-hidden="true"><span style={{ width: `${(week.active.value ?? 0) / peak * 100}%` }} /></span>
        <strong>{format(week.active)}</strong>
      </li>)}</ol>
    </details>}
    {sample.funnel && <InvitationFunnel data={sample.funnel} />}
    <h3>بازگشت در روز مشخص پس از ایجاد خانه</h3>
    <table><thead><tr><th scope="col">روز</th><th scope="col">{labels.any}</th><th scope="col">{labels.shared}</th></tr></thead>
      <tbody>{sample.retention.map(row => <tr key={row.day}>
        <th scope="row">{number.format(row.day)}</th><td>{format(row.any, true)}</td><td>{format(row.shared, true)}</td>
      </tr>)}</tbody></table>
    <details><summary>این شاخص‌ها چطور محاسبه می‌شوند؟</summary>
      <ul className="mg-analytics-insights">
        <li>خانواده با فعالیت مؤثر دو عضو متفاوت فعال می‌شود. هفته از شنبه تا جمعه است. بازکردن صفحه و تکرار یک درخواست حساب نمی‌شوند.</li>
        <li>در مسیر دعوت، پس از تأیید عضویت، دعوت‌کننده و عضو تازه باید تا پایان روز ششم هرکدام دست‌کم یک فعالیت داشته باشند. بازگشت مشترک در این مسیر یعنی همان دو نفر در روز هفتم دوباره فعالیت کرده‌اند.</li>
        <li>برای گروه‌های کوچک، تعداد یا درصد نمایش داده نمی‌شود. هزینهٔ جذب هم بدون اطلاعات هزینه اندازه‌گیری نمی‌شود.</li>
        <li>برای هر ردیف، خانواده‌هایی بررسی می‌شوند که روز مشخص‌شدهٔ آن‌ها در بازهٔ گزارش است. روز ایجاد خانه، روز صفر است.</li>
        <li>برای بازگشت خانواده، خانه‌هایی را می‌شماریم که در روز صفر دست‌کم یک عضو فعال داشتند و در روز مشخص دوباره فعالیت کردند. برای بازگشت مشترک، در هر دو روز دست‌کم دو عضو باید فعالیت کنند.</li>
      </ul>
    </details>
  </section>;
}
