import { noticeLimits, validNotice, type FeatureNotice, type FeatureState } from "@/shared/lib/featurePolicy";
import { destinations, NoticeBody } from "@/shared/ui/FeatureNotice";
import { localTime, utcTime } from "./noticeSettings";

const textLabels = {
  title: /* @copy-text notice-form-title */ "عنوان پیام",
  message: /* @copy-text notice-form-message */ "متن پیام",
  primary: /* @copy-text notice-form-primary */ "متن دکمهٔ اصلی",
  secondary: /* @copy-text notice-form-secondary */ "متن دکمهٔ بستن (اختیاری)",
};

export function NoticeFields({ label, state, notice, change, readOnly }: {
  label: string; state: FeatureState; notice: FeatureNotice; change: (value: FeatureNotice) => void; readOnly: boolean;
}) {
  const set = (key: keyof FeatureNotice, value?: string | boolean) => change({ ...notice, [key]: value === "" ? undefined : value });
  const intervalError = notice.starts_at && notice.ends_at && Date.parse(notice.ends_at) <= Date.parse(notice.starts_at);
  const invalid = !validNotice(notice);
  return <details className="mg-feature-notice" data-invalid={invalid || undefined}>
    <summary>پیام و زمان‌بندی {label}{invalid ? " (نیاز به اصلاح)" : null}</summary>
    <fieldset disabled={readOnly}>
      <legend>{label}</legend>
      <p className="mg-hint">زمان‌ها به وقت این دستگاه‌اند. اگر شروع یا پایان را خالی بگذارید، آن سمت بازه محدودیتی ندارد. بیرون از بازه، بخش فعال است.</p>
      <div className="mg-form-grid">
        <label>شروع محدودیت<input type="datetime-local" step="1" dir="ltr" value={localTime(notice.starts_at)} onChange={e => set("starts_at", utcTime(e.target.value))} /></label>
        <label>پایان محدودیت<input type="datetime-local" step="1" dir="ltr" value={localTime(notice.ends_at)} onChange={e => set("ends_at", utcTime(e.target.value))} /></label>
        {(Object.keys(textLabels) as (keyof typeof textLabels)[]).map(key => <label key={key}>{textLabels[key]}
          <input value={notice[key] ?? ""} maxLength={noticeLimits[key]} onChange={e => set(key, e.target.value)} />
        </label>)}
        <label>نوع پیام<select value={notice.tone ?? ""} onChange={e => set("tone", e.target.value)}>
          <option value="">پیش‌فرض</option><option value="info">اطلاع‌رسانی</option><option value="warning">هشدار</option><option value="maintenance">تعمیرات</option><option value="premium">پریمیوم</option>
        </select></label>
        <label>نماد<select value={notice.icon ?? ""} onChange={e => set("icon", e.target.value)}>
          <option value="">پیش‌فرض</option><option value="info">اطلاعات</option><option value="clock">ساعت</option><option value="lock">قفل</option><option value="star">ستاره</option>
        </select></label>
        <label>مقصد دکمهٔ اصلی<select value={notice.destination ?? "close"} onChange={e => set("destination", e.target.value)}>
          {Object.entries(destinations).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </select></label>
      </div>
      <label className="mg-check"><input type="checkbox" checked={notice.primary_enabled !== false} onChange={e => set("primary_enabled", e.target.checked)} />دکمهٔ اصلی فعال باشد</label>
      <label className="mg-check"><input type="checkbox" checked={notice.show_in_menu !== false} onChange={e => set("show_in_menu", e.target.checked)} />هنگام محدودیت در منو نمایش داده شود</label>
      <button type="button" onClick={() => change({})}>بازنشانی پیام و زمان‌بندی</button>
    </fieldset>
    {invalid ? <p className="mg-error" role="alert" tabIndex={-1}>{intervalError
      ? "پایان محدودیت باید بعد از شروع باشد." : "زمان و متن را بررسی کنید. متن نباید فقط فاصله، علامت کوچک‌تر یا بزرگ‌تر یا نویسهٔ کنترلی داشته باشد."}</p>
      : <><p className="mg-hint">پیش‌نمایش هنگام محدودیت</p>
        {state === "enabled" ? <p>این بخش فعال است. برای دیدن پیام، وضعیت محدودیت را انتخاب کنید.</p> : <NoticeBody state={state} notice={notice} />}</>}
  </details>;
}

export function NoticeReview({ state, notice }: { state: FeatureState; notice: FeatureNotice }) {
  return <div className="mg-notice-review">
    <p>{notice.show_in_menu === false ? "پنهان در منو هنگام محدودیت" : "نمایش در منو هنگام محدودیت"}</p>
    <p>شروع: <bdi>{localTime(notice.starts_at) || "بدون محدودیت"}</bdi></p>
    <p>پایان: <bdi>{localTime(notice.ends_at) || "بدون محدودیت"}</bdi></p>
    <p>{notice.primary_enabled === false ? "دکمهٔ اصلی غیرفعال است" : destinations[notice.destination ?? "close"]}</p>
    {state !== "enabled" && <NoticeBody state={state} notice={notice} />}
  </div>;
}
