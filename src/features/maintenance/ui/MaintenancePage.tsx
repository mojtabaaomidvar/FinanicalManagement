import { useState } from "react";
import { CourtyardMark } from "@/shared/ui/CourtyardLoader";
import "./MaintenancePage.css";

/* صفحهٔ تعمیرات سراسری — پیش از ورود و در میانهٔ نشست، بدون پاک‌کردن نشست کاربر. */
export function MaintenancePage({ onRetry }: { onRetry: () => Promise<void> }) {
  const [checking, setChecking] = useState(false);
  const [checked, setChecked] = useState(false);

  async function retry() {
    if (checking) return;
    setChecking(true);
    try {
      await onRetry();
      setChecked(true);
    } finally {
      setChecking(false);
    }
  }

  return (
    <main className="maintenance-page" dir="rtl">
      <div className="maintenance-ambient" aria-hidden="true">
        <span className="maintenance-orb maintenance-orb-one" />
        <span className="maintenance-orb maintenance-orb-two" />
        <span className="maintenance-orb maintenance-orb-three" />
      </div>

      <section className="maintenance-card" aria-labelledby="maintenance-title">
        <div className="maintenance-mark" aria-hidden="true">
          <CourtyardMark />
        </div>

        <div className="maintenance-notice" role="status" aria-live="polite" aria-atomic="true">
          <p className="maintenance-eyebrow">خانه‌یار</p>
          <h1 id="maintenance-title">خانه‌یار کمی استراحت می‌کند</h1>
          <p className="maintenance-lead">
            در حال انجام تعمیرات برنامه هستیم تا تجربه‌ای بهتر و پایدارتر برای خانهٔ شما بسازیم.
            اطلاعات و حساب شما دست‌نخورده می‌ماند و پس از پایان تعمیرات، خودکار به برنامه برمی‌گردید.
          </p>
          <ul className="maintenance-points">
            <li>نیازی به ورود دوباره نیست.</li>
            <li>داده‌های خانواده و تراکنش‌ها حفظ شده است.</li>
            <li>اگر وسط کار بودید، همان‌جا ادامه می‌دهید.</li>
          </ul>
        </div>

        <div className="maintenance-actions">
          <button type="button" className="maintenance-retry" onClick={() => void retry()} disabled={checking}>
            {checking ? "در حال بررسی…" : "بررسی دوباره"}
          </button>
          <p className="maintenance-footnote" role="status" aria-live="polite">
            {checked
              ? "هنوز در حال تعمیرات هستیم؛ کمی بعد دوباره بررسی می‌کنیم."
              : "این صفحه هر چند لحظه یک‌بار خودش به‌روز می‌شود."}
          </p>
        </div>
      </section>

      <p className="maintenance-signature">آرامش خانهٔ شما، هدف ماست</p>
    </main>
  );
}
