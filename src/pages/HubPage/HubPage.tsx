import { AppPage } from "@/shared/ui/AppPage";
import { CurrencyUnit } from "@/shared/ui/CurrencyUnit";
import type { ReactNode } from "react";
/* خانه: جای‌نگهدار ساخت‌یافته برای خلاصه‌های آینده؛ بخش‌ها در صفحهٔ جدا.
   دادهٔ آنلاین از snapshot مجاز همان نشست می‌آید؛ دادهٔ آفلاین محدود است. */

import { useMemo, useRef, useState } from "react";
import { useApp } from "@/app/providers/AppProvider";
import { Icon } from "@/shared/ui";
import { toFa } from "@/shared/lib/digits";
import { formatAmount, formatSignedAmount } from "@/shared/lib/format";
import { toDisplay } from "@/shared/lib/currency";
import { txsInJalaliMonth } from "@/domain/transaction/transaction.rules";
import { monthTotals } from "@/domain/report/report.rules";
import { findDollar, shownPrice } from "@/domain/market/market.rules";
import { totalPending } from "@/domain/shopping/shopping.rules";
import { useMarket } from "@/features/market";
import { cmp, isoToJalali, jalaliToIso } from "@/shared/lib/jalali";
import type { NotificationsModel } from "@/features/notifications/model/useNotificationsModel";
import { useOnline } from "@/shared/lib/useOnline";
import type { Route } from "@/app/router";
import { SOON_MODULES, type HubModule } from "./modules";
import { HomeModules } from "./HomeModules";
import type { useHomePreferences } from "./useHomePreferences";
import type { HomeGroupId } from "@/domain/home/homePreferences.types";
import { useHomeToday } from "./useHomeToday";
import { HOME_GROUPS } from "@/domain/home/homePreferences.rules";
import { GROUP_THEMES, sectionThemeForRoute } from "@/shared/ui/sectionThemes";
import "./HubPage.css";
import { addMoney } from "@/shared/lib/money";
import { useWalletBalances } from "@/features/accounts/model/useWalletBalances";

type JoinGuide = { canShop: boolean; canViewTasks: boolean; dismiss: () => void; open: (route: "shopping" | "tasks") => void };
const joinGuideRoutes = { shopping: "shopping", tasks: "tasks" } as const;

export function HubPage({
  group, homePreferences, notificationCount,
  joinGuide,
  onNav,
  summary,
  view = "dashboard",
}: {
  onNav: (r: Route) => void;
  summary: Pick<NotificationsModel, "documents" | "equipment" | "vehicles" | "goals" | "activities" | "onlineSummaryState" | "retrySource">;
  view?: "dashboard" | "sections";
  group?: HomeGroupId;
  homePreferences: ReturnType<typeof useHomePreferences>;
  notificationCount: number;
  joinGuide?: JoinGuide;
}) {
  const { member, family, members } = useApp();
  const sectionTheme = sectionThemeForRoute(view === "sections" ? "sections" : "hub", group);
  const title = sectionTheme.title;
  const subtitle = view === "sections"
    ? group ? null : "همهٔ بخش‌های خانه"
    : `${family?.name ? `${family.name} · ` : ""}${members.length ? `${toFa(members.length)} عضو` : "خانه‌ی شما"}${member ? ` · ${member.name}` : ""}`;
  const initial = (member?.name ?? "؟").trim().charAt(0);

  return (
    <AppPage showBack={false} className={`page active hub-page${view === "sections" ? " home-sections-page" : ""}`}>
      <header className="hub-head">
        <div className="hub-id">
          <h1>{title}</h1>
          {subtitle ? <p>{subtitle}</p> : null}
        </div>
        <div className="hub-head-actions">
          <button type="button" className="hub-bell" onClick={() => onNav("notifications")}
            aria-label={notificationCount ? `اعلان‌ها، ${toFa(notificationCount)} خوانده‌نشده` : "اعلان‌ها"}>
            <Icon name="i-bell" size={22} />
            {notificationCount > 0 && <span className="hub-bell-dot">{toFa(notificationCount)}</span>}
          </button>
          <button
            type="button"
            className="hub-avatar"
            aria-label="پروفایل و تنظیمات"
            title="پروفایل و تنظیمات"
            onClick={() => onNav("settings")}
          >
            <ProfileAvatar key={`${member?.id}:${member?.avatarUrl ?? ""}`} url={member?.avatarUrl} initial={initial} />
          </button>
        </div>
      </header>

      {view === "dashboard"
        ? <HomePlaceholder guide={joinGuide} />
        : <SectionsView group={group} homePreferences={homePreferences} onNav={onNav} summary={summary} />}
    </AppPage>
  );
}

