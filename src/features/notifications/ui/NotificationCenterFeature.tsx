import { AppPage } from "@/shared/ui/AppPage";
import { CurrencyUnit } from "@/shared/ui/CurrencyUnit";
import { CourtyardLoader, CourtyardMark } from "@/shared/ui/CourtyardLoader";
import { recurringTemplate } from "@/domain/transaction/recurring.rules";
/* §۷ — مرکزِ اعلان (زنگ + فهرست).

   ── متن کجا ساخته می‌شود و چرا این‌جا ──
   `deriveNotifications` عمداً هیچ رشتهٔ آماده‌ای نمی‌دهد (دلیلش در
   notification.types.ts): قالب‌بندیِ مبلغ به واحدِ پولِ عضو وابسته است و §۷.۵
   هم می‌گوید اعلان نباید دادهٔ غیرمجاز را *در خودش* جا دهد. پس برچسب‌ها
   این‌جا از `ref` و دادهٔ از‌قبل‌بارگذاری‌شده ساخته می‌شوند.

   ── هر مورد باید جایی برود ──
   سررسید → فرمِ تراکنش برای همان رخداد · درخواستِ عضویت → همان زیرصفحهٔ
   تنظیمات (نه فهرستِ تنظیمات) · رویداد → روز همان رویداد در تقویم.
   اعلانی که جایی نمی‌برد، فقط نگرانی تولید می‌کند. */

import { useMemo, useRef, useState, type ReactNode } from "react";
import { useApp } from "@/app/providers/AppProvider";
import { Icon } from "@/shared/ui";
import { buildCategoryResolver } from "@/domain/category/resolve";
import type { AppNotification, NotificationDomain } from "@/domain/notification/notification.types";
import { notificationOpeningKey } from "@/domain/notification/notification.opening";
import type { JoinRequest } from "@/domain/family/family.types";
import type { Transaction } from "@/domain/transaction/transaction.types";
import type { FamilyEvent } from "@/domain/event/event.types";
import type { Bill } from "@/domain/bill/bill.types";
import { BILL_KINDS } from "@/domain/bill/bill.types";
import { formatLong, isoToJalali } from "@/shared/lib/jalali";
import { formatAmount } from "@/shared/lib/format";
import { toDisplay } from "@/shared/lib/currency";
import { toFa } from "@/shared/lib/digits";
import type { TxFormModel } from "@/features/transaction-form";
import type { NotificationsModel } from "../model/useNotificationsModel";
import "./NotificationsPage.css";
import { StatusBadge } from "@/shared/ui/Surface";
import { orderNotificationCards } from "./notificationPresentation";
import { SUMMARY_FAILURE_LABELS, SUMMARY_SOURCE_LABELS } from "../model/summaryFailures";

/* آیکونِ هر دامنه — همان مجموعهٔ اسپریتِ index.html */
const DOMAIN_ICON: Partial<Record<NotificationDomain, string>> = {
  recurring: "i-repeat",
  bills: "i-bill",
  event: "i-gift",
  membership: "i-users",
  tasks: "i-check",
  documents: "i-briefcase",
  equipment: "i-grid4",
  vehicles: "i-car",
  goals: "i-heart",
  activities: "i-gift",
};

const NOTIFICATION_LABELS: Record<NotificationDomain, string> = {
  recurring: "تراکنش دوره‌ای", bills: "قبض", event: "تقویم", membership: "عضویت",
  tasks: "کار خانه", documents: "سند", equipment: "وسیلهٔ خانه", vehicles: "خودرو",
  goals: "هدف و آرزو", activities: "برنامهٔ خانواده",
};

