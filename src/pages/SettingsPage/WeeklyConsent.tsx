import { useEffect, useRef, useState } from "react";
import { RestClient } from "@/infrastructure/api/restClient";
import { getContainer } from "@/infrastructure/repositories/container";
import { Card } from "@/shared/ui";

type Choice = { eligible: boolean; enabled: boolean; scheduled: boolean };
const path = "/usage/weekly-consent";

async function choice(memberId: string, enabled?: boolean) {
  const { session } = await getContainer();
  const current = await session.load();
  if (!current || current.member.id !== memberId || !navigator.onLine) throw new Error();
  const api = new RestClient(session);
  const options = { bearer: current.token, cache: "no-store" as const, serverConfirmation: true };
  return enabled === undefined ? api.get<Choice>(path, options) : api.put<Choice>(path, { enabled }, options);
}

export function WeeklyConsent({ memberId }: { memberId: string }) {
  const [state, setState] = useState<Choice | "loading" | "saving" | "failed">("loading");
  const sequence = useRef(0);
  function refresh(enabled?: boolean) {
    const request = ++sequence.current;
    setState(enabled === undefined ? "loading" : "saving");
    void choice(memberId, enabled).then(
      result => { if (request === sequence.current) setState(result); },
      () => { if (request === sequence.current) setState("failed"); },
    );
  }
  useEffect(() => {
    refresh();
    return () => { sequence.current++; };
  }, [memberId]);

  return <Card title="مشارکت در بهبود خانه‌یار">
    <div role="status" aria-live="polite">
      {state === "loading" ? <p>در حال بررسی وضعیت مشارکت…</p>
        : state === "saving" ? <p>در حال ثبت انتخاب شما…</p>
        : state === "failed" ? <p>وضعیت مشارکت تأیید نشد. اتصال اینترنت را بررسی کنید و دوباره وضعیت را بخوانید.</p>
        : !state.eligible ? <p>مشارکت فقط برای حساب‌های بزرگسال با تاریخ تولد مشخص و بدون محدودیت سنی در دسترس است.</p>
        : state.scheduled ? <p>رضایت شما ثبت شد. مشارکت از شنبهٔ آینده شروع می‌شود.</p>
        : state.enabled ? <p>مشارکت شما فعال است.</p> : <p>مشارکت شما خاموش است و کاملاً اختیاری است.</p>}
    </div>
    {state === "failed" && <button className="btn-secondary btn-block" type="button" onClick={() => refresh()}>بررسی دوبارهٔ وضعیت</button>}
    {typeof state === "object" && state.eligible && <>
      <p>با اجازهٔ شما، از شنبهٔ بعد ایجاد و تغییرهای ثبت‌شده در کارها، خرید، انبار، غذا، تقویم، حیوانات، وسایل و خودرو را برای سنجش استفادهٔ مشترک می‌شماریم. هر بزرگسال جداگانه تصمیم می‌گیرد.</p>
      <p>فقط مالک سامانه آمار کلی را می‌بیند. نام، شماره، مبلغ و محتوای شما وارد این آمار نمی‌شود. شناسه‌های موقت تا پایان جمعه به وقت تهران حذف می‌شوند.</p>
      <p>انتخاب شما تا لغو یا تغییر شرایط حساب می‌ماند. با لغو، سهم خانه از هفتهٔ جاری حذف می‌شود. آمار هفته‌های بسته تغییر نمی‌کند.</p>
      <button type="button" className="btn-secondary btn-block" onClick={() => refresh(!state.enabled)}>
        {state.enabled ? "لغو مشارکت" : "با مشارکت اختیاری موافقم"}
      </button>
    </>}
  </Card>;
}
