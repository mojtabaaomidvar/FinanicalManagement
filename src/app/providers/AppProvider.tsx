/* Context اپ — تأمین use-cases و داده خانواده برای UI */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useRef,
  type ReactNode,
} from "react";
import { isMaintenanceError } from "@/shared/lib/appError";
import { getContainer } from "@/infrastructure/repositories/container";
import { createUseCases, type UseCases } from "@/application/useCases";
import type { ShoppingOfflineEngine } from "@/infrastructure/offline/shoppingOffline";
import { offlineLists, offlineInventory } from "@/domain/shopping/offline.view";
import type { OfflineMutation, OfflineTaskNotificationPrefs, ShoppingOfflineState } from "@/domain/shopping/offline.types";
import type { Task } from "@/domain/task/task.types";
import { useToast } from "./ToastProvider";
import { offlineTasks } from "@/domain/task/task.view";
import type { Member, Family } from "@/domain/family/family.types";
import type { Transaction } from "@/domain/transaction/transaction.types";
import type { Account } from "@/domain/account/account.types";
import type { Subcategory } from "@/domain/category/subcategory.types";
import type { CustomCategory } from "@/domain/category/custom-category.types";
import type { CategoryBudget } from "@/domain/category/category-budget.types";
import type { FamilyEvent } from "@/domain/event/event.types";
import type { Bill } from "@/domain/bill/bill.types";
import { mapAccount, mapEvent, mapMember, mapTransaction, type AccountRow, type EventRow, type MemberRow, type TransactionRow } from "@/infrastructure/repositories/mappers";
import { mapBill, type BillRow } from "@/infrastructure/repositories/billRepository";
import { mapSubcategory, type SubcategoryRow } from "@/infrastructure/repositories/subcategoryRepository";
import { mapCustomCategory, type CustomCategoryRow } from "@/infrastructure/repositories/customCategoryRepository";
import { readHomeData, homeReaders, type HomeStatus, type HomeSource } from "./homeData";
import { readModule, type ModuleRead } from "@/shared/lib/featureAccess";
import type {
  InventoryItem,
  ShoppingList,
} from "@/domain/shopping/shopping.types";

type Phase = "boot" | "auth" | "ready";

interface ShoppingSyncStatus {
  offline: boolean;
  pendingCount: number;
  syncing: boolean;
  lastSyncedAt: string | null;
  storageAvailable: boolean;
  issues: Array<{ operationId: string; message: string; operation: OfflineMutation }>;
}

const emptySync: ShoppingSyncStatus = { offline: false, pendingCount: 0, syncing: false,
  lastSyncedAt: null, storageAvailable: true, issues: [] };
const defaultTaskPrefs: OfflineTaskNotificationPrefs = { enabled: true, tasks_enabled: true, lead_days: 0 };

function syncStatus(state: ShoppingOfflineState): ShoppingSyncStatus {
  return { offline: state.offline, pendingCount: state.pending.length, syncing: state.syncing,
    lastSyncedAt: state.lastSyncedAt, storageAvailable: state.storageAvailable,
    issues: state.issues.map((issue) => ({ operationId: issue.operation.operation_id,
      message: issue.message ?? "این تغییر به بررسی نیاز دارد.", operation: issue.operation })) };
}

