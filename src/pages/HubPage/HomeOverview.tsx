import { useState } from "react";
import type { HomeOverview as Overview, HomeOverviewInput } from "@/domain/home/homeOverview.rules";
import type { AppNotification } from "@/domain/notification/notification.types";
import { formatLong, isoToJalali } from "@/shared/lib/jalali";
import { toFa } from "@/shared/lib/digits";
import type { HomeTarget, budgetAlerts, purchaseNeeds } from "@/domain/home/attention";
import type { HomeStatus } from "@/app/providers/homeData";
import type { NotificationsModel } from "@/features/notifications/model/useNotificationsModel";
import type { BankSms } from "@/domain/sms/sms.types";
import type { CategoryResolver } from "@/domain/category/resolve";
import { Icon } from "@/shared/ui";

export interface HomeRow {
  item: { id: string; ref: HomeTarget };
  title: string;
  sub: string;
  icon: string;
  sourceId: string;
}

/** Only titles and permitted deadlines are presented; no notes, files or financial details. */
export const homeRow = (item: AppNotification, data: HomeOverviewInput, todayIso: string, resolve?: CategoryResolver): HomeRow | null => {
  const ref = item.ref;
  const date = item.dateIso ? formatLong(isoToJalali(item.dateIso)) : "";
  let title: string | undefined;
  let label = "";
  let icon = "i-clock";
  let sourceId = "";
  switch (ref.kind) {
    case "recurring": {
      const tx = data.txs?.find(row => row.id === ref.txId);
      if (!tx || (data.role !== "owner" && data.role !== "admin")) return null;
      title = resolve?.(tx.category).name ?? "تراکنش تکراری";
      label = "نوبت تراکنش تکراری"; sourceId = ref.txId;
      break;
    }
    case "tasks": {
      const task = data.tasks?.find((row) => row.id === ref.taskId && !row.completed);
      title = task?.title; sourceId = ref.taskId; icon = "i-check";
      label = task?.assigneeId === data.memberId ? "کار من"
        : task?.assigneeId ? "کار خانواده" : "کار بدون مسئول";
      break;
    }
    case "bills":
      title = data.bills.find((row) => row.id === ref.billId && row.state === "unpaid")?.title;
      sourceId = ref.billId; label = "سررسید قبض"; icon = "i-bill";
      break;
    case "event":
      title = data.events.find((row) => row.id === ref.eventId && row.kind !== "activity"
        && row.date === ref.dateIso)?.title;
      sourceId = ref.eventId; label = "مناسبت خانواده"; icon = "i-gift";
      break;
    case "equipment":
      title = data.equipment?.find((row) => row.id === ref.equipmentId)?.title;
      sourceId = ref.equipmentId; icon = "i-grid4";
      label = ref.reason === "service" ? "موعد سرویس" : "پایان گارانتی";
      break;
    case "vehicles": {
      const vehicle = data.vehicles?.find((row) => row.id === ref.vehicleId);
      title = vehicle?.title; sourceId = ref.vehicleId; icon = "i-car";
      label = ref.reason === "insurance" ? "پایان بیمه"
        : ref.reason === "inspection" ? "پایان معاینهٔ فنی" : "موعد سرویس";
      if (vehicle && ref.reason === "service" && vehicle.serviceDueOdometer !== null
        && vehicle.odometer >= vehicle.serviceDueOdometer && (!item.dateIso || item.dateIso > todayIso)) {
        const mileage = toFa(vehicle.serviceDueOdometer.toLocaleString("en-US"));
        return { item, title: vehicle.title, sourceId, icon,
          sub: `سرویس در ${mileage} کیلومتر · ${vehicle.odometer > vehicle.serviceDueOdometer
            ? "از موعد کیلومتر گذشته" : "به موعد کیلومتر رسیده"}` };
      }
      break;
    }
    case "goals":
      title = data.goals?.find((row) => row.id === ref.goalId && row.ownerId === data.memberId
        && row.status === "active")?.title;
      sourceId = ref.goalId; label = "هدف شخصی من"; icon = "i-heart";
      break;
    case "activities":
      title = data.activities?.find((row) => row.id === ref.activityId && row.status === "planned")?.title;
      sourceId = ref.activityId; label = "برنامهٔ خانواده"; icon = "i-fun";
      break;
    default: return null;
  }
  return title ? { item, title, sourceId, icon, sub: `${label} · ${date}` } : null;
};

