import type { FeatureNotice, FeatureState } from "../lib/featurePolicy";
import "./FeatureNotice.css";

export const stateLabels: Record<FeatureState, string> = {
  enabled: /* @copy-text access-enabled */ "فعال",
  disabled: /* @copy-text access-disabled */ "غیرفعال",
  read_only: /* @copy-text access-read-only */ "فقط‌خواندنی",
  restricted: /* @copy-text access-restricted */ "محدود",
  premium: /* @copy-text access-premium */ "پریمیوم",
};
const messages = {
  enabled: /* @copy-text access-no-limit */ "این بخش در دسترس است و پیامی نمایش داده نمی‌شود.",
  disabled: /* @copy-text access-disabled-message */ "این بخش موقتاً غیرفعال است. اطلاعات قبلی شما محفوظ است.",
  restricted: /* @copy-text access-restricted-message */ "دسترسی به این بخش در حال حاضر محدود است.",
  read_only: /* @copy-text access-read-only-message */ "فعلاً فقط می‌توانید اطلاعات را ببینید. تغییرات روی سرور ثبت نمی‌شوند.",
  premium: /* @copy-text access-premium-message */ "برای استفاده از این بخش به دسترسی ویژه نیاز دارید.",
};
export const destinations = {
  close: /* @copy-text access-close */ "بستن",
  home: /* @copy-text access-home */ "رفتن به خانه",
  settings: /* @copy-text access-settings */ "رفتن به تنظیمات",
};
const paths = {
  info: "M12 8v.2M12 11v5M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0",
  clock: "M12 6v6l4 2M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0",
  lock: "M5 10h14v11H5zM8 10V7a4 4 0 1 1 8 0v3M12 14v3",
  star: "M12 2l3 6.5 7 1-5 5 1 7-6-3.5-6 3.5 1-7-5-5 7-1z",
};

export function NoticeBody({ state, notice, act }: {
  state: FeatureState; notice: FeatureNotice; act?: (destination: keyof typeof destinations) => void;
}) {
  const tone = notice.tone ?? (state === "premium" ? "premium" : "info");
  const icon = notice.icon ?? (state === "premium" ? "star" : tone === "maintenance" ? "clock" : "lock");
  const destination = notice.destination ?? "close";
  return <div dir="rtl" className="feature-notice" data-tone={tone}>
    <div className="feature-notice-heading"><svg aria-hidden="true" viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round"><path d={paths[icon]} /></svg>
      <strong>{notice.title ?? stateLabels[state]}</strong></div>
    <p>{notice.message ?? messages[state]}</p>
    <div className="feature-notice-actions">
      <button type="button" disabled={!act || notice.primary_enabled === false} onClick={() => act?.(destination)}>{notice.primary ?? destinations[destination]}</button>
      {(notice.secondary || notice.primary_enabled === false || destination !== "close") &&
        <button type="button" disabled={!act} onClick={() => act?.("close")}>{notice.secondary ?? destinations.close}</button>}
    </div>
  </div>;
}
