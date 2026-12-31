/* ریشه اپ — ناوبری، لینک دعوت، تب‌بار، پیامک‌های pending */

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { referralFromSearch } from '@/domain/auth/referral';
import { useApp } from "./providers/AppProvider";
import { requestBack } from "@/shared/lib/backGuard";
import { useNavigation } from "./useNavigation";
import { AccessFeedback, FeatureContext, useFeatureAccess } from "./useFeatureAccess";
import { denial, visibleInMenu } from "@/shared/lib/featureGate";
import { quickDestination } from "@/widgets/quick-actions/addActions";
import { useMobileViewport } from "./useMobileViewport";
import type { QuickAddKind } from "@/widgets/quick-actions/FloatingNavigation";
import { PageActivityContext } from "@/shared/lib/pageActivity";
import { PageNavigationContext } from "@/shared/ui/AppPage";
import { ModuleTheme, ModuleToneContext } from "@/shared/ui/ModuleTheme";
import { sectionThemeForRoute, sectionThemeId } from "@/shared/ui/sectionThemes";
import { ACTIVE_MODULES } from "@/pages/HubPage/modules";
import { useHomePreferences } from "@/pages/HubPage/useHomePreferences";
import { JoinTour } from "@/pages/HubPage/JoinTour";
import { buildJoinTour } from "@/pages/HubPage/joinTourSteps";
import { homeModuleGroup } from "@/domain/home/homePreferences.rules";
import type { HomeGroupId } from "@/domain/home/homePreferences.types";
import { FloatingNavigation } from "@/widgets/quick-actions/FloatingNavigation";
import { useNativeSmsReader } from "./useNativeSmsReader";
import { useTheme } from "./providers/useTheme";
import { MAIN_ROUTES, type Route } from "./router";
import { recordUsageOpen } from "@/features/support/trackUsage";
import { PwaUpdateProvider, usePwaUpdateState } from "./pwaUpdate.tsx";
import { UpdateAvailableDialog } from "./UpdateAvailableDialog";
import { useUpdatePrompt } from "./useUpdatePrompt";
import {
  AuthFeature,
  InviteAcceptFeature,
  type AuthPrefill,
} from "@/features/auth";
import {
  OnboardingFeature,
  isIntroSeen,
  markIntroSeen,
  useApplyIntroDraft,
} from "@/features/onboarding";
import {
  TransactionFormFeature,
  useTxFormModel,
} from "@/features/transaction-form";
import { usePendingSmsModel } from "@/features/pending-sms/model/usePendingSmsModel";
import { SmsPage } from "@/pages/SmsPage/SmsPage";
import {
  InstallPromptFeature,
  useInstallPrompt,
} from "@/features/install-prompt";
import {
  NotificationCenterFeature,
  useNotificationsModel,
} from "@/features/notifications";
import { DashboardPage } from "@/pages/DashboardPage";
import { HubPage } from "@/pages/HubPage";
import { TransactionsPage } from "@/pages/TransactionsPage";
import { ReportsPage } from "@/pages/ReportsPage";
import { AccountsPage } from "@/pages/AccountsPage";
import { BudgetsPage } from "@/pages/BudgetsPage";
import { BillsPage } from "@/pages/BillsPage";
import { CalendarPage } from "@/pages/CalendarPage";
import { ShoppingPage } from "@/pages/ShoppingPage";
import { InventoryPage } from "@/pages/InventoryPage";
import { TasksPage } from "@/pages/TasksPage";
import { DocumentsPage } from "@/pages/DocumentsPage";
import type { NewDocumentDraft } from "@/pages/DocumentsPage/DocumentsPage";
import { MealsPage } from "@/pages/MealsPage";
import { EquipmentPage } from "@/pages/EquipmentPage";
import { VehiclesPage } from "@/pages/VehiclesPage";
import { GoalsPage } from "@/pages/GoalsPage";
import type { SavingsDraft } from "@/features/family-savings/FamilySavingsFeature";
import { ActivitiesPage } from "@/pages/ActivitiesPage";
import { ChildrenPage } from "@/pages/ChildrenPage";
import { PetsPage } from "@/pages/PetsPage";
import { MarketPage } from "@/pages/MarketPage";
import { SettingsPage, type SettingsSection } from "@/pages/SettingsPage";
import { OfflineBar } from "@/shared/ui";
import { CourtyardLoader } from "@/shared/ui/CourtyardLoader";
import { MaintenancePage } from "@/features/maintenance/ui/MaintenancePage";
import { isMaintenanceError } from "@/shared/lib/appError";
import { useToast } from "./providers/ToastProvider";
import { DevPanel, type DevOverride } from "./dev/DevPanel";
import { useOnline } from "@/shared/lib/useOnline";
import type { HomeTarget } from "@/domain/home/attention";
import { useHouseholdAssistant } from "@/features/household-assistant/model/useHouseholdAssistant";
import { HouseholdAssistant } from "@/features/household-assistant/ui/HouseholdAssistant";
import { ReleaseHistoryDialog } from "@/features/release-history/ReleaseHistory";
import { claimReleaseNotice } from "@/features/release-history/update-notice";
import { APP_VERSION } from "@/shared/config/version";
import releaseHistory from "virtual:release-history";

export function App() {
  return (
    <PwaUpdateProvider>
      <AppBody />
    </PwaUpdateProvider>
  );
}

