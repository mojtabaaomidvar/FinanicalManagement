export type TransactionEntryMethod = "manual" | "sms" | "receipt";

export function TransactionEntryMethodPicker({ choose, canScan }: { choose: (method: TransactionEntryMethod) => void; canScan: boolean }) {
  return <div className="tx-entry-method" role="group" aria-label="روش ثبت تراکنش">
    <p>روش ثبت را انتخاب کنید</p>
    <button type="button" className="btn-primary" onClick={() => choose("manual")}>ثبت دستی</button>
    <button type="button" className="btn-secondary" onClick={() => choose("sms")}>ثبت از طریق پیامک بانکی</button>
    {canScan && <button type="button" className="btn-secondary" onClick={() => choose("receipt")}>اسکن رسید خرید</button>}
  </div>;
}
