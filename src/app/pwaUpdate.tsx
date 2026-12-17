/* مدیریت به‌روزرسانی PWA — تشخیص نسخه جدید در انتظار و اعمال آن
   registerType=prompt: SW جدید نصب می‌شود ولی تا تایید کاربر فعال نمی‌شود

   نکته مهم درباره اپ اندروید: در capacitor.config.ts مقدار server.url ست
   شده، یعنی WebView مستقیم همان سایت دپلوی‌شده را لود می‌کند (OTA). پس
   دقیقاً همین مسیر سرویس‌ورکر است که آپدیت اپ نیتیو را می‌رساند و نباید
   خاموش باشد. قبلاً اینجا یک گارد isNativeApp() بود که کل تشخیص را در اپ
   می‌بست و باعث می‌شد اپ اندروید هیچ‌وقت نسخه تازه را نبیند. */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  useRef,
  type ReactNode,
} from "react";
import { APP_VERSION } from "@/shared/config/version";
import { rememberReleaseUpdate } from "@/features/release-history/update-notice";

export interface PwaUpdateState {
  /** نسخه جدید نصب‌شده و منتظر فعال‌سازی است */
  updateReady: boolean;
  /** فعال‌سازی نسخه جدید و بارگذاری مجدد صفحه */
  applyUpdate: () => void;
  /** بررسی دستی (برای صفحه تنظیمات) */
  checkForUpdate: () => Promise<boolean>;
}

/* اپ نیتیو معمولاً ریلود نمی‌شود و فقط از پس‌زمینه برمی‌گردد؛ ولی هر
   بازگشت هم نباید یک درخواست شبکه بزند */
const RESUME_CHECK_GAP_MS = 60_000;
/* اگر پیام فعال‌سازی بی‌پاسخ بماند، دکمه برای تلاش دوباره آزاد می‌شود؛
   اما بارگیری فقط پس از کنترل واقعی نسخه تازه انجام می‌شود. */
const APPLY_TIMEOUT_MS = 10_000;

