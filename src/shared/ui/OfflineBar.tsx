/* §۸.۶ — وضعیت اتصال و مرز کنش‌های مجاز آفلاین.
   نوار لمس محتوا را نمی‌گیرد؛ وضعیت صف در صفحات خرید، انبار و کارهای خانه است. */

import { useOnline } from "@/shared/lib/useOnline";

export function OfflineBar({ onOpenReleaseHistory }: { onOpenReleaseHistory?: () => void } = {}) {
  const online = useOnline();
  if (online) return null;

  return (
    <div className="offline-bar" role="status" aria-live="polite">
      <svg aria-hidden="true">
        <use href="#i-alert" />
      </svg>
      <div>
        <b>اتصال اینترنت نیست</b>
        <p>
          اطلاعات ذخیره‌شدهٔ بخش‌های آماده روی این دستگاه در دسترس است؛ تغییرهای مجاز پس از اتصال همگام می‌شوند.
          پرداخت‌های نیازمند تأیید، فایل‌ها و مدیریت دسترسی اعضا به اتصال نیاز دارند.
        </p>
        {onOpenReleaseHistory ? <button type="button" className="btn-ghost" onClick={onOpenReleaseHistory}>تاریخچهٔ نسخه‌ها</button> : null}
      </div>
    </div>
  );
}