export function HomeOverview({ overview, data, todayIso, loading, incomplete, offline, onOpen, onRetry,
  summary, sources, retrySource, resolve, sms, alerts, needs, familyId }: {
  summary: Pick<NotificationsModel, "onlineSummaryState" | "retrySource">;
  sources: HomeStatus; retrySource: (key: keyof HomeStatus) => Promise<void>;
  resolve: CategoryResolver; familyId?: string;
  sms: { list: BankSms[]; loading: boolean; loadError: string | null; load: () => Promise<void> };
  alerts: ReturnType<typeof budgetAlerts>; needs: ReturnType<typeof purchaseNeeds>;
  overview: Overview; data: HomeOverviewInput; todayIso: string;
  loading: boolean; incomplete: boolean; offline: boolean;
  onOpen: (ref: HomeTarget) => void; onRetry: () => void;
}) {
  const groups = [
    { id: "overdue", title: "عقب‌افتاده", items: overview.overdue },
    { id: "today", title: "امروز", items: overview.today },
    { id: "upcoming", title: "فردا", items: overview.upcoming },
  ];
  const review: HomeRow[] = [], shopping: HomeRow[] = [];
  if (data.memberId && familyId && !offline) {
    if (!sms.loadError && !sms.loading) for (const row of sms.list) {
      if (row.status !== "pending" || row.familyId !== familyId || (row.memberId && row.memberId !== data.memberId)) continue;
      review.push({ item: { id: `sms:${row.id}`, ref: { kind: "sms", smsId: row.id } }, sourceId: row.id,
        icon: "i-sms", title: row.bank || "پیامک بانکی", sub: "بررسی پیامک ثبت‌نشده" });
    }
    for (const { budget, level, percent } of alerts) {
      review.push({ item: { id: `budget:${budget.id}`, ref: { kind: "budget", budgetId: budget.id } },
        sourceId: budget.id, icon: "i-chart", title: resolve(budget.category).name,
        sub: level === "over" ? "بیشتر از بودجهٔ این ماه" : /* @copy-text home.budget.percent */ `${toFa(percent)}٪ از بودجهٔ این ماه مصرف شده` });
    }
  }
  if (data.memberId && familyId) {
    for (const { item, list, stockout } of needs.rows) shopping.push({
      item: { id: `shopping:${list.id}:${item.id}`, ref: { kind: "shopping", itemId: item.id, listId: list.id } },
      sourceId: item.id, title: item.title, icon: "i-cart",
      sub: stockout ? /* @copy-text home.stockout.queued */ `تمام شده · در فهرست ${list.title}` : list.title,
    });
    for (const item of needs.missing) shopping.push({
      item: { id: `inventory:${item.id}`, ref: { kind: "inventory", inventoryId: item.id } },
      sourceId: item.id, title: item.title, icon: "i-cart", sub: "تمام شده · افزودن به خرید",
    });
  }
  const week = overview.week.map(item => homeRow(item, data, todayIso, resolve)).filter((row): row is HomeRow => row !== null);
  const count = overview.overdue.length + overview.today.length + overview.upcoming.length + review.length + shopping.length + week.length;
  const failures: { name: string; retry: () => void }[] = [];
  const pending: string[] = [];
  const state = summary.onlineSummaryState;
  if (!offline) {
    const labels = { bills: "قبض‌ها", calendar: "تقویم", budgets: "بودجه‌ها", transactions: "تراکنش‌ها", shopping: "خرید", inventory: "انبار", tasks: "کارها" };
    for (const key of Object.keys(labels) as (keyof typeof labels)[]) {
      if (sources[key] === "error") failures.push({ name: labels[key], retry: () => void retrySource(key) });
      if (sources[key] === "loading") pending.push(labels[key]);
    }
    const extra = { equipment: "وسایل", vehicles: "خودروها", goals: "هدف‌ها", activities: "برنامه‌های خانواده" };
    for (const key of Object.keys(extra) as (keyof typeof extra)[]) {
      if (state?.failedSources.includes(key)) failures.push({ name: extra[key], retry: () => void summary.retrySource?.(key) });
      if (state?.pendingSources?.includes(key)) pending.push(extra[key]);
    }
    if (sms.loading) pending.push("پیامک‌ها");
    else if (sms.loadError) failures.push({ name: "پیامک‌ها", retry: () => void sms.load() });
  }
  const waiting = loading || pending.length > 0;
  return (
    <section className="hub-overview" aria-labelledby="home-overview-title" aria-busy={waiting}>
      <div className="hub-overview-head">
        <div>
          <h2 id="home-overview-title" tabIndex={-1}>نیاز به رسیدگی</h2>
          <p>{formatLong(isoToJalali(todayIso))}</p>
        </div>
        <Icon name="i-clock" size={24} />
      </div>
      {offline ? <p className="hub-overview-status">آفلاین هستید. فقط کارها، خرید و انبار ذخیره‌شده روی این دستگاه را می‌بینید.</p> : null}
      {pending.length > 0 && <p className="hub-overview-status" role="status">در حال دریافت {pending.join("، ")}…</p>}
      {failures.map(({ name, retry }) => <div key={name} className="hub-overview-status" role="status">
        <span>اطلاعات {name} دریافت نشد.</span>
        <button type="button" className="hub-overview-more" onClick={retry} aria-label={`تلاش دوباره برای ${name}`}>تلاش دوباره</button>
      </div>)}
      {!waiting && !failures.length && incomplete && !offline ? (
        <div className="hub-overview-status" role="status">
          <span>بخشی از اطلاعات دریافت نشد.</span>
          <button type="button" className="hub-overview-more" onClick={onRetry}>تلاش دوباره</button>
        </div>
      ) : null}
      {groups.map((group) => {
        const rows = group.items.map((item) => homeRow(item, data, todayIso, resolve)).filter((row): row is HomeRow => row !== null);
        return rows.length ? <HomeGroup key={group.id} id={group.id} title={group.title} rows={rows} onOpen={onOpen} /> : null;
      })}
      {review.length > 0 && <HomeGroup id="review" title="بررسی مالی" rows={review} onOpen={onOpen} />}
      {shopping.length > 0 && <HomeGroup id="shopping" title="خرید و انبار" rows={shopping} onOpen={onOpen} />}
      {week.length > 0 && <details className="hub-week">
        <summary>هفت روز آینده <span>از پس‌فردا · {toFa(week.length)} مورد</span></summary>
        <HomeGroup id="week" title="موعدهای پیش رو" rows={week} onOpen={onOpen} />
      </details>}
      {!count && !waiting && !incomplete && !offline && !failures.length &&
        <p className="hub-overview-empty">موردی برای رسیدگی ندارید.</p>}
    </section>
  );
}

