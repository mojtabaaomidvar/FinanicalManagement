import { CourtyardLoader } from "@/shared/ui/CourtyardLoader";
import { useState } from "react";
import { useApp } from "@/app/providers/AppProvider";
import { Modal } from "@/shared/ui";
import { toFa } from "@/shared/lib/digits";
import type { OfflineMutation } from "@/domain/shopping/offline.types";
import type { ResourceName } from "@/domain/shopping/resourceSync";
import "./BackgroundChanges.css";

const resourceLabels: Record<ResourceName, string> = {
  transactions: "تراکنش", bills: "قبض", events: "رویداد", vehicles: "خودرو", pets: "حیوان خانگی",
  equipment: "وسیلهٔ خانه", activities: "برنامهٔ خانواده", goals: "هدف شخصی", children: "مشخصات فرزند",
  profiles: "پروفایل شخصی",
};

function changeLabel(operation: OfflineMutation) {
  if (operation.kind === "resource.write") return resourceLabels[operation.payload.resource];
  if (operation.kind.startsWith("inventory.")) return "انبار";
  if (operation.kind.startsWith("task.")) return "کار خانه";
  return "لیست خرید";
}

function downloadChange(operation: OfflineMutation) {
  const url = URL.createObjectURL(new Blob([JSON.stringify({ version: 1, change: operation }, null, 2)], { type: "application/json;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url; link.download = `khaneyar-change-${operation.operation_id}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** One quiet status surface for all queued work, with recovery for rejected changes. */
export function BackgroundChanges() {
  const { shoppingSync, discardShoppingChange, retryShoppingSync } = useApp();
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const issues = shoppingSync.issues;
  const waiting = shoppingSync.pendingCount - issues.length;
  if (!shoppingSync.pendingCount && !open) return null;
  async function discard(id: string) {
    if (busy || !confirm("این تغییر محلی کنار گذاشته شود؟ ابتدا نسخهٔ آن را دریافت کنید؛ اطلاعات ثبت‌شدهٔ سرور حفظ می‌شود.")) return;
    setBusy(true); setError("");
    try { await discardShoppingChange(id); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "کنارگذاشتن تغییر انجام نشد؛ دوباره تلاش کنید."); }
    finally { setBusy(false); }
  }
  return <>
    {shoppingSync.pendingCount ? <button type="button" className="background-changes-trigger btn-secondary" onClick={() => setOpen(true)}>
      {issues.length ? <>{toFa(issues.length)} تغییر نیازمند بررسی</> : <>{toFa(waiting)} تغییر در انتظار همگام‌سازی</>}
    </button> : null}
    <Modal open={open} onClose={() => { if (!busy) setOpen(false); }} title={issues.length ? "تغییرهای نیازمند بررسی" : "وضعیت تغییرها"}>
      {waiting ? <p role="status">{toFa(waiting)} تغییر روی این دستگاه ذخیره شده و در انتظار تأیید سرور است.</p> : null}
      {!shoppingSync.pendingCount ? <p role="status">همهٔ تغییرهای این دستگاه همگام شدند.</p> : null}
      {issues.length ? <p>این تغییرها هنوز روی سرور تأیید نشده‌اند. اطلاعات واردشده روی این دستگاه حفظ شده است؛ نسخهٔ تغییر را دریافت و با اطلاعات فعلی بررسی کنید.</p> : null}
      {error ? <p role="alert">{error}</p> : null}
      <ul className="shopping-sync-issues">{issues.map(issue => {
        const values = issue.operation.kind === "resource.write" ? issue.operation.payload.body : issue.operation.payload;
        const description = "title" in values ? values.title : "name" in values ? values.name : null;
        return <li key={issue.operationId}>
          <strong>{changeLabel(issue.operation)}{typeof description === "string" ? ` · ${description}` : ""}</strong>
          <p>{issue.message}</p>
          <div className="background-change-actions">
            <button type="button" className="btn-secondary" onClick={() => downloadChange(issue.operation)}>دریافت نسخهٔ تغییر</button>
            <button type="button" className="btn-ghost" disabled={busy} onClick={() => void discard(issue.operationId)}>کنارگذاشتن تغییر محلی</button>
          </div>
        </li>;
      })}</ul>
      <CourtyardLoader loading={Boolean(waiting && shoppingSync.syncing)} failed={Boolean(shoppingSync.offline)} />
      {waiting ? <button type="button" className="btn-secondary" disabled={busy || shoppingSync.syncing} onClick={() => {
        setError(""); void retryShoppingSync().catch(cause => setError(cause instanceof Error ? cause.message : "ارسال تغییرها انجام نشد؛ دوباره تلاش کنید."));
      }}>{shoppingSync.syncing ? "در حال همگام‌سازی…" : "تلاش برای همگام‌سازی"}</button> : null}
    </Modal>
  </>;
}