function AppBody() {
  const keyboard = useMobileViewport();
  const [releaseHistoryOpen, setReleaseHistoryOpen] = useState(false);
  const [releaseUpdateOpen, setReleaseUpdateOpen] = useState(false);
  const { phase, useCases, member, refreshData, homeDataStatus, maintenance, refreshPublicConfig } = useApp();
  const [initialReadFinished, setInitialReadFinished] = useState(false);
  const navigation = useNavigation(member ? `${member.familyId}:${member.id}` : "anonymous");
  const { route, navigate: setRoute } = navigation;
  const [inviteToken, setInviteToken] = useState(() => new URLSearchParams(location.search).get("invite"));
  const hasInvite = inviteToken !== null;
  /* قیف آغازین — پیش از فرم ورود. فلگ «دستگاهی» است نه per-member،
     چون در این مرحله هنوز عضوی وجود ندارد. */
  const [introSeen, setIntroSeen] = useState(() => isIntroSeen());
  /* پاسخ‌های قیف که باید فرم ثبت‌نام را از پیش پر کنند */
  const [authPrefill, setAuthPrefill] = useState<AuthPrefill | undefined>(() => {
    const referralCode = hasInvite ? '' : referralFromSearch(location.search || location.hash.slice(1));
    return referralCode ? { mode: 'register', referralCode } : undefined;
  });
  useEffect(() => {
    const url = new URL(location.href);
    if (url.searchParams.has('ref') || url.hash.startsWith('#ref=')) {
      url.searchParams.delete('ref');
      if (url.hash.startsWith('#ref=')) url.hash = '';
      history.replaceState(history.state, '', url);
    }
  }, []);
  useEffect(() => {
    if (member && authPrefill?.referralCode) setAuthPrefill(undefined);
  }, [member, authPrefill]);
  /* دورزدن موقت جریان از پنل توسعه — فقط در dev معنا دارد */
  const [devOverride, setDevOverride] = useState<DevOverride>(null);
  useEffect(() => {
    if (import.meta.env.MODE !== "copy-workbench") return;
    const navigate = (event: Event) => {
      const detail = (event as CustomEvent<{ route?: Route; override?: DevOverride }>).detail;
      if (!detail) return;
      if (detail.route && MAIN_ROUTES.includes(detail.route)) setRoute(detail.route);
      if (detail.override === null || ["intro", "auth-login", "auth-register", "invite", "a2hs"].includes(detail.override ?? "")) {
        setDevOverride(detail.override ?? null);
      }
    };
    window.addEventListener("copy-workbench:navigate", navigate);
    window.dispatchEvent(new Event("copy-workbench:ready"));
    return () => { window.removeEventListener("copy-workbench:navigate", navigate); };
  }, [setRoute]);
  const [refreshKey, setRefreshKey] = useState(0);
  /* جستجوی ارسالی از هدر خانه → صفحه تراکنش‌ها */
  const [txSearch, setTxSearch] = useState("");
  /* سیگنال باز شدن فیلتر پیشرفته در صفحه تراکنش‌ها */
  const [filterSignal, setFilterSignal] = useState(0);
  useEffect(() => { setTxSearch(""); setFilterSignal(0); }, [member?.familyId, member?.id]);
  const { show } = useToast();
  const { updateReady, applyUpdate } = usePwaUpdateState();
  /* پنجرهٔ به‌روزرسانی در هر بار باز شدن برنامه دوباره نمایش داده می‌شود؛
     رد کردن کاربر فقط در همین نشست نگه داشته می‌شود. */
  const updatePrompt = useUpdatePrompt(updateReady);
  /* «خانه‌یار را به صفحه‌ی اصلی اضافه کن» — فقط گوشی، فقط مرورگر.
     همیشه صدا زده می‌شود (قاعده‌ی هوک‌ها)؛ خودش تصمیم می‌گیرد که
     visible باشد یا نه. */
  const install = useInstallPrompt();

  useTheme(member, useCases);

  /* واحد پول انتخاب‌شده در قیف آغازین را — به‌محض آماده‌شدن نشست —
     روی حساب تازه می‌نویسد و پیش‌نویس را پاک می‌کند (بی‌صدا). */
  useApplyIntroDraft();

  function leaveInvite() {
    const url = new URL(location.href);
    url.searchParams.delete("invite");
    history.replaceState(history.state, "", url);
    setInviteToken(null);
    install.skip();
    setIntroSeen(true);
    setAuthPrefill({ mode: "login" });
    if (devOverride === "invite") setDevOverride("auth-login");
  }

  /* بوم‌شدن داده پس از ورود */
  useEffect(() => {
    if (phase !== "ready") {
      setInitialReadFinished(false);
      return;
    }
    let current = true;
    void refreshData().then(() => setRefreshKey((k) => k + 1))
      .catch((error) => { if (!isMaintenanceError(error)) show((error as Error).message); })
      .finally(() => { if (current) setInitialReadFinished(true); });
    return () => { current = false; };
  }, [phase, refreshData]);

  useEffect(() => {
    if (phase !== "ready" || updateReady) return;
    try {
      if (claimReleaseNotice(APP_VERSION, releaseHistory.releases.some(item => item.version === APP_VERSION), window.localStorage)) {
        setReleaseUpdateOpen(true);
      }
    } catch { /* The optional notice never blocks startup. */ }
  }, [phase, updateReady]);

  const bumpRefresh = useCallback(async () => {
    await refreshData();
    setRefreshKey((k) => k + 1);
  }, [refreshData]);

  /* خواندن نیتیو پیامک بانکی روی اندروید (وب/iOS بی‌صدا رد می‌شود).
     پیامک رسیده → تراکنش «در انتظار» → رفرش فهرست.
     شرطِ روشن‌شدنش (رضایتِ دست‌کم یک حساب) داخل خودِ هوک است، نه اینجا:
     همان‌جایی که مجوز خواسته می‌شود باید معلوم باشد چرا خواسته می‌شود. */
  useNativeSmsReader(bumpRefresh);

  /* ── محتوای اصلی بر پایه‌ی فاز ──
     در حالت dev، پنل توسعه می‌تواند این جریان را موقتاً دور بزند تا
     صفحه‌هایی که عادتاً سخت در دسترس‌اند (قیف آغازین، فرم ثبت‌نام،
     پذیرش دعوت) یک‌کلیکه دیده شوند. */
  function content() {
    /* حالت تعمیرات پیش از هر چیز دیگری دیده می‌شود: نه قیف آغازین، نه نصب،
       نه ورود و نه حتی دورزدن‌های پنل توسعه. نشست کاربر دست‌نخورده می‌ماند. */
    if (maintenance) {
      return <MaintenancePage onRetry={refreshPublicConfig} />;
    }

    if ((import.meta.env.DEV || import.meta.env.MODE === "copy-workbench") && devOverride) {
      if (devOverride === "intro") {
        return (
          <OnboardingFeature
            onLogin={() => setDevOverride(null)}
            onRegister={() => setDevOverride(null)}
          />
        );
      }
      if (devOverride === "auth-login" || devOverride === "auth-register") {
        /* key لازم است: prefill فقط مقدار اولیه‌ی useState را می‌سازد، پس
           بدون remount جابه‌جایی ورود↔ثبت‌نام از پنل بی‌اثر می‌ماند */
        return useCases ? (
          <AuthFeature
            key={devOverride}
            prefill={{
              mode: devOverride === "auth-register" ? "register" : "login",
            }}
          />
        ) : null;
      }
      if (devOverride === "invite") {
        /* بدون توکن واقعی، صفحه حالت «دعوت نامعتبر» را نشان می‌دهد —
           برای وارسی ظاهر کافی است */
        return useCases ? (
          <InviteAcceptFeature token={inviteToken ?? "dev-preview"} onLogin={leaveInvite} />
        ) : null;
      }
      if (devOverride === "a2hs") {
        /* روی لپ‌تاپ، دروازه‌ی «گوشی بودن» بسته است و این صفحه هرگز
           دیده نمی‌شود؛ visible را دستی باز می‌کنیم تا ظاهرش وارسی شود.
           گام‌های نمایش‌داده‌شده همان‌هایی است که مرورگرِ فعلی می‌گیرد،
           پس برای دیدنِ گام‌های iOS باید حالت دستگاه را در devtools
           روی آیفون گذاشت. */
        return <InstallPromptFeature m={{ ...install, visible: true }} />;
      }
    }

    /* صفحه‌ی «افزودن به صفحه‌ی اصلی» — پیش از هر چیز دیگری، چون خواسته
       این بود که *اولین* چیزی باشد که کاربرِ گوشی می‌بیند؛ حتی پیش از
       بارگذاری. شرط‌های نمایش (گوشی بودن، مرورگر بودن، نصب‌نبودن) داخل
       خودِ هوک است.

       یک استثنا: لینکِ دعوت. کسی که با ?invite=… آمده برای پذیرشِ دعوت
       آمده، و مهم‌تر اینکه آیکونِ نصب‌شده start_url را بدونِ این پارامتر
       باز می‌کند — یعنی اگر اول نصب کند، توکن دعوت گم می‌شود. */
    if (install.visible && !hasInvite && !authPrefill?.referralCode) {
      return <InstallPromptFeature m={install} />;
    }

    if (phase === "boot") {
      return (
        <div className="page auth-page">
          <div className="auth-wrap">
            <p className="auth-sub">در حال بارگذاری…</p>
          </div>
        </div>
      );
    }

    if (phase === "auth" && hasInvite && useCases) {
      return <InviteAcceptFeature token={inviteToken} onLogin={leaveInvite} />;
    }

    /* قیف آغازین — اولین چیزی که کاربر تازه می‌بیند، *پیش از* فرم ورود.
       دو خروجی دارد: «ورود» (کاربر قدیمی) و «ساخت حساب» (که فرم ثبت‌نام را
       از پیش پر می‌کند). صاحبان لینک دعوت بالاتر رد شده‌اند و قیف را
       نمی‌بینند، چون خانواده‌شان از قبل معلوم است. */
    if (phase === "auth" && !introSeen && !authPrefill?.referralCode) {
      return (
        <OnboardingFeature
          onLogin={() => {
            markIntroSeen();
            setIntroSeen(true);
          }}
          onRegister={(draft) => {
            setAuthPrefill({ mode: "register", familyName: draft.familyName });
            setIntroSeen(true);
          }}
        />
      );
    }

    if (phase === "auth") {
      return useCases ? <AuthFeature prefill={authPrefill} /> : null;
    }

    return (
      <MainShell
        keyboard={keyboard}
        tourReady={(initialReadFinished || !homeDataStatus.loading) && !updatePrompt.open && !releaseHistoryOpen && !releaseUpdateOpen}
        onOpenReleaseHistory={() => setReleaseHistoryOpen(true)}
        key={`${member?.familyId ?? ""}:${member?.id ?? ""}`}
        route={route}
        setRoute={setRoute}
        replaceRoute={navigation.replace}
        onBack={navigation.back}
        canBack={route === "settings"}
        bumpRefresh={bumpRefresh}
        refreshKey={refreshKey}
        currentMemberId={member?.id ?? ""}
        txSearch={txSearch}
        setTxSearch={setTxSearch}
        filterSignal={filterSignal}
        bumpFilterSignal={() => setFilterSignal((s) => s + 1)}
      />
    );
  }

  const showPageBack = !maintenance && ((phase !== "ready" && phase !== "auth") || Boolean(devOverride) || (install.visible && !hasInvite));

  return (
    <>
      <div className={showPageBack ? "app-with-mobile-back" : undefined}>{content()}</div>
      <CourtyardLoader loading={!maintenance && !devOverride && (!install.visible || hasInvite) &&
        (phase === "boot" || (phase === "ready" && !initialReadFinished && homeDataStatus.loading))} />
      {showPageBack ? <button type="button" className="mobile-page-back" aria-label="بازگشت به صفحهٔ قبل"
        onClick={() => { if (!requestBack()) { if (phase === "ready" && route !== "hub") setRoute("hub"); else if (history.length > 1) history.back(); } }}>
        <svg><use href="#i-arrow-r" /></svg>
      </button> : null}
      {/* §۸.۶ — بیرونِ content() و بی‌قیدِ phase: کسی که آفلاین است و روی
          صفحهٔ ورود گیر کرده بیشتر از همه به این خبر نیاز دارد، چون بدونش
          «رمزم غلط است» برداشت می‌کند. خودش وقتی چیزی برای گفتن نداشته
          باشد null برمی‌گردد. */}
      {phase === "ready" && route === "bills" && !maintenance && !devOverride && !install.visible
        ? null : <OfflineBar onOpenReleaseHistory={() => setReleaseHistoryOpen(true)} />}
      <UpdateAvailableDialog
        open={updatePrompt.open}
        onDismiss={updatePrompt.dismiss}
        onUpdate={() => { updatePrompt.dismiss(); applyUpdate(); }}
      />
      <ReleaseHistoryDialog open={releaseHistoryOpen} close={() => setReleaseHistoryOpen(false)} />
      <ReleaseHistoryDialog open={releaseUpdateOpen} close={() => setReleaseUpdateOpen(false)} currentReleaseOnly />
      {import.meta.env.DEV ? (
        <DevPanel
          route={route}
          onNav={setRoute}
          override={devOverride}
          onOverride={setDevOverride}
        />
      ) : null}
    </>
  );
}

