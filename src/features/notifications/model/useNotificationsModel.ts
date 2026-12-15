/* §۷ — مدلِ مرکزِ اعلان.

   این مدل اعلان نمی‌سازد؛ فهرست را از تابعِ خالصِ
   `domain/notification/deriveNotifications` می‌گیرد. کارِ این‌جا فقط
   جمع‌کردنِ ورودی‌های آن تابع است: بخشی از AppProvider می‌آید (تراکنش و
   رویداد، که هر دو از قبل بارگذاری شده‌اند) و بخشی باید جدا گرفته شود
   (ترجیحات/نادیده‌گرفته‌ها و درخواست‌های عضویت).

   ── چرا درخواست‌های عضویت شرطی گرفته می‌شود ──
   `GET /auth/join-requests` پشتِ `require_admin_tenant` است، پس عضوِ
   غیرمدیر ۴۰۳ می‌گیرد. صدا‌زدنش برای همه یعنی یک خطای قابلِ‌پیش‌بینی در هر
   بار باز‌شدنِ نرم‌افزار برای اکثرِ کاربران. گاردِ نقش این‌جا *کارایی* است،
   نه مجوز — مجوزِ واقعی سمتِ سرور است و `deriveNotifications` هم خودش
   دوباره گارد دارد.

   ── آفلاین ──
   هیچ‌کدام از این درخواست‌ها خطایشان را بالا نمی‌دهند. کاربرِ آفلاین نوارِ
   «اتصال نیست» را از §۸.۶ می‌بیند؛ زنگ نباید رویش خطای دوم بیندازد. در آن
   کارهای خانه از تصویر مجاز آفلاین و ترجیح محدود همین دامنه یادآور می‌گیرند؛
   سایر دامنه‌ها در قطع اتصال وارد مرکز اعلان نمی‌شوند. */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useApp } from "@/app/providers/AppProvider";
import { deriveNotifications } from "@/domain/notification/notification.rules";
import type {
  AppNotification,
  NotificationPrefs,
} from "@/domain/notification/notification.types";
import { DEFAULT_NOTIFICATION_PREFS } from "@/domain/notification/notification.types";
import type { JoinRequest } from "@/domain/family/family.types";
import type { HouseDocument } from "@/domain/document/document.types";
import type { Equipment } from "@/domain/equipment/equipment.types";
import type { Vehicle } from "@/domain/vehicle/vehicle.types";
import type { Goal } from "@/domain/goal/goal.types";
import type { Activity } from "@/domain/activity/activity.types";
import { useTehranDay } from "@/shared/lib/useTehranDay";
import { useOnline } from "@/shared/lib/useOnline";
import { notificationOpeningKey } from "@/domain/notification/notification.opening";
import { confirmOpening, mergeOpenings, readOpeningJournal, recordOpening } from "@/infrastructure/notificationOpeningJournal";
import { summaryFailure, type OnlineSummarySource, type SummaryFailure } from "./summaryFailures";
import { isFeatureDisabled } from "@/shared/lib/featureAccess";
export type { OnlineSummarySource } from "./summaryFailures";

const EMPTY_DOCUMENTS: HouseDocument[] = [];
const EMPTY_EQUIPMENT: Equipment[] = [];
const EMPTY_VEHICLES: Vehicle[] = [];
const EMPTY_GOALS: Goal[] = [];
const EMPTY_ACTIVITIES: Activity[] = [];

export interface OnlineSummaryState {
  loading: boolean;
  pendingSources?: OnlineSummarySource[];
  failedSources: OnlineSummarySource[];
  failures?: SummaryFailure[];
  disabledSources?: OnlineSummarySource[];
}

