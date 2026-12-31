import { AppPage } from "@/shared/ui/AppPage";
import { ROUTE_THEMES } from "@/shared/ui/sectionThemes";
import { useApp } from "@/app/providers/AppProvider";
import type { usePendingSmsModel } from "@/features/pending-sms/model/usePendingSmsModel";
import { SmsImportFeature } from "@/features/sms-import";
import { Icon } from "@/shared/ui";
import { smsAmountInToman } from "@/domain/sms/sms.rules";
import { CurrencyUnit } from "@/shared/ui/CurrencyUnit";
import { formatAmount, formatAccountAmount } from "@/shared/lib/format";
import { formatLong, isoToJalali } from "@/shared/lib/jalali";
import { smsEntryType } from "@/domain/transaction/smsEntry";
import "./SmsPage.css";

export function SmsPage({ model: m, onImported, draft }: {
  draft: React.MutableRefObject<string>;
  model: ReturnType<typeof usePendingSmsModel>; onImported: (rawText?: string) => Promise<void>;
}) {
  const { member, cur } = useApp();
  return <AppPage className="page active sms-page">
    <header className="app-header"><div className="header-title"><h1>{ROUTE_THEMES.sms.title}</h1>
      <p>ثبت‌های ناتمام را هر وقت خواستی ادامه بده</p></div>
      <div className="header-actions">{!m.accessDenied && <SmsImportFeature draft={draft} checkingAccess={m.loading || !!m.loadError} onImported={onImported} />}</div>
    </header>
    <div className="sms-page-content">
      <div className="sms-inbox-head"><h2>پیامک‌های ثبت‌نشده</h2>
        <button type="button" className="icon-btn" aria-label="دریافت دوباره پیامک‌ها" disabled={m.loading || m.busy} onClick={() => void m.load()}>
          <Icon name="i-repeat" size={20} /></button>
      </div>
      <p className="section-hint">پیامک‌ها تا ثبت نهایی یا نادیده‌گرفتن در این فهرست باقی می‌مانند.</p>
      {m.loading ? <p role="status" className="section-hint">در حال دریافت پیامک‌ها…</p> : null}
      {m.loadError ? <div role="alert" className="sms-inbox-error"><p>{m.loadError}</p>
        <button type="button" className="btn-secondary" onClick={() => void m.load()}>تلاش دوباره</button></div> : null}
      {!m.loading && !m.loadError && !m.list.length ? <p className="sms-inbox-empty">پیامک ثبت‌نشده‌ای نداری؛ از دکمهٔ بالای صفحه متن پیامک را وارد کن.</p> : null}
      <div className="sms-inbox-list">{m.list.map(sms => {
        const baseAmount = smsAmountInToman(sms.rawText, sms.amount);
        const type = smsEntryType(sms.rawText);
        return <button key={sms.id} type="button" className="sms-inbox-row" disabled={m.busy || m.loading}
          data-sms-id={sms.id} onClick={() => void m.load({ review: true, smsId: sms.id })}>
          <span className="sms-inbox-icon" aria-hidden="true"><Icon name="i-sms" size={20} /></span>
          <span className="sms-inbox-copy"><b>{sms.bank ?? "بانک نامشخص"}<span> · </span>{type === "income" ? "واریز" : type === "transfer" ? "انتقال" : type === "expense" ? "برداشت" : "نیازمند بررسی"}</b>
            <span>{baseAmount === null ? sms.amount === null ? "مبلغ نامشخص" : formatAmount(sms.amount) : formatAccountAmount(baseAmount, cur)}
              <span> </span>{baseAmount === null ? "واحد نامشخص" : <CurrencyUnit />}<span> · </span>
              {sms.date ? formatLong(isoToJalali(sms.date)) : "بدون تاریخ"}<span> · </span>{member?.name}</span></span>
          <Icon name="i-arrow-l" size={17} />
        </button>;
      })}</div>
    </div>
  </AppPage>;
}
