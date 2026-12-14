import type { HoldingsModel } from "./useHoldings";
import { CourtyardLoader } from "@/shared/ui/CourtyardLoader";

export function HoldingsStatus({ model }: { model: HoldingsModel }) {
  return <><CourtyardLoader loading={model.loading} failed={Boolean(model.loadError)} />
    {model.loading ? <p className="section-hint" role="status">در حال دریافت دارایی‌ها…</p> : !model.loadError ? null : (
    <div role="alert">
      {model.refreshFailed ? (
        <p className="section-hint">تغییر ذخیره شد؛ فهرست دارایی‌ها تازه نشد.</p>
      ) : null}
      <p className="field-error">{model.loadError}</p>
      <button
        type="button"
        className="btn-secondary"
        disabled={model.busy}
        onClick={() => void model.reload()}
      >
        دریافت دوباره دارایی‌ها
      </button>
    </div>
  )}</>;
}