export interface NotificationsModel {
  list: AppNotification[];
  count: number;
  canRefresh: boolean;
  open: boolean;
  setOpen: (v: boolean) => void;
  /** کلیدِ درحالِ‌پردازش — برای غیرفعال‌کردنِ دکمه */
  busy: string | null;
  dismiss: (n: AppNotification) => Promise<void>;
  reload: () => Promise<void>;
  retrySource?: (source: OnlineSummarySource) => Promise<void>;
  opened: ReadonlySet<string>;
  markOpened: (note: AppNotification) => Promise<void>;
  /** بیرون داده می‌شود چون UI برای ساختنِ برچسب («فلانی می‌خواهد عضو شود»)
   *  به خودِ ردیف نیاز دارد و قاعده‌های دامنه عمداً فقط `ref` می‌دهند. */
  joinRequests: JoinRequest[];
  /** فقط برای متن یادآور، در حافظهٔ نشست آنلاین و بدون کش دستگاه. */
  documents: HouseDocument[];
  equipment: Equipment[];
  vehicles: Vehicle[];
  goals: Goal[];
  activities: Activity[];
  /** Completeness of the authorized online snapshots, independent of reminder preferences. */
  onlineSummaryState?: OnlineSummaryState;
}

export function useNotificationsModel(refreshKey: number): NotificationsModel {
  const { todayJ } = useTehranDay();
  const { phase, family, useCases, member, txs, events, bills, inventory, shoppingLists, tasks,
    shoppingSync, offlineSession, taskNotificationPrefs } =
    useApp();
  const [prefs, setPrefs] = useState<NotificationPrefs>(
    DEFAULT_NOTIFICATION_PREFS,
  );
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [joinRequests, setJoinRequests] = useState<JoinRequest[]>([]);
  const [documentSnapshot, setDocumentSnapshot] = useState<{
    scope: string;
    rows: HouseDocument[];
  } | null>(null);
  const [equipmentSnapshot, setEquipmentSnapshot] = useState<{
    scope: string;
    rows: Equipment[];
  } | null>(null);
  const [vehicleSnapshot, setVehicleSnapshot] = useState<{
    scope: string;
    rows: Vehicle[];
  } | null>(null);
  const [goalSnapshot, setGoalSnapshot] = useState<{
    scope: string;
    rows: Goal[];
  } | null>(null);
  const [activitySnapshot, setActivitySnapshot] = useState<{
    scope: string;
    rows: Activity[];
  } | null>(null);
  const [summarySnapshot, setSummarySnapshot] = useState<OnlineSummaryState & { scope: string } | null>(null);
  const [open, setOpenState] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const openingScope = family && member && phase === "ready" ? `${family.id}:${member.id}` : "";
  const openingContext = useRef(openingScope);
  openingContext.current = openingScope;
  const [openingSnapshot, setOpeningSnapshot] = useState<{ scope: string; keys: string[] } | null>(null);
  const opened = useMemo(() => new Set(openingSnapshot?.scope === openingScope
    ? openingSnapshot.keys : readOpeningJournal(openingScope).opened), [openingSnapshot, openingScope]);

  const role = member?.role ?? "member";
  const online = useOnline();
  const restricted = !online || shoppingSync.offline || offlineSession;
  const scope = `${phase}:${family?.id ?? ""}:${member?.id ?? ""}:${member?.status ?? ""}:${member?.membershipState ?? ""}:${role}:${member?.birthDate ?? ""}:${member?.relation ?? ""}`;
  const summaryEligible = !restricted && phase === "ready" && Boolean(useCases && family && member)
    && member?.status === "active" && member.membershipState === "active";
  const onlineSummaryState = useMemo<OnlineSummaryState>(() => !summaryEligible
    ? { loading: false, failedSources: [] }
    : summarySnapshot?.scope === scope
      ? { loading: summarySnapshot.loading, pendingSources: summarySnapshot.pendingSources, failedSources: summarySnapshot.failedSources, failures: summarySnapshot.failures, disabledSources: summarySnapshot.disabledSources }
      : { loading: true, failedSources: [] }, [summaryEligible, summarySnapshot, scope]);
  const requestVersion = useRef(0);
  const context = useRef({ scope, restricted });
  if (context.current.scope !== scope || context.current.restricted !== restricted) {
    requestVersion.current += 1;
    context.current = { scope, restricted };
  }
  const documents = !restricted && phase === "ready" && member?.membershipState === "active"
    && documentSnapshot?.scope === scope ? documentSnapshot.rows : EMPTY_DOCUMENTS;
  const equipment = !restricted && phase === "ready" && member?.status === "active"
    && member.membershipState === "active" && equipmentSnapshot?.scope === scope
    ? equipmentSnapshot.rows : EMPTY_EQUIPMENT;
  const vehicles = !restricted && phase === "ready" && member?.status === "active"
    && member.membershipState === "active" && vehicleSnapshot?.scope === scope
    ? vehicleSnapshot.rows : EMPTY_VEHICLES;
  const goals = !restricted && phase === "ready" && member?.status === "active"
    && member.membershipState === "active" && goalSnapshot?.scope === scope
    ? goalSnapshot.rows.filter((row) => row.ownerId === member.id) : EMPTY_GOALS;
  const activities = !restricted && phase === "ready" && member?.status === "active"
    && member.membershipState === "active" && activitySnapshot?.scope === scope
    ? activitySnapshot.rows : EMPTY_ACTIVITIES;
  const activePrefs = useMemo<NotificationPrefs>(() => restricted ? {
    ...DEFAULT_NOTIFICATION_PREFS,
    enabled: taskNotificationPrefs.enabled,
    domains: { ...DEFAULT_NOTIFICATION_PREFS.domains, tasks: taskNotificationPrefs.tasks_enabled },
    leadDays: { ...DEFAULT_NOTIFICATION_PREFS.leadDays, tasks: taskNotificationPrefs.lead_days },
  } : prefs, [restricted, taskNotificationPrefs, prefs]);

  const retryTurns = useRef(new Map<OnlineSummarySource, number>());
  const reload = useCallback(async (silent = false, only?: OnlineSummarySource) => {
    const version = only ? requestVersion.current : ++requestVersion.current;
    const turn = only ? (retryTurns.current.get(only) ?? 0) + 1 : 0;
    if (only) retryTurns.current.set(only, turn);
    if (!silent) {
      setDocumentSnapshot(null); setEquipmentSnapshot(null); setVehicleSnapshot(null);
      setGoalSnapshot(null); setActivitySnapshot(null); setSummarySnapshot(null);
    }
    if (!useCases || phase !== "ready" || !member || !family || restricted) {
      setJoinRequests([]);
      return;
    }
    const failedSources: OnlineSummarySource[] = [];
    const failures: SummaryFailure[] = [];
    const disabledSources: OnlineSummarySource[] = [];
    const sources: OnlineSummarySource[] = only ? [only] : ["notificationState", "documents", "equipment", "vehicles", "membership", "goals", "activities"];
    setSummarySnapshot(prev => only && prev?.scope === scope ? { ...prev,
      pendingSources: [...new Set([...(prev.pendingSources ?? []), only])],
      failedSources: prev.failedSources.filter(key => key !== only),
    } : { scope, loading: !silent, failedSources: [], pendingSources: sources });
    const current = () => requestVersion.current === version && (!only || retryTurns.current.get(only) === turn)
      && context.current.scope === scope && !context.current.restricted
      && (typeof navigator === "undefined" || navigator.onLine !== false);
    const failed = (source: OnlineSummarySource, error: unknown) => {
      if (!current()) return;
      if (isFeatureDisabled(error)) { disabledSources.push(source); return; }
      failedSources.push(source);
      failures.push(summaryFailure(source, error));
    };
    if (role !== "owner") setJoinRequests([]);
    const jobs: Record<OnlineSummarySource, () => Promise<void>> = {
      notificationState: async () => {
        try {
        const state = await useCases.getNotificationState.execute();
        if (!current()) return;
        setPrefs(state.prefs);
        setDismissed(new Set(state.dismissed));
        const journal = mergeOpenings(openingScope, state.opened ?? []);
        setOpeningSnapshot({ scope: openingScope, keys: journal.opened });
        await Promise.allSettled(journal.pending.map(async key => {
          await useCases.openNotification.execute(key);
          const confirmed = confirmOpening(openingScope, key);
          if (current()) setOpeningSnapshot({ scope: openingScope, keys: confirmed.opened });
        }));
        } catch (error) { failed("notificationState", error); }
      },
      documents: async () => {
        if (member.membershipState !== "active") return;
        try {
          const rows = await useCases.listDocuments.execute();
          if (current()) setDocumentSnapshot({ scope, rows });
        } catch (error) {
          // قطع اتصال، لغو دسترسی یا رد سند: متادیتای قبلی هم نباید باقی بماند.
          if (current()) setDocumentSnapshot(null);
          failed("documents", error);
        }
      },
      equipment: async () => {
        if (member.status !== "active" || member.membershipState !== "active") return;
        try {
          const rows = await useCases.listEquipment.execute();
          if (current()) setEquipmentSnapshot({ scope, rows });
        } catch (error) {
          if (current()) setEquipmentSnapshot(null);
          failed("equipment", error);
        }
      },
      vehicles: async () => {
        if (member.status !== "active" || member.membershipState !== "active") return;
        try {
          const result = await useCases.listVehicles.execute();
          if (current()) setVehicleSnapshot({ scope, rows: result.vehicles });
        } catch (error) {
          if (current()) setVehicleSnapshot(null);
          failed("vehicles", error);
        }
      },
      membership: async () => {
        if (role !== "owner") return;
        try {
          const requests = await useCases.listJoinRequests.execute();
          if (current()) setJoinRequests(requests);
        } catch (error) {
          if (current()) setJoinRequests([]);
          failed("membership", error);
        }
      },
      goals: async () => {
        if (member.status !== "active" || member.membershipState !== "active") return;
        try {
          const result = await useCases.listGoals.execute();
          if (current()) setGoalSnapshot({ scope, rows: result.goals.filter((row) => row.ownerId === member.id) });
        } catch (error) {
          if (current()) setGoalSnapshot(null);
          failed("goals", error);
        }
      },
      activities: async () => {
        if (member.status !== "active" || member.membershipState !== "active") return;
        try {
          const result = await useCases.listActivities.execute();
          if (current()) setActivitySnapshot({ scope, rows: result.activities });
        } catch (error) {
          if (current()) setActivitySnapshot(null);
          failed("activities", error);
        }
      },
    };
    await Promise.allSettled(sources.map(async source => {
      await jobs[source]();
      if (!current()) return;
      setSummarySnapshot(prev => {
        if (!prev || prev.scope !== scope) return prev;
        const pendingSources = prev.pendingSources?.filter(key => key !== source) ?? [];
        return { scope, pendingSources, loading: prev.loading && pendingSources.length > 0,
          failedSources: [...prev.failedSources.filter(key => key !== source), ...failedSources.filter(key => key === source)],
          disabledSources: [...(prev.disabledSources ?? []).filter(key => key !== source), ...disabledSources.filter(key => key === source)],
          failures: [...(prev.failures ?? []).filter(row => row.source !== source), ...failures.filter(row => row.source === source)] };
      });
    }));
  }, [useCases, phase, role, member?.id, member?.status, member?.membershipState, family?.id, scope, restricted, openingScope]);
  useHouseholdRefresh(() => reload(true));

  useEffect(() => {
    void reload();
    return () => { requestVersion.current += 1; };
  }, [reload, refreshKey]);

  useEffect(() => {
    // خود رویداد، درخواستِ درحال‌پرواز را هم باطل می‌کند؛ حتی اگر قطع و وصل
    // سریع شبکه در یک رندر ادغام شود، پاسخِ قبل از قطع پذیرفته نمی‌شود.
    const forgetOnlineData = () => {
      requestVersion.current += 1;
      setDocumentSnapshot(null);
      setEquipmentSnapshot(null);
      setVehicleSnapshot(null);
      setGoalSnapshot(null);
      setActivitySnapshot(null);
      setSummarySnapshot(null);
    };
    const reconnect = () => { void reload(); };
    window.addEventListener("offline", forgetOnlineData);
    window.addEventListener("online", reconnect);
    window.addEventListener("goals-changed", reconnect);
    window.addEventListener("activities-changed", reconnect);
    return () => {
      window.removeEventListener("offline", forgetOnlineData);
      window.removeEventListener("online", reconnect);
      window.removeEventListener("goals-changed", reconnect);
      window.removeEventListener("activities-changed", reconnect);
    };
  }, [reload]);

  useEffect(() => {
    setPrefs(DEFAULT_NOTIFICATION_PREFS);
    setDismissed(new Set());
    setJoinRequests([]);
    setDocumentSnapshot(null);
    setEquipmentSnapshot(null);
    setVehicleSnapshot(null);
    setGoalSnapshot(null);
    setActivitySnapshot(null);
    setSummarySnapshot(null);
  }, [member?.id]);

  const setOpen = useCallback((value: boolean) => {
    setOpenState(value);
    if (value) void reload();
  }, [reload]);

  const list = useMemo(
    () =>
      deriveNotifications({
        txs: restricted ? [] : txs,
        bills: restricted ? [] : bills,
        events: restricted ? [] : events,
        joinRequests: restricted ? [] : joinRequests,
        inventory: restricted ? [] : inventory,
        shoppingLists,
        tasks,
        documents,
        equipment,
        vehicles,
        goals,
        activities,
        memberId: member?.id,
        role,
        prefs: activePrefs,
        dismissed,
        todayJ,
      }),
    [
      txs,
      bills,
      events,
      joinRequests,
      inventory,
      shoppingLists,
      tasks,
      documents,
      equipment,
      vehicles,
      goals,
      activities,
      member?.id,
      restricted,
      role,
      activePrefs,
      dismissed,
      todayJ,
    ],
  );

  const dismiss = useCallback(
    async (n: AppNotification) => {
      if (!useCases || !n.dismissible || busy) return;
      setBusy(n.id);
      /* خوش‌بینانه پیش می‌رویم تا مورد بی‌درنگ از فهرست برود؛ اگر سرور رد
         کرد، reload حالتِ راست را برمی‌گرداند. */
      setDismissed((prev) => new Set(prev).add(n.id));
      try {
        await useCases.dismissNotification.execute(n.id);
      } catch {
        await reload();
      } finally {
        setBusy(null);
      }
    },
    [useCases, busy, reload],
  );

  const markOpened = useCallback(async (note: AppNotification) => {
    if (!openingScope || openingContext.current !== openingScope) return;
    const key = notificationOpeningKey(note);
    if (opened.has(key)) return;
    const journal = recordOpening(openingScope, key);
    setOpeningSnapshot({ scope: openingScope, keys: journal.opened });
    if (restricted || !useCases) return;
    try {
      await useCases.openNotification.execute(key);
      const confirmed = confirmOpening(openingScope, key);
      if (openingContext.current === openingScope) setOpeningSnapshot({ scope: openingScope, keys: confirmed.opened });
    } catch { /* The member-scoped pending receipt is retried on the next reload. */ }
  }, [openingScope, useCases, restricted, opened]);

  return {
    list,
    count: list.length,
    canRefresh: !restricted && phase === "ready" && Boolean(useCases && family && member),
    open,
    setOpen,
    busy,
    dismiss,
    reload,
    retrySource: source => reload(true, source),
    opened,
    markOpened,
    joinRequests,
    documents,
    equipment,
    vehicles,
    goals,
    activities,
    onlineSummaryState,
  };
}
import { useHouseholdRefresh } from "@/shared/lib/useHouseholdRefresh";
