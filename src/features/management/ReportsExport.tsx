import { useEffect, useRef, useState } from "react";
import { managementApi as api, type Role } from "./api";
import type { AnalyticsDays } from "./analytics.types";
import type { Page } from "./labels";
import { loadReportSheets } from "./report-spreadsheets";
import { downloadBlob, excelBlob, type ExcelSheet } from "@/shared/lib/xlsx";

type Format = "xlsx" | "pdf" | "json";
async function download(format: Format, name: string, sheets: () => ExcelSheet[], data: unknown, signal: AbortSignal) {
  const file = format === "json" ? new Blob([JSON.stringify(data, null, 2)], { type: "application/json;charset=utf-8" })
    : format === "xlsx" ? excelBlob(sheets()) : await (await import("@/shared/lib/reportPdf")).reportPdf(sheets(), signal);
  if (!signal.aborted) downloadBlob(file, `${name}.${format}`);
}

function FormatPicker({ format, change, disabled }: { format: Format; change: (value: Format) => void; disabled: boolean }) {
  return <label>قالب گزارش<select value={format} disabled={disabled} onChange={e => change(e.target.value as Format)}>
    <option value="xlsx">اکسل</option><option value="pdf">PDF</option><option value="json">JSON</option>
  </select></label>;
}

export function AggregateExport({ name, data, sheets, label }: {
  name: string; data: unknown; sheets: () => ExcelSheet[]; label: string;
}) {
  const [format, setFormat] = useState<Format>("xlsx");
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const controller = useRef<AbortController>();
  useEffect(() => () => controller.current?.abort(), [data]);
  async function save() {
    const request = controller.current = new AbortController();
    setBusy(true); setError(false);
    try { await download(format, name, sheets, data, request.signal); }
    catch { if (!request.signal.aborted) setError(true); }
    finally { setBusy(false); }
  }
  return <div className="mg-filter" role="group" aria-label={label}>
    <FormatPicker format={format} change={setFormat} disabled={busy} />
    <button type="button" disabled={busy} onClick={() => void save()}>{label}</button>
    {busy && <span role="status">در حال ساخت فایل…</span>}
    {error && <span role="alert">دریافت گزارش انجام نشد. دوباره تلاش کنید.</span>}
  </div>;
}

export function ReportsExport({ page, role, days, changeDays }: {
  page: Page; role: Role; days: AnalyticsDays; changeDays: (days: AnalyticsDays) => void;
}) {
  const [busy, setBusy] = useState(false), [message, setMessage] = useState("");
  const [format, setFormat] = useState<Format>("xlsx");
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => { controller.current?.abort(); }, []);
  async function exportReports(all: boolean) {
    if (busy) return;
    const request = new AbortController();
    controller.current = request;
    setBusy(true); setMessage("");
    try {
      const bundle = await loadReportSheets(all ? "all" : page, role, days,
        path => api.get(path, request.signal), () => !request.signal.aborted);
      if (request.signal.aborted) return;
      const scope = all ? "all-reports" : page;
      await download(format, `khaneyar-${scope}-${days}-days`, () => bundle.sheets, { scope, days, ...bundle }, request.signal);
      if (!request.signal.aborted) setMessage(bundle.partial ? "فایل آماده شد؛ گزارش‌های دریافت‌نشده در راهنما مشخص شده‌اند."
        : "فایل گزارش آماده شد.");
    } catch (error) {
      if (!request.signal.aborted) setMessage(error instanceof Error && error.message ? error.message : "دریافت گزارش انجام نشد؛ دوباره تلاش کنید.");
    } finally { if (!request.signal.aborted) setBusy(false); }
  }
  return <section className="mg-section mg-export" aria-label="خروجی گزارش‌ها">
    <div className="mg-filter"><label><span id="mg-export-days">بازهٔ آماری فایل</span>
      <select aria-labelledby="mg-export-days" disabled={busy} value={days} onChange={event => changeDays(Number(event.target.value) as AnalyticsDays)}>
        <option value={7}>۷ روز اخیر</option><option value={30}>۳۰ روز اخیر</option><option value={90}>۹۰ روز اخیر</option>
      </select></label>
      <FormatPicker format={format} change={v => { setMessage(""); setFormat(v); }} disabled={busy} />
      <button type="button" disabled={busy} onClick={() => void exportReports(false)}>دریافت گزارش این بخش</button>
      <button type="button" disabled={busy} onClick={() => void exportReports(true)}>دریافت همهٔ گزارش‌ها</button>
      {busy && <button type="button" onClick={() => { controller.current?.abort(); setBusy(false); setMessage("دریافت گزارش لغو شد."); }}>لغو دریافت</button>}
    </div>
    <p className="mg-hint">فایل شامل تمام ردیف‌هایی است که با این نقش می‌توانید ببینید. جست‌وجوی صفحه روی خروجی اثری ندارد. دادهٔ اندازه‌گیری‌نشده با صفر متفاوت است.</p>
    {busy && <p role="status">در حال آماده‌سازی گزارش…</p>}
    {message && <p role="status">{message}</p>}
  </section>;
}
