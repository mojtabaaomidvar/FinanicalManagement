import { useEffect, useState } from "react";
import { RestClient } from "@/infrastructure/api/restClient";
import { getContainer } from "@/infrastructure/repositories/container";
import { toFa } from "@/shared/lib/digits";
import "./ReferralPanel.css";

type State = {
  eligible: boolean; issued: boolean; code: string | null; count: number;
  confirmed: boolean; can_confirm: boolean;
};
type Action = "issue" | "revoke" | "withdraw" | "confirm";

export function ReferralPanel({ memberId, onCode }: { memberId: string; onCode: (code: string | null | undefined) => void }) {
  const [data, setData] = useState<State>();
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState("");
  const [confirming, setConfirming] = useState<"revoke" | "withdraw">();
  const [error, setError] = useState<"request" | "code">();

  useEffect(() => {
    let active = true;
    void request(undefined, () => active);
    return () => { active = false; };
  }, [memberId]);

  async function request(action?: Action, isCurrent = () => true) {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      const { session } = await getContainer();
      const current = await session.load();
      if (!isCurrent()) return;
      if (current?.member.id !== memberId || !navigator.onLine) throw new Error();
      const api = new RestClient(session);
      const options = { bearer: current.token, cache: "no-store" as const, serverConfirmation: true };
      const next = action
        ? await api.post<State>("/referrals", action === "confirm" ? { action, code: code.trim() } : { action }, options)
        : await api.get<State>("/referrals", options);
      if (!isCurrent()) return;
      onCode(next.eligible ? next.code ?? undefined : null);
      setData(next);
      setConfirming(undefined);
      setCode("");
    } catch (e) {
      if (!isCurrent()) return;
      if ((e as { serverCode?: string })?.serverCode === "REFERRAL_UNAVAILABLE") setError("code");
      else { onCode(undefined); setData(undefined); setConfirming(undefined); setError("request"); }
    } finally { if (isCurrent()) setBusy(false); }
  }

  return <div className="referral-panel">
    <div role="status">
      {busy && <p>در حال بررسی…</p>}
      {error === "request" && <><p>وضعیت معرفی تأیید نشد. اتصال اینترنت را بررسی کنید.</p>
        <button className="btn-secondary" type="button" onClick={() => request()}>بررسی دوباره</button></>}
    </div>
    {data && <fieldset disabled={busy}>
      {!data.eligible && <p>کد معرفی برای بزرگسالان با تاریخ تولد ثبت‌شده در پروفایل است. لینک عمومی را همچنان می‌توانید بفرستید.</p>}
      {data.eligible && !data.issued && <>
        <p>لینک اختصاصی حاوی کد معرف شماست. اگر دوستتان کد را هنگام ثبت‌نام نگه دارد، معرفی ثبت می‌شود و فقط تعداد خانواده‌ها را می‌بینید.</p>
        <button type="button" className="btn-primary" onClick={() => request("issue")}>ساخت لینک اختصاصی</button>
      </>}
      {data.code && <>
        <label htmlFor="my-referral">کد معرفی من</label>
        <input id="my-referral" className="text-input" readOnly dir="ltr" value={data.code} onFocus={e => e.currentTarget.select()} />
        <p>کد شما در فرم ثبت‌نام دوستتان پر می‌شود. او می‌تواند کد را تغییر دهد یا پاک کند.</p>
        <p>خانواده‌های معرفی‌شده: <strong>{toFa(data.count)}</strong></p>
      </>}
      {data.confirmed && <p>معرفی خانوادهٔ شما ثبت شد.</p>}
      {data.issued && <button type="button" className="btn-ghost" onClick={() => setConfirming("revoke")}>غیرفعال کردن کد من</button>}
      {data.confirmed && <button type="button" className="btn-ghost" onClick={() => setConfirming("withdraw")}>لغو معرفی خانوادهٔ من</button>}
      {confirming && <>
        {confirming === "revoke" ? <p>کد شما و ارتباط با همهٔ خانواده‌هایی که معرفی کرده‌اید حذف می‌شود. این کار برگشت‌پذیر نیست.</p>
          : <p>ارتباط خانوادهٔ شما با معرفی‌کننده حذف می‌شود. ثبت دوباره ممکن نیست.</p>}
        <button type="button" className="btn-secondary" onClick={() => setConfirming(undefined)}>انصراف</button>
        <button type="button" className="btn-ghost" onClick={() => request(confirming)}>تأیید حذف ارتباط</button>
      </>}
      {data.can_confirm && !confirming && <details>
        <summary>ثبت کد معرف دوستتان</summary>
        <label htmlFor="friend-referral">کد معرفی دوستتان</label>
        <p>تا ۳۰ روز پس از ساخت خانواده می‌توانید یک کد ثبت کنید. فقط تعداد معرفی‌ها به دوستتان نمایش داده می‌شود. پس از لغو، امکان ثبت دوباره ندارید.</p>
        <input className="text-input" id="friend-referral" dir="ltr" maxLength={32} autoComplete="off" spellCheck={false}
          value={code} onChange={e => { setCode(e.target.value); setError(undefined); }} />
        {error === "code" && <p role="alert">این کد قابل ثبت نیست. کد باید پیش از ساخت خانوادهٔ شما صادر شده باشد.</p>}
        <button type="button" disabled={!code.trim()} className="btn-secondary" onClick={() => request("confirm")}>ثبت معرفی با رضایت من</button>
      </details>}
    </fieldset>}
  </div>;
}
