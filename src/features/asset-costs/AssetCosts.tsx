import { useApp } from "@/app/providers/AppProvider";
import { assetCosts, destinationKey, type Destination } from "@/domain/transaction/allocations";
import type { AssetAllocation } from "@/domain/transaction/transaction.types";
import { formatISO, isoToJalali } from "@/shared/lib/jalali";
import { toFa } from "@/shared/lib/digits";
import { formatMoneyInput } from "@/shared/lib/money";
import { currencyDisplayLabel } from "@/shared/lib/uiLabels";
import "./AssetCosts.css";

export function ShareDetails({ shares }: { shares: AssetAllocation[] }) {
  const { cur } = useApp();
  return <section className="asset-costs">
    <h3>سهم خودروها و وسایل</h3>
    {shares.map(share => <div className="asset-cost-line" key={destinationKey(share)}>
      <span>{share.assetKind === "vehicle" ? "خودرو" : "وسیله"} · <bdi>{share.assetTitle}</bdi>
        {!share.assetExists && <strong> (حذف‌شده)</strong>}</span>
      <b><bdi dir="ltr">{formatMoneyInput(share.amount, cur)}</bdi> {currencyDisplayLabel(cur)}</b>
    </div>)}
  </section>;
}

export function AssetCosts({ kind, id, onOpenFinance }: {
  kind: Destination["assetKind"]; id: string; onOpenFinance?: (id: string) => void;
}) {
  const { txs, cur, family, homeSources, retryHomeSource, offlineSession, shoppingSync } = useApp();
  const status = homeSources.transactions;
  if (status === "disabled") return null;
  if (status === "loading") return <p role="status">در حال دریافت هزینه‌ها…</p>;
  if (status === "error") return <button type="button" className="btn-secondary" onClick={() => void retryHomeSource("transactions")}>دریافت دوبارهٔ هزینه‌ها</button>;
  const { rows, total } = assetCosts(txs.filter(tx => tx.familyId === family?.id), kind, id);
  if (!rows.length && (kind === "equipment" || !status)) return null;
  const unit = currencyDisplayLabel(cur);
  return <section className="asset-costs">
    <h2>هزینه‌های ثبت‌شده</h2>
    <div className="asset-cost-line"><span>جمع سهم از {toFa(rows.length)} تراکنش</span>
      <strong><bdi dir="ltr">{formatMoneyInput(total, cur)}</bdi> {unit}</strong></div>
    {rows.map(({ tx, amount }) => <button type="button" className="asset-cost-line" key={tx.id}
      disabled={!onOpenFinance || offlineSession || shoppingSync.offline} onClick={() => onOpenFinance?.(tx.id)}>
      <span><bdi dir="ltr">{formatISO(isoToJalali(tx.date))}</bdi> · {tx.note || "مشاهده در مالی"}
        {tx.syncStatus === "pending" && <small> (در انتظار همگام‌سازی)</small>}</span>
      <b><bdi dir="ltr">{formatMoneyInput(amount, cur)}</bdi> {unit}</b>
    </button>)}
  </section>;
}