export function NotificationCenterFeature({
  m,
  form,
  joinRequests,
  onOpenJoinRequests,
  onOpenBills,
  onOpenTasks,
  onOpenDocuments,
  onOpenEquipment,
  onOpenVehicles,
  onOpenGoal,
  onOpenActivity,
  onOpenCalendar,
}: {
  m: NotificationsModel;
  form: TxFormModel;
  joinRequests: JoinRequest[];
  onOpenJoinRequests: () => void;
  onOpenBills: () => void;
  onOpenInventory: () => void;
  onOpenTasks: () => void;
  onOpenDocuments: () => void;
  onOpenEquipment: (equipmentId: string) => void;
  onOpenVehicles: (vehicleId: string) => void;
  onOpenGoal?: (goalId: string) => void;
  onOpenActivity?: (activityId: string) => void;
  onOpenCalendar?: (dateIso: string) => void;
}) {
  const { txs, events, cur, customCategories, bills, tasks, member, homeDataStatus, refreshData, disabledFeatures = [] } = useApp();
  const refreshingRef = useRef(false);
  const [refreshing, setRefreshing] = useState(false);

  const resolve = useMemo(
    () => buildCategoryResolver(customCategories),
    [customCategories],
  );

  /* نگاشتِ شناسه→موجودیت یک‌بار ساخته می‌شود، نه find در هر ردیف.
     فهرست کوچک است، ولی این‌طور هزینه‌اش خطی می‌ماند نه درجه‌دو. */
  const txById = useMemo(() => {
    const map = new Map<string, Transaction>();
    for (const t of txs) map.set(t.id, t);
    return map;
  }, [txs]);

  const eventById = useMemo(() => {
    const map = new Map<string, FamilyEvent>();
    for (const e of events) map.set(e.id, e);
    return map;
  }, [events]);

  const billById = useMemo(() => {
    const map = new Map<string, Bill>();
    for (const b of bills) map.set(b.id, b);
    return map;
  }, [bills]);

  const requestById = useMemo(() => {
    const map = new Map<string, JoinRequest>();
    for (const r of joinRequests) map.set(r.id, r);
    return map;
  }, [joinRequests]);

  function label(n: AppNotification): { title: string; sub: ReactNode } | null {
    if (n.ref.kind === "activities") {
      const activityId = n.ref.activityId;
      const item = m.activities.find((row) => row.id === activityId);
      if (!item || item.status !== "planned" || !item.reminderEnabled) return null;
      return { title: item.title, sub: `برنامهٔ خانوادگی · ${formatLong(isoToJalali(item.date))}` };
    }
    if (n.ref.kind === "goals") {
      const goalId = n.ref.goalId;
      const item = m.goals.find((row) => row.id === goalId && row.ownerId === member?.id);
      if (!item || item.status !== "active" || !item.targetDate || !item.reminderEnabled) return null;
      return {
        title: item.title,
        sub: `${item.kind === "wish" ? "موعد آرزو" : "موعد هدف"} · ${formatLong(isoToJalali(item.targetDate))}`,
      };
    }
    if (n.ref.kind === "vehicles") {
      const { vehicleId, reason } = n.ref;
      const item = m.vehicles.find((row) => row.id === vehicleId);
      if (!item) return null;
      if (reason === "service") {
        if (!item.serviceReminderEnabled) return null;
        const schedule = [
          n.dateIso && item.serviceDueDate ? formatLong(isoToJalali(item.serviceDueDate)) : null,
          item.serviceDueOdometer !== null
            ? `${toFa(item.serviceDueOdometer.toLocaleString("en-US"))} کیلومتر` : null,
        ].filter(Boolean);
        if (!schedule.length) return null;
        return { title: item.title, sub: `موعد سرویس · ${schedule.join(" · ")}` };
      }
      const date = reason === "insurance" ? item.insuranceUntil : item.inspectionUntil;
      if (!date) return null;
      return {
        title: item.title,
        sub: `${reason === "insurance" ? "پایان بیمه" : "پایان معاینهٔ فنی"} ${formatLong(isoToJalali(date))}`,
      };
    }
    if (n.ref.kind === "equipment") {
      const { equipmentId, reason } = n.ref;
      const item = m.equipment.find((row) => row.id === equipmentId);
      const date = reason === "service"
        ? item?.serviceReminderEnabled ? item.serviceDueDate : null
        : item?.warrantyUntil;
      if (!item || !date) return null;
      return {
        title: item.title,
        sub: `${reason === "service" ? "موعد سرویس" : "پایان گارانتی"} ${formatLong(isoToJalali(date))}`,
      };
    }
    if (n.ref.kind === "documents") {
      const documentId = n.ref.documentId;
      const document = m.documents.find((row) => row.id === documentId);
      if (!document?.expiryDate || !document.reminderEnabled) return null;
      const access = document.visibility === "private" ? "خصوصی" : "مشترک خانواده";
      return {
        title: document.title,
        sub: `${access} · پایان اعتبار ${formatLong(isoToJalali(document.expiryDate))}`,
      };
    }
    if (n.ref.kind === "tasks") {
      const taskId = n.ref.taskId;
      const task = tasks.find((row) => row.id === taskId);
      if (!task || task.completed) return null;
      return {
        title: task.title,
        sub: task.dueDate
          ? `مسئول این کار هستید · ${formatLong(isoToJalali(task.dueDate))}`
          : "مسئول این کار هستید · بدون موعد",
      };
    }
    if (n.ref.kind === "recurring") {
      const original = txById.get(n.ref.txId);
      const tx = original ? recurringTemplate(original) : undefined;
      /* اگر تراکنش بینِ مشتق‌سازی و رندر حذف شده باشد، ردیف حذف می‌شود نه
         اینکه با «نامشخص» نمایش داده شود — اعلانِ بی‌مرجع بی‌معناست. */
      if (!tx) return null;
      const cat = resolve(tx.category);
      const when = formatLong(isoToJalali(n.ref.dueIso));
      return {
        title: tx.note?.trim() || cat.name,
        sub: <>{when} · {formatAmount(toDisplay(tx.amount, cur))} <CurrencyUnit /></>,
      };
    }
    if (n.ref.kind === "event") {
      const ev = eventById.get(n.ref.eventId);
      if (!ev || ev.kind === "activity" || ev.date !== n.ref.dateIso) return null;
      return {
        title: ev.title,
        sub: formatLong(isoToJalali(n.ref.dateIso)),
      };
    }
    if (n.ref.kind === "bills") {
      const bill = billById.get(n.ref.billId);
      if (!bill) return null;
      const kind = BILL_KINDS.find((k) => k.value === bill.kind);
      const when = formatLong(isoToJalali(n.ref.dueIso));
      /* نامِ نوع هم می‌آید چون عنوانِ کاربر می‌تواند «قبضِ خانه» باشد و از
         آن معلوم نشود برق است یا گاز. */
      return {
        title: bill.title,
        sub: <>{kind?.label ?? "قبض"} · {when} · {formatAmount(
          toDisplay(bill.amount, cur),
        )} <CurrencyUnit /></>,
      };
    }
    const req = requestById.get(n.ref.requestId);
    if (!req) return null;
    /* نام می‌تواند null باشد (ردیفِ عضو حذف شده و JOIN خالی برگشته) —
       یادداشتِ همین نکته در family.types.ts هست و با `!` ردش نمی‌کنیم. */
    const who = req.memberName?.trim() || req.phone || "متقاضی ناشناس";
    const via = req.via === "code" ? "با کد خانواده" : "با لینک دعوت";
    return { title: `${who} می‌خواهد عضو شود`, sub: via };
  }

  function act(n: AppNotification) {
    const ref = n.ref;
    const action = (() => {
      if (ref.kind === "event") {
        const event = eventById.get(ref.eventId);
        return event && event.kind !== "activity" && event.date === ref.dateIso && onOpenCalendar
          ? () => onOpenCalendar(event.date) : null;
      }
      if (ref.kind === "activities") return onOpenActivity && m.activities.some(row => row.id === ref.activityId)
        ? () => onOpenActivity(ref.activityId) : null;
      if (ref.kind === "goals") return onOpenGoal && m.goals.some(row => row.id === ref.goalId && row.ownerId === member?.id)
        ? () => onOpenGoal(ref.goalId) : null;
      if (ref.kind === "vehicles") return () => onOpenVehicles(ref.vehicleId);
      if (ref.kind === "equipment") return () => onOpenEquipment(ref.equipmentId);
      if (ref.kind === "documents") return onOpenDocuments;
      if (ref.kind === "tasks") return onOpenTasks;
      if (ref.kind === "membership") return onOpenJoinRequests;
      if (ref.kind === "bills") return onOpenBills;
      const tx = txById.get(ref.txId);
      return tx ? () => form.openForOccurrence(tx, ref.dueIso) : null;
    })();
    if (!action) return;
    void m.markOpened(n);
    m.setOpen(false);
    action();
  }

  const displayedItems = m.list.flatMap(n => {
    const text = label(n);
    return text ? [{ n, text }] : [];
  });
  const cards = orderNotificationCards(displayedItems, ({ n }) => m.opened.has(notificationOpeningKey(n)));
  const unopenedCount = cards.filter(card => !card.isOpened).length;
  const incomplete = Boolean(m.onlineSummaryState?.failedSources.length || homeDataStatus?.incomplete);
  const loading = Boolean(refreshing || m.onlineSummaryState?.loading || homeDataStatus?.loading);
  async function refreshAll() {
    if (!m.canRefresh || loading || refreshingRef.current) return;
    refreshingRef.current = true;
    setRefreshing(true);
    try { await Promise.allSettled([m.reload(), refreshData({ silent: true })]); }
    finally { refreshingRef.current = false; setRefreshing(false); }
  }
  return <AppPage className="page active notifications-page" pullToRefresh={{ enabled: m.canRefresh && !loading, onRefresh: refreshAll }}>
    <header className="app-header"><div className="header-title"><h1>اعلان‌ها</h1>
      </div>
    </header>
    <div className="notifications-content">
      <div className="notifications-refresh-row" data-pull-refresh-indicator>
        <button type="button" className="notifications-refresh-action" data-pull-refresh-visual disabled={!m.canRefresh || loading}
          aria-busy={refreshing} onClick={() => void refreshAll()}>
          <span className="notifications-refresh-icon" data-pull-refresh-icon aria-hidden="true">
            <CourtyardMark />
          </span>
          <span className="notifications-refresh-copy"><span className="notifications-refresh-label">تازه‌سازی…</span>
            <span className="notifications-refresh-meter" aria-hidden="true"><span data-pull-refresh-progress /></span>
          </span>
        </button>
      </div>
      {displayedItems.length ? <div className="notifications-overview" role="status">
        <span className="notifications-overview-icon" aria-hidden="true"><Icon name="i-bell" size={24} /></span>
        <div><b>{toFa(unopenedCount)} بازنشده</b><p>یادآوری‌های بازنشده، پیش از موارد دیده‌شده</p></div>
        <StatusBadge>{toFa(displayedItems.length)} یادآوری</StatusBadge>
      </div> : null}
      <p className="notifications-note">یادآوری‌های تاریخ‌دار فقط برای امروز و فردا نمایش داده می‌شوند.</p>
      {disabledFeatures.length || m.onlineSummaryState?.disabledSources?.length ? <p className="notifications-note notifications-disabled" role="status">
        بخش‌های غیرفعال‌شده توسط مدیر سامانه در یادآوری‌ها محاسبه نمی‌شوند؛ سایر بخش‌ها در دسترس‌اند.
      </p> : null}
      <CourtyardLoader loading={loading} failed={Boolean(incomplete)} />
      {loading ? <p role="status" className="section-hint">در حال دریافت اعلان‌ها…</p> : null}
      {incomplete ? <div className="notifications-error" role="alert">
        <span>بخشی از اطلاعات اعلان‌ها دریافت نشد.</span>
        <button type="button" className="link-btn" disabled={!m.canRefresh || loading}
          onClick={() => void refreshAll()}>تلاش دوباره</button>
        {m.onlineSummaryState?.failedSources.length ? <ul className="notifications-failures">
          {m.onlineSummaryState.failedSources.map(source => {
            const failure = m.onlineSummaryState?.failures?.find(row => row.source === source);
            return <li key={source}><b>{SUMMARY_SOURCE_LABELS[source]}</b><span>{SUMMARY_FAILURE_LABELS[failure?.reason ?? "unavailable"]}</span></li>;
          })}
        </ul> : <p>دریافت اطلاعات پایهٔ خانه کامل نشده است؛ از صفحهٔ خانه دوباره تلاش کنید.</p>}
      </div> : null}
      {!displayedItems.length && !loading && !incomplete ? <p className="notifications-empty">فعلاً یادآوری‌ای ندارید.</p> : null}
      <div className="notif-list">{cards.map(({ item: { n, text }, isOpened, emphasis }) => {
          const clickable = n.ref.kind === "event" ? Boolean(onOpenCalendar)
            : n.ref.kind === "activities" ? Boolean(onOpenActivity)
              : n.ref.kind === "goals" ? Boolean(onOpenGoal) : true;
           return <article key={n.id} data-notification-id={n.id} data-opened={isOpened}
             data-emphasis={emphasis} data-domain={n.domain}
            className={`notif-item sev-${n.severity}${isOpened ? "" : " is-unopened"}`}>
            <div role="button" tabIndex={clickable ? 0 : -1} className="notif-main" aria-disabled={!clickable} onClick={() => { if (clickable) act(n); }}
              onKeyDown={event => { if (clickable && event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); act(n); } }}>
              {DOMAIN_ICON[n.domain] ? <span className="notif-ic" aria-hidden="true"><Icon name={DOMAIN_ICON[n.domain]} size={18} /></span> : null}
              <span className="notif-txt">
                <span className="notif-heading"><b title={text.title}>{text.title}</b>
                  <StatusBadge tone="module" className="notif-domain">{NOTIFICATION_LABELS[n.domain]}</StatusBadge></span>
                <span className="notif-detail">{text.sub}</span>
              </span>
              {!isOpened ? <span className="notif-unopened" role="img" aria-label="بازنشده" /> : null}
              <Icon name="i-arrow-l" size={16} />
            </div>
            {n.dismissible ? <button type="button" className="notif-skip" disabled={m.busy === n.id}
              onClick={() => void m.dismiss(n)}>نادیده بگیر</button> : null}
          </article>;
        })}</div>
    </div>
  </AppPage>;
}
