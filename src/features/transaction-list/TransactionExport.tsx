import { useContext, useEffect, useState } from "react";
import { useApp } from "@/app/providers/AppProvider";
import { FeatureContext } from "@/app/useFeatureAccess";
import { denial } from "@/shared/lib/featureGate";
import { CATEGORIES } from "@/domain/category/category.catalog";
import { Modal } from "@/shared/ui/Modal";
import { CurrencyUnit } from "@/shared/ui/CurrencyUnit";
import { downloadBlob, excelBlob } from "@/shared/lib/xlsx";
import { transactionSheet } from "./transactionSheet";
import type { Transaction } from "@/domain/transaction/transaction.types";

export function TransactionExportButton() {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className="icon-btn" aria-label="خروجی گرفتن" onClick={() => setOpen(true)}>
      <svg aria-hidden="true"><use href="#i-download" /></svg>
    </button>
    <Modal title="خروجی تراکنش‌ها" open={open} onClose={() => setOpen(false)}><TransactionExport /></Modal>
  </>;
}

export function TransactionExport({ month }: { month?: { rows: Transaction[]; label: string } }) {
  const { txs, members, accounts, customCategories, cur, homeSources, offlineSession, shoppingSync } = useApp();
  const access = useContext(FeatureContext);
  const status = homeSources.transactions;
  const blocked = !!denial(access, "transactions") || status === "disabled";
  const offline = offlineSession || shoppingSync.offline || !navigator.onLine;
  const rows = month?.rows ?? txs;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [task, setTask] = useState<AbortController>();
  useEffect(() => () => task?.abort(), [task, blocked, month?.label]);
  if (blocked) return <p>دسترسی به خروجی تراکنش‌ها محدود است.</p>;
  if (status === "error") return <p role="alert">دریافت تراکنش‌ها انجام نشد. دوباره تلاش کنید.</p>;
  if (!offline && (!status || status === "loading")) return <p role="status">در حال دریافت تراکنش‌ها…</p>;
  if (!txs.length && offline) return <p>برای دریافت تراکنش‌ها به اینترنت وصل شوید.</p>;
  if (!rows.length) return <p>تراکنشی برای خروجی گرفتن وجود ندارد.</p>;
  async function save(format: "pdf" | "xlsx") {
    const request = new AbortController();
    setTask(request); setBusy(true); setError(false);
    try {
      const sheet = transactionSheet(rows, members, [...CATEGORIES, ...customCategories],
        denial(access, "accounts") ? [] : accounts, cur);
      if (month) sheet.name += ` · ${month.label}`;
      const blob = format === "pdf" ? await (await import("@/shared/lib/reportPdf")).reportPdf([sheet], request.signal) : excelBlob([sheet]);
      if (!request.signal.aborted) downloadBlob(blob, `khaneyar-transactions-${month?.label ?? new Date().toISOString().slice(0, 10)}.${format}`);
    } catch { if (!request.signal.aborted) setError(true); }
    finally { setBusy(false); }
  }
  return <>
    <p className="modal-sub">{month ? <>تراکنش‌های {month.label}</> : <>همهٔ تراکنش‌ها</>} به <CurrencyUnit /></p>
    {offline && <p>فایل فقط شامل اطلاعات ذخیره‌شده روی این دستگاه است.</p>}
    <div className="export-grid">
      <button type="button" className="btn-secondary" disabled={busy} onClick={() => void save("xlsx")}><svg aria-hidden="true"><use href="#i-download" /></svg>دریافت اکسل</button>
      <button type="button" className="btn-secondary" disabled={busy} onClick={() => void save("pdf")}><svg aria-hidden="true"><use href="#i-download" /></svg>دریافت PDF</button>
    </div>
    {busy && <p role="status">در حال ساخت فایل…</p>}
    {error && <p role="alert">ساخت فایل انجام نشد. دوباره تلاش کنید.</p>}
  </>;
}