interface AppState {
  phase: Phase;
  /** حالت تعمیرات سراسری از پاسخ عمومی سرور؛ صفحهٔ تعمیرات را پیش از ورود و در میانهٔ نشست نشان می‌دهد. */
  maintenance: boolean;
  /** دستیار هوشمند توسط مدیر سامانه فعال است؟ */
  assistantEnabled: boolean;
  refreshPublicConfig: () => Promise<void>;
  member: Member | null;
  family: Family | null;
  members: Member[];
  txs: Transaction[];
  accounts: Account[];
  subcategories: Subcategory[];
  customCategories: CustomCategory[];
  events: FamilyEvent[];
  bills: Bill[];
  billDataStatus: "loading" | "ready" | "error";
  /** §۱.۸ — لیست‌های خرید با اقلامِ نخریده‌شان */
  shoppingLists: ShoppingList[];
  /** §۱.۸ — انبار خانه. این‌جا در حالتِ سراسری است چون اعلانِ کمبودِ §۷
      از آن مشتق می‌شود و نباید منتظرِ بازشدنِ صفحهٔ انبار بماند. */
  inventory: InventoryItem[];
  tasks: Task[];
  taskNotificationPrefs: OfflineTaskNotificationPrefs;
  refreshTasks: () => Promise<ShoppingSyncStatus>;
  budgets: CategoryBudget[];
  budgetDataStatus: "loading" | "ready" | "error";
  /** واحد پول نمایشی کاربر فعلی (v5.8) — شخصی است، نه خانوادگی.
      منبع نمایش است؛ هر پیش‌نویس واحد ورودیِ مستقل و مقدار دقیق دارد. */
  cur: string;
  currencyBusy: boolean;
  changeDisplayCurrency: (next: string) => Promise<void>;
  useCases: UseCases | null;
  refreshData: (options?: { silent?: boolean }) => Promise<void>;
  shoppingSync: ShoppingSyncStatus;
  offlineSession: boolean;
  /** Readiness of the existing data used by the household overview. */
  homeDataStatus: { loading: boolean; incomplete: boolean };
  homeSources: HomeStatus;
  retryHomeSource: (source: keyof HomeStatus) => Promise<void>;
  disabledFeatures: readonly string[];
  discardShoppingChange: (id: string) => Promise<void>;
  retryShoppingSync: () => Promise<void>;
  /** به‌روزرسانی عضو فعلی پس از ذخیره پروفایل */
  updateMember: (m: Member) => void;
  showJoinGuide: boolean;
  dismissJoinGuide: () => void;
  /* فراخوانی پس از ورود موفق */
  onAuthenticated: (r: {
    member: Member;
    family: Family;
    members: Member[];
    firstJoinLogin?: boolean;
  }) => void;
  onLoggedOut: () => void;
}

const AppContext = createContext<AppState | null>(null);

