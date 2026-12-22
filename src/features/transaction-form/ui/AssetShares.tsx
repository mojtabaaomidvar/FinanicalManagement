import { useState } from "react";
import { destinationKey } from "@/domain/transaction/allocations";
import { parseScheduledAmount } from "@/domain/transaction/recurring.rules";
import { absMoney, compareMoney, formatMoneyInput } from "@/shared/lib/money";
import { currencyDisplayLabel } from "@/shared/lib/uiLabels";
import { Select } from "@/shared/ui";
import type { TxFormModel } from "../model/useTxFormModel";

export function AssetShares({ model }: { model: TxFormModel }) {
  const { shares, entryCurrency: unit } = model;
  const [open, setOpen] = useState(false);
  const { choices, rows, remaining, difference, blocked } = shares;
  if (model.serviceExpense) return <p className="tx-simple-hint">تمام هزینهٔ سرویس برای خودروی مبدأ ثبت می‌شود.
    {rows.map(row => <b key={destinationKey(row)}> <bdi>{row.assetTitle}</bdi> {!row.assetExists && "(حذف‌شده)"}</b>)}</p>;
  if (!shares.enabled || choices === "denied") return null;
  const expanded = open || rows.length > 0;
  const extra = difference !== null && compareMoney(difference, "0") < 0;
  const label = currencyDisplayLabel(unit);
  return <section className="tx-shares" aria-label="تقسیم هزینه بین خودروها و وسایل">
    {rows.length ? <b>سهم خودروها و وسایل</b> : <button type="button" className="tx-all-accounts"
      aria-expanded={expanded} onClick={() => setOpen(!open)}>تقسیم هزینه بین خودروها و وسایل</button>}
    {expanded && <>
      {shares.review && blocked && <p className="field-error" role="status">مبلغ هزینه تغییر کرده است. سهم‌ها را اصلاح یا حذف کنید.</p>}
      {rows.map((row, index) => {
        const invalid = parseScheduledAmount(row.amount, unit) === null;
        return <div key={destinationKey(row)} className="tx-share-row">
          <label><span>{row.assetKind === "vehicle" ? "خودرو" : "وسیله"} · <bdi>{row.assetTitle}</bdi>
            {!row.assetExists && <strong> (حذف‌شده)</strong>}</span>
            <span className="tx-share-input"><input dir="ltr" inputMode="decimal" autoComplete="off" maxLength={32}
              disabled={!row.assetExists} placeholder="۰" value={row.amount} aria-invalid={invalid}
              onChange={event => shares.change(index, event.target.value)} />{label}</span>
          </label>
          <button type="button" className="link-btn" aria-label={/* @copy-text allocations.remove */ `حذف سهم ${row.assetTitle}`}
            onClick={() => shares.remove(index)}>حذف سهم</button>
          {invalid && row.amount && <p className="field-error">مبلغ سهم باید مثبت و با دقت حداکثر دو رقم اعشار به تومان باشد.</p>}
        </div>;
      })}
      {choices === "loading" && <p role="status">در حال دریافت خودروها و وسایل…</p>}
      {choices === "failed" && <><p role="alert">فهرست خودروها و وسایل دریافت نشد.</p>
        <button type="button" className="btn-secondary" onClick={shares.retry}>دریافت دوبارهٔ فهرست</button></>}
      {Array.isArray(choices) && !choices.length && !rows.length && <p>ابتدا یک خودرو یا وسیله در خانه‌یار ثبت کنید.</p>}
      {remaining.length > 0 && <Select aria-label="افزودن خودرو یا وسیله" value="" onChange={shares.add}
        options={[{ value: "", label: "افزودن خودرو یا وسیله…" }, ...remaining.map(item => ({
          value: destinationKey(item), label: item.assetKind === "vehicle"
            ? /* @copy-text allocations.vehicle */ `خودرو · ${item.assetTitle}`
            : /* @copy-text allocations.equipment */ `وسیله · ${item.assetTitle}`,
        }))]} />}
      {rows.length > 0 && <>
        <div role="status" className="tx-share-total">
          <span>جمع سهم‌ها: <bdi dir="ltr">{formatMoneyInput(shares.total, unit)}</bdi> {label}</span>
          {difference !== null && difference !== "0" && <b className="field-error">{extra ? "مازاد" : "باقی‌مانده"}: <bdi dir="ltr">{formatMoneyInput(absMoney(difference), unit)}</bdi> {label}</b>}
        </div>
        {blocked && rows.some(row => !row.assetExists) ? <p className="field-error">برای تغییر سهم‌ها، سهم موارد حذف‌شده را بردارید.</p>
          : <p className="tx-simple-hint">برای تغییر نوع تراکنش یا تکرار، ابتدا سهم‌ها را حذف کنید.</p>}
      </>}
    </>}
  </section>;
}
