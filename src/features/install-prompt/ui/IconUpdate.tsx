import { useEffect, useState } from "react";
import { usePwaUpdateState } from "@/app/pwaUpdate";
import { acknowledgeIcon, detectPlatform, iconSeenKey, iconVersion, needsIconNotice, runsAsPwa } from "../model/useInstallPrompt";
import "./IconUpdate.css";

export function IconUpdate({ settings = false }: { settings?: boolean }) {
  const { updateReady } = usePwaUpdateState();
  const [pending, setPending] = useState(needsIconNotice);
  useEffect(() => {
    if (!pending || settings) return;
    function onStorage(event: StorageEvent) {
      if (event.key === iconSeenKey && event.newValue === iconVersion) setPending(false);
    }
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [pending, settings]);
  if (!runsAsPwa() || (!settings && (!pending || updateReady))) return null;
  const platform = detectPlatform();
  return (
    <section className="icon-update">
      {!settings && <>
        <div className="icon-update-heading">
          <img src="/khaneyar-mark.svg" alt="" width="44" height="44" />
          <strong>نشان خانه‌یار تغییر کرده است</strong>
        </div>
        <p>اگر هنوز نشان قبلی را می‌بینید، راهنمای به‌روزرسانی را باز کنید.</p>
      </>}
      <details>
        <summary>راهنمای به‌روزرسانی نشان</summary>
        {platform === "ios" ? (
          <p>خانه‌یار را در سافاری باز کنید. از منوی اشتراک‌گذاری، «افزودن به صفحهٔ اصلی» را انتخاب کنید. پیش از کنار گذاشتن میانبر قبلی، ورود و همگام‌سازی اطلاعات را در میانبر جدید بررسی کنید.</p>
        ) : platform === "android" ? (
          <p>با اتصال به اینترنت، خانه‌یار را ببندید و دوباره از صفحهٔ اصلی باز کنید. تغییر نشان ممکن است کمی طول بکشد. اگر مرورگر برای تغییر نشان تأیید خواست، نشان جدید را بررسی و تأیید کنید.</p>
        ) : (
          <p>خانه‌یار را از میانبر دسکتاپ باز کنید. در منوی سه‌نقطهٔ پنجرهٔ برنامه، اگر پیشنهاد تغییر نشان را دیدید، آن را بررسی و تأیید کنید. سپس همهٔ پنجره‌های خانه‌یار را ببندید و برنامه را دوباره باز کنید.</p>
        )}
      </details>
      {!settings && <button type="button" className="btn-secondary" onClick={() => {
        acknowledgeIcon();
        setPending(false);
      }}>متوجه شدم</button>}
    </section>
  );
}