/* خانه فعلاً خالی است ولی ساختارش آماده است: جای هر ویجت خلاصهٔ بخش
   از الان مشخص است و بعداً فقط محتوای همان شکاف‌ها پر می‌شود. */
function HomePlaceholder({ guide }: { guide?: JoinGuide }) {
  const slotsTitle = useRef<HTMLHeadingElement>(null);
  return <div className="home-placeholder" data-home-placeholder>
    {guide ? <section className="home-placeholder-intro join-guide" aria-labelledby="join-guide-title">
      <h2 id="join-guide-title">به خانواده خوش آمدی!</h2>
      <p>برای شروع، یکی از کارهای زیر را انتخاب کن.</p>
      {guide.canShop && <button type="button" className="join-choice tone-lime" onClick={() => guide.open(joinGuideRoutes.shopping)}>
        <span className="hub-tile-ic" aria-hidden="true"><Icon name="i-cart" size={22} /></span>
        <strong>لیست خرید خانواده</strong>
        <span>چیزی را که خانه لازم دارد به لیست اضافه کن.</span>
      </button>}
      {guide.canViewTasks && <button type="button" className="join-choice tone-emerald" onClick={() => guide.open(joinGuideRoutes.tasks)}>
        <span className="hub-tile-ic" aria-hidden="true"><Icon name="i-check" size={22} /></span>
        <strong>کارهای خانه</strong>
        <span>ببین چه کارهایی به عهدهٔ توست.</span>
      </button>}
      <button type="button" className="join-skip" onClick={() => {
        guide.dismiss();
        slotsTitle.current?.focus({ preventScroll: true });
      }}>فعلاً رد می‌کنم</button>
    </section> : <section className="home-placeholder-intro" aria-labelledby="home-placeholder-title">
      <span className="home-placeholder-icon" aria-hidden="true"><Icon name="i-home" size={30} /></span>
      <h2 id="home-placeholder-title">خانه‌یار</h2>
      <p>این‌جا جای خلاصهٔ بخش‌های خانه است؛ به‌زودی کارت‌های مالی، روزمره، وسایل و خانواده این‌جا نمایش داده می‌شوند.</p>
    </section>}
    <section className="home-widget-slots" data-home-widget-slots aria-labelledby="home-widget-slots-title">
      <h2 ref={slotsTitle} tabIndex={-1} id="home-widget-slots-title" className="home-widget-slots-title">جای خلاصه‌های هر بخش</h2>
      <div className="home-widget-slot-grid">
        {HOME_GROUPS.map(({ id }) => {
          const theme = GROUP_THEMES[id];
          return <div key={id} className={`home-widget-slot tone-${theme.tone}`} data-home-widget-slot={id}>
            <span className="hub-tile-ic" aria-hidden="true"><Icon name={theme.icon} size={18} /></span>
            <b>{theme.title}</b>
            <span className="home-widget-slot-note">به‌زودی</span>
          </div>;
        })}
      </div>
    </section>
  </div>;
}