function HomeGroup({ id, title, rows, onOpen }: {
  id: string; title: string; rows: HomeRow[]; onOpen: (ref: HomeTarget) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const visible = expanded ? rows : rows.slice(0, 3);
  return (
    <section className={`hub-overview-group is-${id}`} data-home-group={id} aria-label={title}>
      <div className="hub-overview-group-head">
        <h3>{title}</h3><span>{toFa(rows.length)} مورد</span>
      </div>
      <ul className="hub-overview-list">
        {visible.map(({ item, title: rowTitle, sub, icon, sourceId }) => (
          <li key={item.id}>
            <button type="button" className="hub-overview-row" data-home-item-id={item.id}
              data-home-ref-kind={item.ref.kind} data-home-ref-id={sourceId} onClick={() => onOpen(item.ref)}>
              <span className="hub-overview-icon" aria-hidden="true"><Icon name={icon} size={20} /></span>
              <span className="hub-overview-text"><b>{rowTitle}</b><span>{sub}</span></span>
              <Icon name="i-arrow-l" size={16} />
            </button>
          </li>
        ))}
      </ul>
      {rows.length > 3 ? <button type="button" className="hub-overview-more" aria-expanded={expanded}
        onClick={() => setExpanded((value) => !value)}>
        {expanded ? "نمایش کمتر" : `نمایش همهٔ ${toFa(rows.length)} مورد`}
      </button> : null}
    </section>
  );
}