/* آیتم‌های تب‌بار پیشین — با بازطراحی «هاب خانه» بازنشسته شد.
   عمداً به‌صورت کامنت نگه داشته شده تا اگر روزی تب‌بار برگشت،
   ترتیب و برچسب‌های قبلی در دسترس باشد:

   dashboard «خانه» · accounts «کیف پول» · reports «نمای‌کلی»
   · budgets «بودجه‌ها» · settings «بیشتر»                          */

function MainShell({
  keyboard,
  tourReady,
  onOpenReleaseHistory,
  route: currentRoute,
  setRoute,
  replaceRoute,
  onBack,
  canBack,
  bumpRefresh,
  refreshKey,
  currentMemberId,
  txSearch,
  setTxSearch,
  filterSignal,
  bumpFilterSignal,
}: {
  keyboard: boolean;
  tourReady: boolean;
  onOpenReleaseHistory: () => void;
  route: Route;
  setRoute: (r: Route) => void;
  replaceRoute: (r: Route) => void;
  onBack: () => void;
  canBack: boolean;
  bumpRefresh: () => Promise<void>;
  refreshKey: number;
  currentMemberId: string;
  txSearch: string;
  setTxSearch: (q: string) => void;
  filterSignal: number;
  bumpFilterSignal: () => void;
}) {
  const { useCases, members, family, member, txs, shoppingLists, showJoinGuide, dismissJoinGuide,
    cur, subcategories, shoppingSync, offlineSession, refreshTasks, assistantEnabled } = useApp();
  const online = useOnline();
  const restricted = !online || shoppingSync.offline || offlineSession;
  const access = useFeatureAccess(`${family?.id}:${currentMemberId}`, currentRoute, restricted);
  const { guard } = access;
  // Online-only pages unmount on disconnect. Keep unsent inputs in this member's shell only.
  const smsDraft = useRef("");
  const documentDraft = useRef<NewDocumentDraft | null>(null);
  const goalDraft = useRef<SavingsDraft | null>(null);
  const walletDraft = useRef<SavingsDraft | null>(null);
  const draftScope = `${family?.id}:${currentMemberId}:${member?.role}:${member?.status}:${member?.membershipState}`;
  useLayoutEffect(() => () => {
    smsDraft.current = "";
    documentDraft.current = null;
    goalDraft.current = null;
    walletDraft.current = null;
  }, [draftScope]);
  useLayoutEffect(() => {
    if (denial(access.map, "documents", true)) documentDraft.current = null;
    if (denial(access.map, "goals", true) || denial(access.map, "transactions", true)) goalDraft.current = null;
    if (denial(access.map, "accounts", true) || denial(access.map, "transactions", true)) walletDraft.current = null;
  }, [access.map]);
  const homePreferences = useHomePreferences({ memberId: currentMemberId, familyId: family?.id, useCases, restricted });
  const [tourId, setTourId] = useState("home");
  const [tourBlocked, setTourBlocked] = useState(false);
  // Present the actual pages without creating visits in history or in usage statistics.
  const showTour = showJoinGuide && currentRoute === "hub" && access.verified && !access.popup && tourReady && !tourBlocked;
  const steps = showTour ? buildJoinTour(access.map, assistantEnabled) : [];
  const tourIndex = Math.max(0, steps.findIndex(step => step.id === tourId));
  const tourStep = showTour ? steps[tourIndex] : undefined;
  const route = tourStep?.route ?? currentRoute;
  const mayEnter = !access.waiting && !access.blocked;
  const [visited, setVisited] = useState<Route[]>([currentRoute]);
  const [selectedGroup, setSectionGroup] = useState<HomeGroupId>();
  const sectionGroup = tourStep ? tourStep.group : selectedGroup;
  const activeModule = ACTIVE_MODULES.find(item => item.route === route);
  const activeGroup = route === "sections" ? sectionGroup
    : activeModule ? homeModuleGroup(homePreferences.preferences, activeModule.id) : undefined;
  const localRoutes = ["hub", "sections", "notifications", "shopping", "inventory", "tasks", "transactions", "calendar", "bills", "vehicles", "pets", "equipment", "activities", "goals", "children", "settings"];
  const allowedRoutes = MAIN_ROUTES.filter(r => (!restricted || localRoutes.includes(r)) && !denial(access.map, r));
  const accessibleVisits = visited.filter(r => allowedRoutes.includes(r));
  if (mayEnter && allowedRoutes.includes(currentRoute) && !accessibleVisits.includes(currentRoute)) accessibleVisits.push(currentRoute);
  if (accessibleVisits.length !== visited.length || accessibleVisits.some((r, i) => r !== visited[i])) setVisited(accessibleVisits);
  const renderedVisits = showTour && !accessibleVisits.includes(route) ? [...accessibleVisits, route] : accessibleVisits;
  const previousUsageRoute = useRef<Route | null>(null);
  useEffect(() => {
    if (!mayEnter || previousUsageRoute.current === currentRoute) return;
    previousUsageRoute.current = currentRoute;
    if (!restricted) void recordUsageOpen(currentRoute);
  }, [currentRoute, restricted, mayEnter]);
  const financeIdentity = useRef({ memberId: currentMemberId, restricted });
  const financeMounted = useRef(true);
  if (financeIdentity.current.memberId !== currentMemberId || financeIdentity.current.restricted !== restricted) {
    financeIdentity.current = { memberId: currentMemberId, restricted };
  }
  useEffect(() => {
    financeMounted.current = true;
    const invalidate = () => {
      financeIdentity.current = { ...financeIdentity.current, restricted: true };
    };
    window.addEventListener("offline", invalidate);
    return () => {
      financeMounted.current = false;
      invalidate();
      window.removeEventListener("offline", invalidate);
    };
  }, []);
  const { show } = useToast();
  const form = useTxFormModel(
    useCases!,
    members,
    currentMemberId,
    show,
    cur,
    subcategories,
    () => guard("transactions", true),
  );
  const assistant = useHouseholdAssistant(useCases!, family?.id ?? "", currentMemberId, restricted, assistantEnabled && !denial(access.map, "assistant"));

  /* §۷ — اعلان‌ها. این‌جا زندگی می‌کند نه در HubPage، چون به `form` نیاز
     دارد (لمسِ سررسید فرمِ تراکنش را باز می‌کند) و به ناوبریِ زیرصفحهٔ
     تنظیمات. refreshKey را می‌گیرد تا پس از هر رفرشِ داده دوباره بخواند. */
  const notif = useNotificationsModel(refreshKey);
  useHouseholdRefresh(() => { if (!restricted) return pendingSms.load(); });
  const pendingSms = usePendingSmsModel(useCases!, currentMemberId, show, cur, !restricted);
  useLayoutEffect(() => {
    if (pendingSms.accessDenied) smsDraft.current = "";
  }, [pendingSms.accessDenied]);
  useEffect(() => {
    setTourBlocked(form.open || assistant.open || pendingSms.open);
  }, [form.open, assistant.open, pendingSms.open]);
  useEffect(() => { if (!restricted) void pendingSms.load(); }, [refreshKey, useCases, currentMemberId, restricted]);
  useEffect(() => {
    if (!pendingSms.open || form.open) return;
    const sms = pendingSms.list[pendingSms.idx];
    if (sms && !pendingSms.loadError && !pendingSms.loading && !restricted) { form.openSms(sms); pendingSms.close(); }
    else if (pendingSms.loadError) { show(pendingSms.loadError); pendingSms.close(); }
  }, [pendingSms.open, pendingSms.idx, pendingSms.list, pendingSms.loadError, pendingSms.loading, restricted, form.open]);

  /* سیگنال‌های یک‌بارمصرف برای مقصد اعلان در صفحه‌های نگه‌داری‌شده. */
  const [settingsSection, setSettingsSection] =
    useState<SettingsSection | null>(null);
  const closeJoinTour = () => {
    dismissJoinGuide();
    requestAnimationFrame(() => {
      document.querySelector<HTMLElement>('.floating-navigation [data-nav-group="hub"]')?.focus({ preventScroll: true });
    });
  };
  const [equipmentId, setEquipmentId] = useState<string | undefined>();
  const [vehicleId, setVehicleId] = useState<string | undefined>();
  const [goalId, setGoalId] = useState<string | undefined>();
  const [activityId, setActivityId] = useState<string | undefined>();
  const [calendarDate, setCalendarDate] = useState<string | undefined>();
  const [target, setTarget] = useState<(HomeTarget & { sequence: number; scope: string; route: Route })>();
  const actorScope = `${family?.id}:${currentMemberId}:${member?.role}`;
  const activeTarget = target?.scope === actorScope && target.route === route ? target : undefined;
  const consumeTarget = () => setTarget(undefined);
  useEffect(() => { if (target && !activeTarget) setTarget(undefined); }, [target, activeTarget]);
  const quickSequence = useRef(0);
  const [quickRequest, setQuickRequest] = useState<{ id: number; kind: QuickAddKind } | null>(null);
  const consumeQuickAdd = () => setQuickRequest(null);

  const nav = useCallback(
    (r: Route) => {
      if (!guard(r)) return false;
      if (restricted && !localRoutes.includes(r)) {
        show("این بخش به تأیید مستقیم سرور نیاز دارد؛ اطلاعات محلی بخش‌های آماده‌شده در دسترس‌اند.");
        return;
      }
      setRoute(r);
      if (r === "sections") setSectionGroup(undefined);
      setTarget(undefined);
      setQuickRequest(null);
      /* هر ناوبریِ معمولی مقصدِ زیرصفحهٔ تنظیمات را پاک می‌کند، وگرنه
         دفعهٔ بعد که کاربر خودش روی «تنظیمات» می‌زند، باز هم همان
         زیرصفحهٔ قبلی باز می‌شد. */
      setSettingsSection(null);
      setEquipmentId(undefined);
      setVehicleId(undefined);
      setGoalId(undefined);
      setActivityId(undefined);
      setCalendarDate(undefined);
      return true;
    },
    [setRoute, restricted, show, guard],
  );

  useEffect(() => {
    if (restricted) {
      setEquipmentId(undefined);
      setVehicleId(undefined);
      setGoalId(undefined);
      setActivityId(undefined);
      setCalendarDate(undefined);
      if (!localRoutes.includes(route)) {
        if (route === "sms" && smsDraft.current) show("بعد از اتصال، «ورود پیامک» را در همین نشست باز کنید تا متن برگردد.");
        if (route === "documents" && documentDraft.current) show("بعد از اتصال، «ثبت سند جدید» را در همین نشست باز کنید تا فرم برگردد.");
        replaceRoute("hub");
      }
    }
  }, [restricted, route, replaceRoute]);

  /* ورودِ مستقیم به یک زیرصفحهٔ تنظیمات (از مرکزِ اعلان) */
  const navSettingsSection = useCallback(
    (s: SettingsSection) => {
      setSettingsSection(s);
      setRoute("settings");
    },
    [setRoute],
  );

  const quickAdd = (kind: QuickAddKind) => {
    if (restricted && kind === "meal") {
      show("ثبت وعدهٔ غذایی هنوز به اتصال اینترنت نیاز دارد."); return;
    }
    if (form.open || form.busy || pendingSms.open || assistant.open) return;
    const destination = quickDestination(kind);
    if (guard(destination, true) && nav(destination)) setQuickRequest({ id: ++quickSequence.current, kind });
  };
  const allowedQuick = quickRequest && mayEnter && !denial(access.map, quickDestination(quickRequest.kind), true) ? quickRequest : null;
  useEffect(() => {
    if (access.waiting || !quickRequest) return;
    if (!allowedQuick) { guard(quickDestination(quickRequest.kind), true); setQuickRequest(null); return; }
    if (route !== "transactions" || !quickRequest || !["expense", "income", "transfer"].includes(quickRequest.kind)) return;
    if (!form.open && !form.busy) {
      form.openQuickAdd();
      form.setType(quickRequest.kind as "expense" | "income" | "transfer");
    }
    setQuickRequest(null);
  }, [route, restricted, quickRequest, allowedQuick, access.waiting, guard, form.open, form.busy]);

  async function openAssetExpense(id: string) {
    if (!guard("transactions", true)) return;
    const captured = financeIdentity.current;
    const current = () => financeMounted.current && financeIdentity.current === captured && navigator.onLine !== false;
    if (captured.restricted || !current() || !useCases) return;
    try {
      const rows = await useCases.listTransactions.execute();
      if (!current()) return;
      const tx = rows.find(row => row.id === id);
      if (!tx) { show("تراکنش مالی دیگر در دسترس نیست."); return; }
      if (nav("transactions")) form.openEdit(tx);
    } catch (error) {
      if (current()) show(error instanceof Error ? error.message : "دریافت تراکنش ناموفق بود.");
    }
  }

  const openRecord = (ref: HomeTarget) => {
    if (restricted && !["tasks", "shopping", "inventory"].includes(ref.kind)) return;
    const go = (destination: Route) => {
      if (!nav(destination)) return;
      setTarget({ ...ref, route: destination, sequence: ++quickSequence.current, scope: actorScope });
      return true;
    };
    switch (ref.kind) {
      case "sms":
        if (!guard("transactions", true)) return;
        if (!form.open && !form.busy && !pendingSms.busy && !pendingSms.loading) {
          void pendingSms.load({ review: true, smsId: ref.smsId });
        }
        break;
      case "recurring": {
        const tx = txs.find(row => row.id === ref.txId && row.familyId === family?.id);
        if (tx && !form.busy && !form.open && (member?.role === "owner" || member?.role === "admin")) {
          void form.openForOccurrence(tx, ref.dueIso);
        }
        break;
      }
      case "budget": go("budgets"); break;
      case "shopping": go("shopping"); break;
      case "inventory": go("inventory"); break;
      case "tasks": go("tasks"); break;
      case "bills": go("bills"); break;
      case "event": if (go("calendar")) setCalendarDate(ref.dateIso); break;
      case "equipment": if (nav("equipment")) setEquipmentId(ref.equipmentId); break;
      case "vehicles": if (nav("vehicles")) setVehicleId(ref.vehicleId); break;
      case "goals":
        if (notif.goals.some((goal) => goal.id === ref.goalId && goal.ownerId === currentMemberId)) {
          if (nav("goals")) setGoalId(ref.goalId);
        }
        break;
      case "activities": if (nav("activities")) setActivityId(ref.activityId); break;
    }
  };


  /* جستجو از هدر خانه: انتقال به تراکنش‌ها با متن جستجو */
  const searchFromHome = useCallback(
    (q: string) => {
      if (nav("transactions")) setTxSearch(q);
    },
    [nav, setTxSearch],
  );

  const openFilters = useCallback(() => {
    if (nav("transactions")) bumpFilterSignal();
  }, [nav, bumpFilterSignal]);

  const navThemeGroup = route === "sections" ? sectionGroup : undefined;
  const navTheme = sectionThemeForRoute(route, navThemeGroup);
  const navThemeId = sectionThemeId(route, navThemeGroup);
  return (
    <PageNavigationContext.Provider value={{ back: onBack, canBack }}>
    <FeatureContext.Provider value={access.map}>
    <div className={`application-shell${keyboard ? " keyboard-open" : ""}`} data-navigation-hidden={route === "settings" || undefined}>
      <AccessFeedback access={access} navigate={destination => {
        if (access.blocked || access.waiting) replaceRoute(destination);
        else nav(destination);
      }} />
      {renderedVisits.map(pageRoute => {
        const pageGroup = pageRoute === "sections" ? sectionGroup : undefined;
        const pageTheme = sectionThemeForRoute(pageRoute, pageGroup);
        const pageThemeId = sectionThemeId(pageRoute, pageGroup);
        const active = pageRoute === route && mayEnter;
        return <PageActivityContext.Provider key={pageRoute} value={active}>
      <ModuleTheme tone={pageTheme.tone} sectionTheme={pageTheme} sectionId={pageThemeId} className="page-visit" data-route={pageRoute} hidden={!active} {...(!active ? { inert: "" } : {})}>
      {(() => { const route = pageRoute, quickRequest = active ? allowedQuick : null; return <>
        {route === "hub" || route === "sections" ? (
          <HubPage
            key={route === "sections" ? sectionGroup ?? "all" : "hub"}
            group={route === "sections" ? sectionGroup : undefined}
            homePreferences={homePreferences} notificationCount={notif.count}
            view={route === "sections" ? "sections" : "dashboard"}
            onNav={nav}
            summary={notif}
          />
        ) : null}
        {route === "dashboard" ? (
          <DashboardPage
            form={form}
            onNavTransactions={() => nav("transactions")}
            onNavBudgets={() => nav("budgets")}
            onOpenFilters={openFilters}
            onSearch={searchFromHome}
          />
        ) : null}
        {route === "transactions" ? (
          <TransactionsPage
            form={form}
            initialSearch={txSearch}
            onSearchConsumed={() => setTxSearch("")}
            filterSignal={filterSignal}
          />
        ) : null}
        {route === "reports" ? <ReportsPage /> : null}
        {route === "accounts" ? <AccountsPage savingsDraft={walletDraft} /> : null}
        {route === "budgets" ? <BudgetsPage target={activeTarget?.kind === "budget" ? activeTarget : undefined} consumed={consumeTarget} /> : null}
        {route === "bills" ? <BillsPage target={activeTarget?.kind === "bills" ? activeTarget : undefined} consumed={consumeTarget}
          onOpenReleaseHistory={onOpenReleaseHistory} /> : null}
        {route === "calendar" ? <CalendarPage target={activeTarget?.kind === "event" ? activeTarget : undefined} consumed={consumeTarget} initialDate={calendarDate} summary={notif}
          onInitialDateConsumed={() => setCalendarDate(undefined)}
          onOpenItem={openRecord} onRefresh={bumpRefresh} /> : null}
        {route === "shopping" ? <ShoppingPage target={activeTarget?.kind === "shopping" ? activeTarget : undefined} consumed={consumeTarget} quickAddId={quickRequest?.kind === "shopping" ? quickRequest.id : undefined} onQuickAddConsumed={consumeQuickAdd} /> : null}
        {route === "inventory" ? <InventoryPage target={activeTarget?.kind === "inventory" ? activeTarget : undefined} consumed={consumeTarget} /> : null}
        {route === "tasks" ? <TasksPage target={activeTarget?.kind === "tasks" ? activeTarget : undefined} consumed={consumeTarget} quickAddId={quickRequest?.kind === "task" ? quickRequest.id : undefined} onQuickAddConsumed={consumeQuickAdd} /> : null}
        {route === "documents" ? <DocumentsPage key={draftScope} draft={documentDraft} onChanged={notif.reload} /> : null}
        {route === "meals" ? <MealsPage quickAddId={quickRequest?.kind === "meal" ? quickRequest.id : undefined} onQuickAddConsumed={consumeQuickAdd} /> : null}
        {route === "equipment" ? <EquipmentPage initialEquipmentId={equipmentId}
          onOpenFinance={openAssetExpense}
          onInitialEquipmentConsumed={() => setEquipmentId(undefined)}
          onOpenDocuments={() => nav("documents")}
          onOpenTasks={() => nav("tasks")} onChanged={async () => { await bumpRefresh(); await notif.reload(); }} /> : null}
        {route === "vehicles" ? <VehiclesPage initialVehicleId={vehicleId}
          onInitialVehicleConsumed={() => setVehicleId(undefined)}
          onOpenTasks={() => nav("tasks")} onOpenDocuments={() => nav("documents")}
          onOpenFinance={openAssetExpense}
          onChanged={async () => { await bumpRefresh(); await notif.reload(); }} /> : null}
        {route === "market" ? <MarketPage /> : null}
        {route === "goals" ? <GoalsPage savingsDraft={goalDraft} initialGoalId={goalId}
          onInitialGoalConsumed={() => setGoalId(undefined)} onChanged={notif.reload} /> : null}
        {route === "activities" ? <ActivitiesPage initialActivityId={activityId}
          quickAddId={quickRequest?.kind === "activity" ? quickRequest.id : undefined} onQuickAddConsumed={consumeQuickAdd}
          onInitialActivityConsumed={() => setActivityId(undefined)}
          onChanged={async () => { await bumpRefresh(); await notif.reload(); }} /> : null}
        {route === "children" ? <ChildrenPage navigate={nav}
          onChanged={async () => { await bumpRefresh(); await notif.reload(); }} /> : null}
        {route === "pets" ? <PetsPage onOpenTasks={() => nav("tasks")}
          onChanged={async () => { await refreshTasks(); await notif.reload(); }} /> : null}
        {route === "settings" ? (
          <SettingsPage
            onOpenReleaseHistory={onOpenReleaseHistory}
            initialSection={settingsSection}
            onInitialSectionConsumed={() => setSettingsSection(null)}
            onNotificationPrefsChanged={() => void Promise.all([notif.reload(), refreshTasks()])}
          />
        ) : null}
      {route === "notifications" ? <NotificationCenterFeature
        m={notif}
        form={form}
        joinRequests={notif.joinRequests}
        onOpenJoinRequests={() => navSettingsSection("joinRequests")}
        onOpenBills={() => nav("bills")}
        onOpenInventory={() => nav("inventory")}
        onOpenTasks={() => nav("tasks")}
        onOpenCalendar={(date) => {
          if (restricted) return;
          if (nav("calendar")) setCalendarDate(date);
        }}
        onOpenDocuments={() => nav("documents")}
        onOpenEquipment={(id) => {
          if (restricted) return;
          if (nav("equipment")) setEquipmentId(id);
        }}
        onOpenVehicles={(id) => {
          if (restricted) return;
          if (nav("vehicles")) setVehicleId(id);
        }}
        onOpenGoal={(id) => {
          if (restricted) return;
          if (nav("goals")) setGoalId(id);
        }}
        onOpenActivity={(id) => {
          if (restricted) return;
          if (nav("activities")) setActivityId(id);
        }}
      /> : null}
      {route === "sms" ? <SmsPage key={draftScope} draft={smsDraft} model={pendingSms} onImported={async rawText => {
        await bumpRefresh(); await pendingSms.load({ review: Boolean(rawText), rawText });
      }} /> : null}
       </>; })()}
       </ModuleTheme>
       </PageActivityContext.Provider>;
      })}
      <FloatingNavigation theme={navTheme} themeId={navThemeId} route={route} activeGroup={activeGroup} onHome={() => nav("hub")}
        assistantEnabled={assistantEnabled && visibleInMenu(access.map, "assistant")}
        tourActive={showTour}
        companion={{ module: route, open: assistant.open, thinking: assistant.busy || assistant.actionBusy,
          responding: Boolean(assistant.result), suggestionAvailable: Boolean(assistant.suggestions.feed?.suggestions.length),
          error: Boolean(assistant.error), critical: form.open || form.busy || pendingSms.open, keyboardOpen: keyboard }}
        onQuickAdd={quickAdd}
        onGroup={id => { nav("sections"); setSectionGroup(id); }}
        hidden={route === "settings" || form.open || pendingSms.open || assistant.open}
        onAssistant={() => { if (!form.open && !form.busy && !pendingSms.open && guard("assistant")) assistant.show(route); }} />
      {assistantEnabled ? <ModuleToneContext.Provider value="teal"><HouseholdAssistant model={assistant} offline={restricted} lists={shoppingLists} members={members}
        onChanged={async () => { await bumpRefresh(); await notif.reload(); }}
        onShopping={() => { assistant.close(); nav("shopping"); }} /></ModuleToneContext.Provider> : null}
      <ModuleToneContext.Provider value={sectionThemeForRoute("transactions").tone}>
       <TransactionFormFeature form={form} onSaved={async () => { if (!restricted) await pendingSms.load(); }} />
       </ModuleToneContext.Provider>
       <BackgroundChanges />
      {showTour && <JoinTour
        steps={steps} index={tourIndex} onSelect={setTourId} onClose={closeJoinTour} />}

    </div>
    </FeatureContext.Provider>
    </PageNavigationContext.Provider>
  );
}
import { useHouseholdRefresh } from "@/shared/lib/useHouseholdRefresh";
import { BackgroundChanges } from "@/features/shopping-offline/ui/BackgroundChanges";