export function AppProvider({ children }: { children: ReactNode }) {
  const { show } = useToast();
  const [phase, setPhase] = useState<Phase>("boot");
  const [joinGuideScope, setJoinGuideScope] = useState<string>();
  const [maintenance, setMaintenance] = useState(false);
  const [assistantEnabled, setAssistantEnabled] = useState(true);
  const [configReady, setConfigReady] = useState(false);
  const maintenanceRef = useRef(false);
  maintenanceRef.current = maintenance;
  const [member, setMember] = useState<Member | null>(null);
  const [family, setFamily] = useState<Family | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [txs, setTxs] = useState<Transaction[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [subcategories, setSubcategories] = useState<Subcategory[]>([]);
  const [customCategories, setCustomCategories] = useState<CustomCategory[]>(
    [],
  );
  const [events, setEvents] = useState<FamilyEvent[]>([]);
  const [bills, setBills] = useState<Bill[]>([]);
  const [billDataStatus, setBillDataStatus] = useState<"loading" | "ready" | "error">("loading");
  const [localBillsScope, setLocalBillsScope] = useState("");
  const [shoppingLists, setShoppingLists] = useState<ShoppingList[]>([]);
  const [inventory, setInventory] = useState<InventoryItem[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [taskNotificationPrefs, setTaskNotificationPrefs] = useState(defaultTaskPrefs);
  const [budgets, setBudgets] = useState<CategoryBudget[]>([]);
  const [budgetDataStatus, setBudgetDataStatus] = useState<"loading" | "ready" | "error">("loading");
  const [useCases, setUseCases] = useState<UseCases | null>(null);
  const [offlineEngine, setOfflineEngine] = useState<ShoppingOfflineEngine | null>(null);
  const [shoppingSync, setShoppingSync] = useState<ShoppingSyncStatus>(emptySync);
  const [offlineSession, setOfflineSession] = useState(false);
  const [homeSnapshot, setHomeSnapshot] = useState<{
    scope: string; loading: boolean; incomplete: boolean; errors: string[]; disabledFeatures: string[];
  } | null>(null);
  const homeScope = `${phase}:${member?.id ?? ""}:${family?.id ?? ""}`;
  const homeRestricted = offlineSession || shoppingSync.offline
    || (typeof navigator !== "undefined" && navigator.onLine === false);
  const [sourceState, setSourceState] = useState<{ scope: string; status: HomeStatus }>();
  /* Only failed sources mark data incomplete. A silent background refresh
     briefly marks sources as loading; counting that as incomplete flashed the
     calendar warning banner and shifted the page on every silent refresh. */
  const sourceFailure = sourceState?.scope === homeScope && Object.values(sourceState.status).some(status => status === "error");
  const homeDataStatus = useMemo(() => phase !== "ready"
    ? { loading: false, incomplete: false }
    : homeRestricted ? { loading: false, incomplete: true }
      : homeSnapshot?.scope === homeScope
        ? { loading: homeSnapshot.loading, incomplete: homeSnapshot.incomplete || sourceFailure || homeSnapshot.errors.length > 0 }
        : { loading: true, incomplete: false }, [phase, homeRestricted, homeSnapshot, homeScope, sourceFailure]);
  const identity = useRef({ phase, memberId: member?.id, familyId: family?.id });
  const currencyEpoch = useRef(0);
  const identityChanged = identity.current.phase !== phase || identity.current.memberId !== member?.id || identity.current.familyId !== family?.id;
  if (identityChanged) currencyEpoch.current += 1;
  const [currencyRequest, setCurrencyRequest] = useState<{ scope: string; unit: string } | null>(null);
  const currencyWriting = useRef<string | null>(null);
  const currencyScope = `${phase}:${member?.familyId ?? ""}:${member?.id ?? ""}:${currencyEpoch.current}`;
  const currencyBusy = currencyRequest?.scope === currencyScope;
  const displayCurrency = currencyBusy ? currencyRequest.unit : member?.currency === "ریال" ? "ریال" : "تومان";
  async function changeDisplayCurrency(next: string) {
    if (phase !== "ready" || !member || !useCases || !["ریال", "تومان"].includes(next) || currencyWriting.current === currencyScope) return;
    const scope = currencyScope, memberId = member.id, familyId = member.familyId, epoch = currencyEpoch.current;
    currencyWriting.current = scope; setCurrencyRequest({ scope, unit: next });
    const current = () => mounted.current && currencyEpoch.current === epoch && identity.current.phase === "ready"
      && identity.current.memberId === memberId && identity.current.familyId === familyId;
    try {
      const updated = await useCases.setCurrency.execute(next);
      if (!current()) return;
      if (updated.id !== memberId || updated.familyId !== familyId) throw new Error("پاسخ تغییر واحد نمایش با حساب شما سازگار نیست.");
      // A currency response must not overwrite a newer profile or another identity.
      setMember(previous => previous?.id === memberId ? { ...previous, currency: updated.currency } : previous);
      setMembers(previous => previous.map(item => item.id === memberId ? { ...item, currency: updated.currency } : item));
    } catch (error) {
      if (current()) show((error instanceof Error ? error.message : "") || "تغییر واحد نمایش ذخیره نشد؛ دوباره تلاش کنید.");
    } finally {
      if (currencyWriting.current === scope) currencyWriting.current = null;
      setCurrencyRequest(previous => previous?.scope === scope ? null : previous);
    }
  }
  const dataGeneration = useRef(0);
  const mounted = useRef(true);
  if (identityChanged) dataGeneration.current += 1;
  identity.current = { phase, memberId: member?.id, familyId: family?.id };

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; dataGeneration.current += 1; };
  }, []);

  const restoreStoredSession = useCallback(async (): Promise<"restored" | "empty" | "maintenance" | "error" | "stale"> => {
    if (!useCases || !offlineEngine) return "stale";
    try {
      const restored = await useCases.restoreSession.execute();
      if (!mounted.current) return "stale";
      if (!restored) return "empty";
      setOfflineSession(Boolean(restored.offline));
      if (!restored.offline) {
        await offlineEngine.initialize({ familyId: restored.family.id, memberId: restored.member.id,
          familyName: restored.family.name, validatedAt: new Date().toISOString() });
        if (!mounted.current) return "stale";
      }
      setMember(restored.member);
      setFamily(restored.family);
      setMembers(restored.members);
      setPhase("ready");
      return "restored";
    } catch (error) {
      if (!mounted.current) return "stale";
      if (isMaintenanceError(error)) {
        setMaintenance(true);
        return "maintenance";
      }
      return "error";
    }
  }, [useCases, offlineEngine]);

  const refreshPublicConfig = useCallback(async () => {
    if (!useCases) return;
    try {
      const config = await useCases.getPublicConfig.execute();
      if (!mounted.current) return;
      setAssistantEnabled(config.assistantEnabled);
      setMaintenance(config.maintenance);
    } catch {
      /* پیکربندی در دسترس نیست؛ وضعیت فعلی حفظ می‌شود و سرور همچنان مرزهای خودش را اعمال می‌کند. */
    }
  }, [useCases]);

  /* راه‌اندازی: container + خواندن پیکربندی عمومی پیش از بازیابی نشست.
     اگر سرور در حالت تعمیرات باشد، نشست دست‌نخورده می‌ماند و پس از پایان
     تعمیرات بدون ورود دوباره بازیابی می‌شود. */
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const c = await getContainer();
      const uc = createUseCases(c);
      if (cancelled) return;
      setUseCases(uc);
      setOfflineEngine(c.shoppingOffline);

      let config: { maintenance: boolean; assistantEnabled: boolean } | null = null;
      try {
        config = await uc.getPublicConfig.execute();
      } catch {
        /* خطای خواندن پیکربندی نباید کاربر را پشت صفحهٔ تعمیرات نگه دارد؛
           اگر واقعاً تعمیرات فعال باشد، پاسخ‌های بعدی سرور همان را اعلام می‌کنند. */
      }
      if (cancelled) return;
      if (config) {
        setAssistantEnabled(config.assistantEnabled);
        setMaintenance(config.maintenance);
      }
      setConfigReady(true);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  /* بازیابی نشست پس از آماده‌شدن پیکربندی؛ اگر تعمیرات فعال باشد آغاز نمی‌شود. */
  const restoreAttempt = useRef(0);
  useEffect(() => {
    if (!configReady || maintenance || phase !== "boot" || !useCases || !offlineEngine) return;
    const attempt = ++restoreAttempt.current;
    let active = true;
    void restoreStoredSession().then(result => {
      if (!active || attempt !== restoreAttempt.current) return;
      if (result === "empty" || result === "error") setPhase("auth");
    });
    return () => { active = false; };
  }, [configReady, maintenance, phase, useCases, offlineEngine, restoreStoredSession]);

  /* شنیدن اعلان‌های سراسری سرویس: تعمیرات یا غیرفعال‌شدن دستیار در میانهٔ استفاده. */
  useEffect(() => {
    const onMaintenance = () => setMaintenance(true);
    const onAssistantDisabled = () => setAssistantEnabled(false);
    window.addEventListener("khaneyar:maintenance", onMaintenance);
    window.addEventListener("khaneyar:assistant-disabled", onAssistantDisabled);
    return () => {
      window.removeEventListener("khaneyar:maintenance", onMaintenance);
      window.removeEventListener("khaneyar:assistant-disabled", onAssistantDisabled);
    };
  }, []);

  /* در حالت تعمیرات، پیکربندی عمومی به‌صورت دوره‌ای و با بازگشت اتصال/فعال‌شدن
     دوباره خوانده می‌شود تا برنامه خودکار و بدون ورود دوباره برگردد. */
  useEffect(() => {
    if (!maintenance || !useCases) return;
    let active = true;
    const check = async () => {
      if (!active || navigator.onLine === false) return;
      try {
        const config = await useCases.getPublicConfig.execute();
        if (!active) return;
        setAssistantEnabled(config.assistantEnabled);
        if (!config.maintenance) setMaintenance(false);
      } catch {
        /* همچنان در انتظار پایان تعمیرات می‌مانیم. */
      }
    };
    const timer = window.setInterval(() => { void check(); }, 15000);
    const onVisible = () => { if (document.visibilityState === "visible") void check(); };
    window.addEventListener("online", check);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("online", check);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [maintenance, useCases]);

  /* پیکربندی عمومی در حالت عادی هم با بازگشت به برنامه تازه می‌شود تا تعمیرات
     یا تغییر دستیار پیش از نخستین خطای درخواست دیده شود. */
  useEffect(() => {
    if (maintenance || !useCases) return;
    let active = true, last = 0;
    const sync = async () => {
      if (!active || navigator.onLine === false) return;
      const now = Date.now();
      if (now - last < 30000) return;
      last = now;
      try {
        const config = await useCases.getPublicConfig.execute();
        if (!active) return;
        setAssistantEnabled(config.assistantEnabled);
        if (config.maintenance) setMaintenance(true);
      } catch {
        /* سیگنال بعدی دوباره تلاش می‌کند. */
      }
    };
    const onVisible = () => { if (document.visibilityState === "visible") void sync(); };
    window.addEventListener("online", sync);
    window.addEventListener("focus", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      active = false;
      window.removeEventListener("online", sync);
      window.removeEventListener("focus", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [maintenance, useCases]);

  useEffect(() => {
    if (!offlineEngine || phase !== "ready") return;
    let active = true, sequence = 0;
    const update = async () => {
      const request = ++sequence;
      const state = await offlineEngine.readState();
      if (!active || sequence !== request) return;
      setShoppingSync(syncStatus(state));
      if (!state.scope) {
        setShoppingLists([]); setInventory([]); setTasks([]); setTaskNotificationPrefs(defaultTaskPrefs); setTxs([]); setAccounts([]);
        setMembers([]); setBills([]); setBudgets([]); setEvents([]);
        setOfflineSession(true); setPhase("auth");
        return;
      }
      if (state.scope.memberId !== member?.id || state.scope.familyId !== family?.id) return;
      setShoppingLists((previous) => {
        const rows = offlineLists(state.view);
        if (state.offline) return rows;
        const details = new Map(previous.flatMap(row => row.items.map(item => [item.id, item] as const)));
        return rows.map(row => ({ ...row, items: row.items.map(item => ({ ...details.get(item.id), ...item,
          price: details.get(item.id)?.price ?? null, transactionId: details.get(item.id)?.transactionId ?? null,
          boughtAt: details.get(item.id)?.boughtAt ?? null, boughtByMemberId: details.get(item.id)?.boughtByMemberId ?? null })) }));
      });
      setInventory(offlineInventory(state.view));
      setTasks(offlineTasks(state.view));
      setTaskNotificationPrefs(state.view.task_notification_prefs ?? defaultTaskPrefs);
      const resources = state.view.resources, references = state.view.references;
      if (Array.isArray(resources?.transactions)) setTxs((resources.transactions as TransactionRow[]).map(mapTransaction));
      if (Array.isArray(resources?.events)) setEvents((resources.events as EventRow[]).map(mapEvent));
      if (Array.isArray(references?.accounts)) setAccounts((references.accounts as AccountRow[]).map(mapAccount));
      if (Array.isArray(references?.members)) setMembers((references.members as MemberRow[]).map(mapMember));
      if (Array.isArray(references?.members)) {
        const own = (references.members as MemberRow[]).find(row => row.id === state.scope!.memberId);
        if (own) setMember(previous => previous?.id === own.id && (previous.name !== own.name || previous.gender !== own.gender
          || previous.birthDate !== own.birth_date || previous.avatarUrl !== own.avatar_url)
          ? { ...previous, name: own.name, gender: own.gender, birthDate: own.birth_date, avatarUrl: own.avatar_url,
            syncVersion: mapMember(own).syncVersion } : previous);
      }
      if (Array.isArray(references?.subcategories)) setSubcategories((references.subcategories as SubcategoryRow[]).map(mapSubcategory));
      if (Array.isArray(references?.categories)) setCustomCategories((references.categories as CustomCategoryRow[]).map(mapCustomCategory));
      if (Array.isArray(resources?.bills)) {
        setBills((resources.bills as BillRow[]).map(mapBill));
        setLocalBillsScope(`${state.scope.familyId}:${state.scope.memberId}`);
      }
      if (state.offline) { setBudgets([]); }
    };
    const unsubscribe = offlineEngine.subscribe(resourcesChanged => {
      void update();
      if (resourcesChanged) window.dispatchEvent(new Event("household-data-changed"));
    });
    void update();
    return () => { active = false; unsubscribe(); };
  }, [offlineEngine, phase, member?.id, family?.id]);

  const retries = useRef(new Map<keyof HomeStatus, number>());
  function sourceHandlers(scope: string) {
    function handler<T>(key: HomeSource, setter: (rows: T[]) => void) {
      return (result: ModuleRead<T[]>) => {
        if (result.status === "ready") setter(result.value);
        if (result.status === "disabled") setter([]);
        if (key === "bills") setBillDataStatus(result.status === "error" ? "error" : "ready");
        if (key === "budgets") setBudgetDataStatus(result.status === "error" ? "error" : "ready");
        setSourceState(prev => prev?.scope === scope ? { scope, status: { ...prev.status, [key]: result.status } } : prev);
      };
    }
    return {
      transactions: handler("transactions", setTxs), calendar: handler("calendar", setEvents),
      shopping: handler("shopping", setShoppingLists), inventory: handler("inventory", setInventory),
      budgets: handler("budgets", setBudgets), bills: handler("bills", setBills),
    };
  }
  async function retryHomeSource(key: keyof HomeStatus) {
    if (!useCases || homeRestricted || phase !== "ready" || sourceState?.status[key] !== "error") return;
    const turn = (retries.current.get(key) ?? 0) + 1;
    retries.current.set(key, turn);
    const generation = dataGeneration.current;
    setSourceState(prev => prev && { ...prev, status: { ...prev.status, [key]: "loading" } });
    if (key === "tasks") {
      const result = await readModule(refreshTasks);
      if (mounted.current && generation === dataGeneration.current && retries.current.get(key) === turn) {
        setSourceState(prev => prev?.scope === homeScope ? { ...prev, status: { ...prev.status, tasks: result.status } } : prev);
      }
      return;
    }
    const readers = homeReaders(useCases), handlers = sourceHandlers(homeScope);
    async function retry<T>(read: () => Promise<T>, apply: (result: ModuleRead<T>) => void) {
      const result = await readModule(read);
      if (!mounted.current || generation !== dataGeneration.current || retries.current.get(key) !== turn || navigator.onLine === false) return;
      apply(result);
      setHomeSnapshot(prev => prev?.scope === homeScope ? { ...prev,
        disabledFeatures: result.status === "disabled" ? [...prev.disabledFeatures, key] : prev.disabledFeatures,
        errors: result.status === "error" ? prev.errors : prev.errors.filter(name => name !== key),
      } : prev);
    }
    switch (key) {
      case "bills": return retry(readers.bills, handlers.bills);
      case "calendar": return retry(readers.calendar, handlers.calendar);
      case "inventory": return retry(readers.inventory, handlers.inventory);
      case "shopping": return retry(readers.shopping, handlers.shopping);
      case "budgets": return retry(readers.budgets, handlers.budgets);
      case "transactions": return retry(readers.transactions, handlers.transactions);
    }
  }

  const refreshData = useMemo(
    () => async (options?: { silent?: boolean }) => {
      if (!useCases) return;
      if (maintenanceRef.current) return;
      const actor = identity.current;
      const request = ++dataGeneration.current;
      const requestScope = `${actor.phase}:${actor.memberId ?? ""}:${actor.familyId ?? ""}`;
      const errors: string[] = [];
      const loading: HomeStatus = { transactions: "loading", bills: "loading", calendar: "loading", shopping: "loading", inventory: "loading", budgets: "loading", tasks: "loading" };
      setSourceState({ scope: requestScope, status: loading });
      if (!options?.silent) {
        setHomeSnapshot(previous => ({ scope: requestScope, loading: true, incomplete: false, errors: [],
          disabledFeatures: previous?.scope === requestScope ? previous.disabledFeatures : [] }));
        setBillDataStatus("loading"); setBudgetDataStatus("loading");
      }
      let incomplete = !offlineEngine;
      let disabledFeatures: string[] = [];
      if (!options?.silent) setEvents((rows) => rows.filter((row) => row.kind !== "activity"));
      const stillCurrent = () => mounted.current && dataGeneration.current === request && navigator.onLine !== false
        && identity.current.phase === actor.phase
        && identity.current.memberId === actor.memberId && identity.current.familyId === actor.familyId;
      try {
        const cached = await offlineEngine?.refresh().catch(() => undefined);
        if (!stillCurrent()) return;
        if (cached) {
          if (!cached.scope || cached.scope.memberId !== actor.memberId || cached.scope.familyId !== actor.familyId) {
            incomplete = true;
            setSourceState(undefined);
            return;
          }
          incomplete = incomplete || cached.offline;
          setShoppingSync(syncStatus(cached));
          if (cached.offline || cached.pending.length) setShoppingLists((previous) => {
            const rows = offlineLists(cached.view);
            if (cached.offline) return rows;
            const prices = new Map(previous.flatMap((row) => row.items.map((item) => [item.id, item.price] as const)));
            return rows.map((row) => ({ ...row, items: row.items.map((item) => ({ ...item, price: prices.get(item.id) ?? null })) }));
          });
          setInventory(offlineInventory(cached.view));
          setTasks(offlineTasks(cached.view));
          setTaskNotificationPrefs(cached.view.task_notification_prefs ?? defaultTaskPrefs);
          if (cached.offline || !cached.scope) return;
        }

        setSourceState({ scope: requestScope, status: { ...loading, tasks: cached ? "ready" : "error" } });
        const reads = await readHomeData(useCases, !options?.silent, stillCurrent, sourceHandlers(requestScope));
        if (!stillCurrent()) return;
        errors.push(...Object.keys(reads).filter(key => !(key in loading) && reads[key as keyof typeof reads].status === "error"));
        disabledFeatures = Object.entries(reads).filter(([, result]) => result.status === "disabled").map(([name]) => name);
        const apply = <T,>(result: ModuleRead<T>, set: (value: T) => void, empty: T) => {
          if (result.status === "ready") set(result.value);
          else if (result.status === "disabled") set(empty);
        };
        if (reads.family.status === "ready") setFamily(reads.family.value);
        apply(reads.members, setMembers, []);
        apply(reads.accounts, setAccounts, []);
        apply(reads.subcategories, setSubcategories, []);
        apply(reads.categories, setCustomCategories, []);
        const current = await useCases.restoreSession.execute();
        if (!current || current.offline) incomplete = true;
        if (stillCurrent() && current && !current.offline) {
          const local = await offlineEngine?.readState();
          if (!stillCurrent()) return;
          if (!local?.pending.some(entry => entry.operation.kind === "resource.write" && entry.operation.payload.resource === "profiles")) setMember(current.member);
          setOfflineSession(false);
        }
      } catch (error) {
        incomplete = true;
        if (stillCurrent()) {
          setSourceState(prev => prev && { ...prev, status: Object.fromEntries(Object.entries(prev.status)
            .map(([key, value]) => [key, value === "loading" ? "error" : value])) });
          setBillDataStatus("error"); setBudgetDataStatus("error");
        }
        /* تعمیرات نشست را باطل نمی‌کند؛ صفحهٔ تعمیرات نمایش داده می‌شود و پس از
           پایان آن داده‌ها بدون ورود دوباره تازه می‌شوند. */
        if (isMaintenanceError(error)) {
          setMaintenance(true);
          return;
        }
        throw error;
      } finally {
        if (stillCurrent()) setHomeSnapshot({ scope: requestScope, loading: false, incomplete, errors: [...errors], disabledFeatures });
      }
    },
    [useCases, offlineEngine],
  );

  /* پایان تعمیرات: نشست‌دارها داده‌ها را تازه می‌کنند و اگر کاربر درست پیش از
     تعمیرات وارد شده بود، نشست ذخیره‌شده بدون ورود دوباره بازیابی می‌شود. */
  const previousMaintenance = useRef(maintenance);
  const recoveryNeeded = useRef(false);
  useEffect(() => {
    const wasMaintenance = previousMaintenance.current;
    previousMaintenance.current = maintenance;
    if (maintenance) {
      if (phase === "auth" || phase === "ready") recoveryNeeded.current = true;
      return;
    }
    if (!wasMaintenance || !recoveryNeeded.current) return;
    recoveryNeeded.current = false;
    if (phase === "ready") {
      void refreshData().catch(() => undefined);
    } else if (phase === "auth" && useCases && offlineEngine) {
      const attempt = ++restoreAttempt.current;
      void restoreStoredSession().then(result => {
        if (attempt !== restoreAttempt.current) return;
        if (result === "empty" || result === "error") setPhase("auth");
      });
    }
  }, [maintenance, phase, useCases, offlineEngine, refreshData, restoreStoredSession]);

  useEffect(() => {
    const disconnect = () => { dataGeneration.current += 1; setSourceState(undefined); setHomeSnapshot(null); };
    const reconnect = () => { void refreshData().catch(() => undefined); };
    window.addEventListener("offline", disconnect);
    window.addEventListener("online", reconnect);
    return () => {
      window.removeEventListener("offline", disconnect);
      window.removeEventListener("online", reconnect);
    };
  }, [refreshData]);

  useEffect(() => { setEvents([]); setHomeSnapshot(null); }, [phase, member?.id, family?.id]);

  const refreshTasks = useMemo(
    () => async () => {
      if (!offlineEngine) throw new Error("اطلاعات کارها هنوز آماده نیست.");
      const actor = identity.current;
      const state = await offlineEngine.readState();
      if (identity.current.phase !== actor.phase || identity.current.memberId !== actor.memberId
        || identity.current.familyId !== actor.familyId) throw new Error("نشست تغییر کرده است؛ دوباره وارد شوید.");
      if (!state.scope || state.scope.memberId !== actor.memberId || state.scope.familyId !== actor.familyId) {
        throw new Error(state.issues[0]?.message ?? "برای ادامه دوباره وارد شوید.");
      }
      setShoppingSync(syncStatus(state));
      setTasks(offlineTasks(state.view));
      setTaskNotificationPrefs(state.view.task_notification_prefs ?? defaultTaskPrefs);
      void offlineEngine.sync({ respectBackoff: true }).catch(() => undefined);
      return syncStatus(state);
    },
    [offlineEngine],
  );

  useEffect(() => {
    if (phase !== "ready" || !member || !family || offlineSession) return;
    let active = true, stop: (() => void) | undefined;
    const actor = identity.current;
    void getContainer().then(container => {
      if (!active) return;
      stop = container.watchHouseholdChanges(async () => {
        if (!active || identity.current.phase !== actor.phase || identity.current.memberId !== actor.memberId
          || identity.current.familyId !== actor.familyId) return;
        await refreshData({ silent: true });
        if (active && identity.current.memberId === actor.memberId && identity.current.familyId === actor.familyId) {
          window.dispatchEvent(new Event("household-data-changed"));
        }
      });
    });
    return () => { active = false; stop?.(); };
  }, [phase, member?.id, family?.id, offlineSession, refreshData]);

  const wasOffline = useRef(false);
  const reconnecting = useRef(false);
  useEffect(() => {
    if (shoppingSync.offline) wasOffline.current = true;
    if (phase !== "ready" || shoppingSync.offline || shoppingSync.syncing || reconnecting.current) return;
    if (!wasOffline.current && !offlineSession) return;
    wasOffline.current = false;
    reconnecting.current = true;
    void refreshData().catch(() => undefined).finally(() => { reconnecting.current = false; });
  }, [phase, shoppingSync.offline, shoppingSync.syncing, offlineSession, refreshData]);

  const value = useMemo<AppState>(
    () => ({
      phase,
      maintenance,
      assistantEnabled,
      refreshPublicConfig,
      member,
      family,
      members,
      txs,
      accounts,
      subcategories,
      customCategories,
      events,
      budgets,
      budgetDataStatus: homeRestricted ? "error" : homeSnapshot?.scope === homeScope ? budgetDataStatus : "loading",
      bills,
       billDataStatus: localBillsScope === `${family?.id}:${member?.id}` ? "ready"
         : homeRestricted ? "error" : homeSnapshot?.scope === homeScope ? billDataStatus : "loading",
      shoppingLists,
      inventory,
      tasks,
      taskNotificationPrefs,
      refreshTasks,
      cur: displayCurrency,
      currencyBusy,
      changeDisplayCurrency,
      useCases,
      refreshData,
      shoppingSync,
      offlineSession,
      homeDataStatus,
      homeSources: !homeRestricted && sourceState?.scope === homeScope ? sourceState.status : {},
      retryHomeSource,
      disabledFeatures: !homeRestricted && homeSnapshot?.scope === homeScope ? homeSnapshot.disabledFeatures : [],
      discardShoppingChange: async (id) => { await offlineEngine?.discard(id); },
      retryShoppingSync: async () => { await refreshData(); },
      /* هر عضو به‌روزشده‌ای را می‌پذیرد؛ member فعلی فقط وقتی جابه‌جا
         می‌شود که همان عضو باشد — وگرنه ویرایش عضو دیگر توسط مدیر،
         هویت کاربر جاری را عوض می‌کرد */
      updateMember: (m: Member) => {
        setMember((prev) => (prev?.id === m.id ? m : prev));
        setMembers((prev) => prev.map((x) => (x.id === m.id ? m : x)));
      },
      showJoinGuide: joinGuideScope === homeScope,
      dismissJoinGuide: () => setJoinGuideScope(undefined),
      onAuthenticated: (r) => {
        void (async () => {
          await offlineEngine?.initialize({ familyId: r.family.id, memberId: r.member.id,
            familyName: r.family.name, validatedAt: new Date().toISOString() });
          setJoinGuideScope(r.firstJoinLogin ? `ready:${r.member.id}:${r.family.id}` : undefined);
          setOfflineSession(false); setMember(r.member); setFamily(r.family);
          setMembers(r.members); setPhase("ready");
        })();
      },
      onLoggedOut: () => {
        setJoinGuideScope(undefined);
        identity.current = { phase: "auth", memberId: undefined, familyId: undefined };
        setMember(null);
        setHomeSnapshot(null);
        setFamily(null);
        setMembers([]);
        setTxs([]);
        setAccounts([]);
        setSubcategories([]);
        setCustomCategories([]);
        setEvents([]);
        setBudgets([]);
        setBudgetDataStatus("loading");
        setBills([]);
        setBillDataStatus("loading");
        setLocalBillsScope("");
        setShoppingLists([]); setInventory([]); setTasks([]); setTaskNotificationPrefs(defaultTaskPrefs); setShoppingSync(emptySync); setOfflineSession(false);
        setPhase("auth");
      },
    }),
    [
      phase,
      maintenance,
      assistantEnabled,
      refreshPublicConfig,
      member,
      family,
      members,
      txs,
      accounts,
      subcategories,
      customCategories,
      events,
      budgets,
      bills,
      billDataStatus,
      localBillsScope,
      budgetDataStatus,
      homeRestricted,
      homeScope,
      joinGuideScope,
      homeSnapshot,
      sourceState,
      shoppingLists,
      inventory,
      tasks,
      taskNotificationPrefs,
      refreshTasks,
      useCases,
      refreshData,
      offlineEngine,
      shoppingSync,
      offlineSession,
      homeDataStatus,
      displayCurrency,
      currencyBusy,
    ],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppState {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp باید داخل AppProvider استفاده شود");
  return ctx;
}
