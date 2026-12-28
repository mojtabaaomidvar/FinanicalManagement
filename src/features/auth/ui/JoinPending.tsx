import { OwnSupportCode } from "@/pages/SettingsPage/OwnSupportCode";
import { CourtyardMark } from "@/shared/ui/CourtyardLoader";

interface JoinPendingProps {
  familyName?: string;
  supportCode?: string;
  onLogin: () => void;
}

export function JoinPending({ familyName, supportCode, onLogin }: JoinPendingProps) {
  return (
    <section className="page active auth-screen join-confirmation">
      <div className="auth-hero">
        <div className="auth-art">
          <CourtyardMark />
        </div>
      </div>
      <div className="auth-otp auth-pending">
        <h2>درخواست شما ثبت شد</h2>
        <p className="auth-note" role="status">
          {familyName
            ? `درخواست عضویت شما در خانواده «${familyName}» برای مدیر خانواده فرستاده شد.`
            : "درخواست عضویت شما برای مدیر خانواده فرستاده شد."}
        </p>
        <div className="prereg-banner">
          پس از تأیید مدیر خانواده، با همین شماره موبایل و رمزی که انتخاب کردید وارد شوید.
        </div>
        <div className="join-suggestions">
          <h3>آشنایی با خانه‌یار</h3>
          <p>در اولین ورود، یک تور کوتاه بخش‌های در دسترس شما را معرفی می‌کند. هر وقت خواستید می‌توانید تور را رد کنید.</p>
        </div>
        <button type="button" className="auth-submit" onClick={onLogin}>
          بازگشت به ورود
        </button>
        {supportCode && <OwnSupportCode providedCode={supportCode} />}
      </div>
    </section>
  );
}
