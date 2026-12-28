import { useState } from "react";
import { Modal } from "@/shared/ui";
import { SettingsRow } from "./SettingsCard";
import { ReferralPanel } from "./ReferralPanel";
import { useApp } from "@/app/providers/AppProvider";

// Always share the public site. The current page may carry a family invitation.
const publicUrl = "https://khaanehyar.ir/";
const title = /* @copy-text ky015.friends.title */ "معرفی خانه‌یار به دوستان";

export function ShareAppRow() {
  const [open, setOpen] = useState(false);
  return <>
    <SettingsRow icon="share" label={title} trailing={{ type: "chevron" }}
      onClick={() => setOpen(true)} />
    {open && <ShareAppDialog onClose={() => setOpen(false)} />}
  </>;
}

function ShareAppDialog({ onClose }: { onClose: () => void }) {
  const { member } = useApp();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<"copied" | "manual" | "unavailable" | null>(null);
  const canShare = typeof navigator.share === "function";

  async function send(action: "share" | "copy") {
    if (busy) return;
    setBusy(true);
    setResult(null);
    try {
      if (action === "copy") {
        await navigator.clipboard.writeText(publicUrl);
        setResult("copied");
      } else {
        await navigator.share({
          title: /* @copy-text ky015.friends.share-title */ "خانه‌یار",
          text: /* @copy-text ky015.friends.share-text */ "با خانه‌یار می‌تونی خرید، کارهای خونه و خرج‌ودخل رو با خانواده‌ات مدیریت کنی.",
          url: publicUrl,
        });
      }
    } catch (error) {
      if (action === "copy") setResult("manual");
      else if (!(error instanceof Error && error.name === "AbortError")) setResult("unavailable");
    } finally {
      setBusy(false);
    }
  }

  return <Modal open title={title} onClose={onClose} sheetClassName="share-app-sheet">
    <p className="invite-sub">دوستانتان با این لینک می‌توانند خانوادهٔ خودشان را بسازند. این لینک به آن‌ها دسترسی به خانوادهٔ شما نمی‌دهد.</p>
    <label className="invite-link-label" htmlFor="share-app-url">لینک عمومی خانه‌یار</label>
    <div className="invite-link-row">
      <input id="share-app-url" className="text-input" dir="ltr" readOnly value={publicUrl}
        onFocus={event => event.currentTarget.select()} />
    </div>
    <div role="status">
      {result === "copied" && <p className="invite-sub">لینک عمومی کپی شد.</p>}
      {result === "manual" && <p className="invite-sub">کپی خودکار انجام نشد. لینک بالا را انتخاب و کپی کنید.</p>}
      {result === "unavailable" && <p className="invite-sub">اشتراک‌گذاری در دسترس نیست. لینک را کپی کنید و برای دوستانتان بفرستید.</p>}
    </div>
    {member && <ReferralPanel key={member.id} memberId={member.id} />}
    {canShare && <button type="button" className="btn-primary" disabled={busy} onClick={() => send("share")}>
      اشتراک‌گذاری
    </button>}
    <button type="button" className={canShare ? "btn-secondary" : "btn-primary"} disabled={busy} onClick={() => send("copy")}>
      کپی لینک
    </button>
  </Modal>;
}
