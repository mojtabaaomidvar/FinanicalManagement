export type TransactionEntryMethod = "manual" | "sms";

/** Shared by all three transaction types; both choices open the canonical form. */
export function TransactionEntryMethodPicker({ choose }: { choose: (method: TransactionEntryMethod) => void }) {
  return <div className="tx-entry-method" role="group" aria-label="روش ثبت تراکنش">
    <p>روش ثبت را انتخاب کنید</p>
    <button type="button" className="btn-primary" onClick={() => choose("manual")}>ثبت دستی</button>
    <button type="button" className="btn-secondary" onClick={() => choose("sms")}>ثبت از طریق پیامک بانکی</button>
  </div>;
}