export function usePwaUpdate(): PwaUpdateState {
  const [updateReady, setUpdateReady] = useState(false);
  const applying = useRef(false);
  const initialController = useRef<ServiceWorker | null>(null);

  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    if (initialController.current === null) {
      initialController.current = navigator.serviceWorker.controller;
    }

    let cancelled = false;
    let registration: ServiceWorkerRegistration | undefined;
    let lastCheck = 0;

    function markWaiting(reg: ServiceWorkerRegistration) {
      if (!cancelled && reg.waiting && navigator.serviceWorker.controller) {
        setUpdateReady(true);
      }
    }

    function watchInstalling(reg: ServiceWorkerRegistration) {
      const sw = reg.installing;
      if (!sw) return;
      sw.addEventListener("statechange", () => {
        if (sw.state === "installed") markWaiting(reg);
      });
    }

    async function setup() {
      let reg = await navigator.serviceWorker.getRegistration();
      if (!reg) {
        try {
          reg = await navigator.serviceWorker.ready;
        } catch {
          return;
        }
      }
      if (cancelled) return;
      registration = reg;

      markWaiting(reg);
      reg.addEventListener("updatefound", () => watchInstalling(reg));
      watchInstalling(reg);

      /* هر بار بازشدن برنامه، نسخه منتشرشده بررسی می‌شود. */
      lastCheck = Date.now();
      try {
        await reg.update();
        markWaiting(reg);
      } catch {
        /* بررسی نسخه نباید مانع بازشدن برنامه شود. */
      }
    }

    /** بازگشت از پس‌زمینه — تنها فرصت واقعی اپ نیتیو برای دیدن نسخه تازه */
    function onVisible() {
      if (document.visibilityState !== "visible") return;
      const now = Date.now();
      if (now - lastCheck < RESUME_CHECK_GAP_MS) return;
      lastCheck = now;
      void (async () => {
        const reg =
          registration ?? (await navigator.serviceWorker.getRegistration());
        if (!reg || cancelled) return;
        registration = reg;
        try {
          await reg.update();
        } catch {
          return;
        }
        markWaiting(reg);
      })();
    }

    void setup();
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  const applyUpdate = useCallback(() => {
    if (applying.current) return;
    applying.current = true;
    void (async () => {
      const reg = await navigator.serviceWorker.getRegistration();
      const controller = navigator.serviceWorker.controller;
      if (!reg || !controller) {
        applying.current = false;
        setUpdateReady(false);
        return;
      }

      const waiting = reg.waiting;
      if (!waiting) {
        applying.current = false;
        const previous = initialController.current;
        if (previous && controller !== previous) {
          /* فعال‌سازی پس از پایان مهلت انجام شد؛ اکنون یک بار بارگیری کن. */
          location.reload();
        } else {
          setUpdateReady(false);
        }
        return;
      }
      /* نگه‌داشتن مقادیر غیرتهی برای closureهای hoistشده */
      const targetReg: ServiceWorkerRegistration = reg;
      const targetWorker: ServiceWorker = waiting;
      try { rememberReleaseUpdate(APP_VERSION, window.localStorage); } catch { /* Storage may be disabled. */ }

      let settled = false;
      let reloaded = false;
      let timer: number | undefined;

      function cleanup() {
        navigator.serviceWorker.removeEventListener("controllerchange", onControllerChange);
        targetWorker.removeEventListener("statechange", onStateChange);
        if (timer !== undefined) window.clearTimeout(timer);
      }
      function reloadOnceControlled() {
        if (reloaded || settled) return;
        const current = navigator.serviceWorker.controller;
        if (!current || current === controller) return;
        reloaded = true;
        cleanup();
        location.reload();
      }
      function onControllerChange() {
        reloadOnceControlled();
      }
      function onStateChange() {
        if (targetWorker.state === "redundant") {
          if (reloaded) return;
          settled = true;
          cleanup();
          applying.current = false;
          setUpdateReady(Boolean(targetReg.waiting) && Boolean(navigator.serviceWorker.controller));
          return;
        }
        reloadOnceControlled();
      }

      navigator.serviceWorker.addEventListener("controllerchange", onControllerChange);
      targetWorker.addEventListener("statechange", onStateChange);

      /* هرگز روی تایمر بارگیری نکن: فقط وقتی نسخه تازه واقعاً کنترل این تب را
         گرفت. اگر فعال‌سازی بی‌پاسخ ماند، دکمه برای تلاش دوباره آزاد می‌شود. */
      timer = window.setTimeout(() => {
        if (reloaded) return;
        settled = true;
        cleanup();
        applying.current = false;
      }, APPLY_TIMEOUT_MS);

      targetWorker.postMessage({ type: "SKIP_WAITING" });
      onStateChange();
    })();
  }, []);

  const checkForUpdate = useCallback(async () => {
    if (!("serviceWorker" in navigator)) throw new Error("Service worker unavailable");
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg) throw new Error("Registration unavailable");
    if (!reg.waiting) await reg.update();

    /* آپدیت async نصب می‌شود؛ اگر waiting بود همین حالا خبر بده */
    if (reg.waiting && navigator.serviceWorker.controller) {
      setUpdateReady(true);
      return true;
    }

    /* reg.update() فقط دانلود را شروع می‌کند. اگر همین‌جا برگردیم، وقتی
       نسخه تازه هنوز در حال نصب است می‌گوییم «آخرین نسخه را دارید» —
       که دقیقاً همان حس «آپدیت را نشناخت» را می‌دهد. پس تا پایان نصب
       صبر می‌کنیم (با سقف زمانی تا روی شبکه کند گیر نکنیم). */
    const installing = reg.installing;
    if (!installing) return false;
    /* تایپ غیرnull جدا نگه داشته می‌شود چون narrowing داخل function
       declaration (که hoist می‌شود) حفظ نمی‌شود */
    const sw: ServiceWorker = installing;

    const installed = await new Promise<boolean>((resolve) => {
      let settled = false;
      const finish = (v: boolean) => {
        if (settled) return;
        settled = true;
        sw.removeEventListener("statechange", onState);
        clearTimeout(timer);
        resolve(v);
      };
      function onState() {
        if (sw.state === "installed") finish(true);
        else if (sw.state === "redundant") finish(false);
      }
      const timer = setTimeout(() => finish(false), 10_000);
      sw.addEventListener("statechange", onState);
      onState();
    });

    if (installed && reg.waiting && navigator.serviceWorker.controller) {
      setUpdateReady(true);
      return true;
    }
    throw new Error("Update installation not confirmed");
  }, []);

  return { updateReady, applyUpdate, checkForUpdate };
}

/* ── کانتکست — یک نمونه مشترک برای کل اپ ── */

const PwaUpdateCtx = createContext<PwaUpdateState | null>(null);

export function PwaUpdateProvider({ children }: { children: ReactNode }) {
  const value = usePwaUpdate();
  return (
    <PwaUpdateCtx.Provider value={value}>{children}</PwaUpdateCtx.Provider>
  );
}

export function usePwaUpdateState(): PwaUpdateState {
  const v = useContext(PwaUpdateCtx);
  if (!v) throw new Error("PwaUpdateProvider missing");
  return v;
}