function SectionsView({ group, homePreferences, onNav, summary }: {
  group?: HomeGroupId;
  homePreferences: ReturnType<typeof useHomePreferences>;
  onNav: (r: Route) => void;
  summary: Pick<NotificationsModel, "documents" | "equipment" | "vehicles" | "goals" | "activities" | "onlineSummaryState" | "retrySource">;
}) {
  const {
    member,
    family,
    txs,
    accounts,
    budgets,
    cur,
    bills,
    events,
    shoppingLists,
    inventory,
    tasks,
    shoppingSync,
    offlineSession,
    disabledFeatures = [],
  } = useApp();
  const online = useOnline();
  const restricted = !online || shoppingSync.offline || offlineSession;
  const walletBalances = useWalletBalances(accounts, !restricted);
  const { todayJ } = useHomeToday();
  const summaryLoading = !restricted && Boolean(summary.onlineSummaryState?.loading);

  /* قیمت لحظه‌ای دلار برای زیرنویس کاشی بازار — با صفحه‌ی بازار کش مشترک دارد */
  const market = useMarket();
  const usd = market.data ? findDollar(market.data.currency) : null;

  /* ارقام زنده‌ی همین ماه — یک‌بار حساب می‌شوند و بین زیرنویس‌ها و بنرها مشترک‌اند */
  const stats = useMemo(() => {
    const now = todayJ;
    const [jy, jm] = now;
    const monthTxs = txsInJalaliMonth(txs, jy, jm);
    const totals = monthTotals(monthTxs);
    const unpaid = bills.filter((b) => b.state === "unpaid");
    /* نزدیک‌ترین رویداد معتبر؛ برنامهٔ انجام‌شده یا لغوشده در خلاصه نمی‌آید. */
    const nextEv = events.filter((e) => (e.kind !== "activity" || e.activityStatus === "planned")
      && cmp(isoToJalali(e.date), now) >= 0).sort((a, b) => a.date.localeCompare(b.date))[0];
    /* فاصله را روی تاریخِ **میلادی** حساب می‌کنیم چون `FamilyEvent.date`
       همان است و تفریقِ روزِ میلادی بی‌دردسر است؛ تبدیل به جلالی فقط برای
       مقایسهٔ «گذشته یا آینده» لازم بود. */
    const nextEventDays = nextEv
      ? Math.round(
          (Date.parse(nextEv.date) - Date.parse(jalaliToIso(now))) / 86400000,
        )
      : 0;

    return {
      monthCount: monthTxs.length,
      monthExpense: totals.expense,
      unpaidBills: unpaid.length,
      unpaidTotal: addMoney(...unpaid.map(bill => bill.amount)),
      nextEvent: nextEv?.title ?? null,
      nextEventDays,
      /* §۱.۸ — اقلامِ نخریده در همهٔ لیست‌ها، و اقلامِ زیرِ آستانهٔ انبار */
      shoppingPending: totalPending(shoppingLists),
      shoppingLists: shoppingLists.length,
      stockCount: inventory.length,
    };
  }, [txs, accounts, budgets, bills, events, shoppingLists, inventory, todayJ, member?.id]);

  const money = (n: string | number) => <>{formatSignedAmount(toDisplay(n, cur))} <CurrencyUnit /></>;

  /* زیرنویس زنده‌ی هر کاشی فعال */
  const liveSub: Record<string, ReactNode> = {
    finance: <>خرج این ماه {money(stats.monthExpense)}</>,
    transactions: stats.monthCount
      ? `${toFa(stats.monthCount)} تراکنش در این ماه`
      : "هنوز تراکنشی ثبت نشده",
    accounts: accounts.length
      ? walletBalances.summary.status === "ready" ? <>{toFa(accounts.length)} حساب · {money(walletBalances.summary.balance)}</>
        : walletBalances.summary.status === "error" ? "موجودی حساب‌ها دریافت نشد" : "در حال دریافت موجودی حساب‌ها…"
      : "حساب یا کارت اضافه کن",
    budgets: budgets.length
      ? `${toFa(budgets.length)} بودجه‌ی فعال`
      : "هنوز بودجه‌ای نداری",
    market: usd
      ? <>دلار {formatAmount(shownPrice(usd.price, usd.unit, 0, cur).price)} <CurrencyUnit /></>
      : market.loading
        ? "در حال دریافت قیمت‌ها…"
        : "قیمت‌ها موقتاً در دسترس نیست",
    /* §۱.۹ — زیرنویسِ واقعی، نه تزئینی: اگر بدهی هست مبلغش را می‌گوید.
       همان قاعدهٔ بقیهٔ کاشی‌ها. */
    bills: stats.unpaidBills
      ? <>{toFa(stats.unpaidBills)} قبض · {money(stats.unpaidTotal)}</>
      : "قبض پرداخت‌نشده‌ای نداری",
    /* §۱.۱۰ — نزدیک‌ترین رویداد، نه شمارشِ خشک: «۳ رویداد» چیزی نمی‌گوید،
       «تولد نسیم ۵ روز دیگر» می‌گوید. */
    calendar: stats.nextEvent
      ? stats.nextEventDays === 0
        ? `${stats.nextEvent} — امروز`
        : `${stats.nextEvent} — ${toFa(stats.nextEventDays)} روز دیگر`
      : "رویداد نزدیکی نداری",
    /* §۱.۸ — کارِ باقی‌مانده، نه شمارشِ لیست‌ها: «۲ لیست» چیزی نمی‌گوید،
       «۷ قلم مانده» می‌گوید. */
    shopping: stats.shoppingPending
      ? `${toFa(stats.shoppingPending)} قلم مانده`
      : stats.shoppingLists
        ? "لیست‌ها خالی‌اند"
        : "اولین لیست را بساز",
    inventory: stats.stockCount
      ? `${toFa(stats.stockCount)} قلم در انبار`
      : "انبار خانه را بچین",
    reports: "نمودار و گزارش ماهانه",
    chores: tasks.some((task) => !task.completed)
      ? `${toFa(tasks.filter((task) => !task.completed).length)} کار مانده`
      : "کاری برای انجام‌دادن نمانده",
    docs: summary.documents.length ? `${toFa(summary.documents.length)} سند در دسترس` : "ثبت و مدیریت اسناد خانه",
    equipment: summary.equipment.length ? `${toFa(summary.equipment.length)} وسیلهٔ ثبت‌شده` : "ثبت وسیله و موعد سرویس",
    vehicles: summary.vehicles.length ? `${toFa(summary.vehicles.length)} خودروی ثبت‌شده` : "ثبت خودرو و موعد سرویس",
    goals: summary.goals.length ? `${toFa(summary.goals.filter((row) => row.ownerId === member?.id && row.status === "active").length)} هدف و آرزوی فعال من` : "هدف‌ها و آرزوهای شخصی من",
    activities: summary.activities.length ? `${toFa(summary.activities.filter((row) => row.status === "planned").length)} برنامهٔ پیش رو` : "ثبت برنامهٔ خانوادگی",
  };
  const subtitle = (module: HubModule): ReactNode => {
    if (restricted && !["chores", "shopping", "inventory"].includes(module.id)) return "نیاز به اتصال اینترنت";
    const source = module.id === "docs" ? "documents"
      : module.id === "finance" || module.id === "reports" ? "transactions" : module.id;
    if (disabledFeatures.includes(source) || summary.onlineSummaryState?.disabledSources?.some(item => item === source)) return "موقتاً توسط مدیر سامانه غیرفعال است";
    if (["documents", "equipment", "vehicles", "goals", "activities"].includes(source)) {
      if (summaryLoading) return "در حال دریافت اطلاعات…";
      if (summary.onlineSummaryState?.failedSources.some((failed) => failed === source)) return "اطلاعات این بخش دریافت نشد";
    }
    return liveSub[module.id] ?? module.sub;
  };

  return <>
    <HomeModules key={`${family?.id}:${member?.id}`} group={group} preferences={homePreferences.preferences}
      subtitle={subtitle} onNav={onNav}
      saving={homePreferences.saving} pending={homePreferences.pending} conflict={homePreferences.conflict}
      error={homePreferences.error} restricted={restricted} onRetry={homePreferences.retry} />

    {SOON_MODULES.length ? <><h2 className="hub-section">
      به‌زودی
      <span className="hub-section-note">در حال ساخت</span>
    </h2>
    <div className="hub-grid">
      {SOON_MODULES.map((m) => (
        <Tile key={m.id} m={m} soon />
      ))}
    </div></> : null}
  </>;
}

function ProfileAvatar({ url, initial }: { url?: string | null; initial: string }) {
  const [failed, setFailed] = useState(false);
  return url && !failed
    ? <img src={url} alt="" onError={() => setFailed(true)} />
    : <span aria-hidden="true">{initial}</span>;
}

function Tile({
  m,
  soon,
}: {
  m: HubModule;
  soon?: boolean;
}) {
  if (soon || !m.route) {
    return (
      <div className="hub-tile is-soon" aria-disabled="true">
        <div className="hub-tile-top">
          <b className="hub-tile-title">{m.title}</b>
          {m.icon ? <span className="hub-tile-ic" aria-hidden="true">
            <Icon name={m.icon} size={22} />
          </span> : null}
        </div>
        <span className="hub-soon-badge">به‌زودی</span>
      </div>
    );
  }
  return null;
}
