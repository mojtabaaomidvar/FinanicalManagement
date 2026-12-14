import { CourtyardLoader } from "@/shared/ui/CourtyardLoader";
import { useEffect, useState } from "react";
import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import { Modal } from "@/shared/ui/Modal";
import { toFa } from "@/shared/lib/digits";

interface UpdateResult { state?: string; versionName: string; versionCode: number; nextVersion?: string; canInstall: boolean }
interface UpdatePlugin {
  info(): Promise<UpdateResult>; check(): Promise<UpdateResult>; download(): Promise<{ state: string }>;
  install(): Promise<UpdateResult>; cancel(): Promise<void>;
  addListener(name: "updateProgress", listener: (event: { percent: number }) => void): Promise<PluginListenerHandle>;
}
const updater = registerPlugin<UpdatePlugin>("KhanehyarUpdate");
export const hasAndroidUpdater = () => Capacitor.getPlatform() === "android" && Capacitor.isPluginAvailable("KhanehyarUpdate");

export function AndroidUpdate({ open, close }: { open: boolean; close: () => void }) {
  const [info, setInfo] = useState<UpdateResult | null>(null), [status, setStatus] = useState("idle");
  const [progress, setProgress] = useState(0), [error, setError] = useState(false);
  useEffect(() => {
    if (!open) return;
    let active = true; let listener: PluginListenerHandle | undefined;
    void updater.info().then(value => { if (active) setInfo(value); }).catch(() => { if (active) setError(true); });
    void updater.addListener("updateProgress", event => { if (active) setProgress(event.percent); }).then(handle => {
      if (active) listener = handle; else void handle.remove();
    });
    return () => { active = false; void listener?.remove(); void updater.cancel(); };
  }, [open]);
  async function check() {
    setStatus("checking"); setError(false);
    try { const value = await updater.check(); setInfo(value); setStatus(value.state ?? "idle"); }
    catch { setError(true); setStatus("idle"); }
  }
  async function download() {
    setStatus("downloading"); setError(false); setProgress(0);
    try { await updater.download(); setStatus("ready"); }
    catch { setError(true); setStatus("available"); }
  }
  async function install() {
    setError(false);
    try {
      const result = await updater.install();
      setStatus(result.state === "permission_returned" ? "ready" : result.state === "cancelled" ? "ready" : "installed");
    } catch { setError(true); }
  }
  return <Modal open={open} onClose={() => { void updater.cancel(); close(); }} title="به‌روزرسانی اندروید">
    <div className="android-update-panel">
      {info ? <p>نسخهٔ اندروید {toFa(info.versionName)}</p> : null}
      <p>به‌روزرسانی برنامه با تأیید نصب در اندروید انجام می‌شود.</p>
      {info?.nextVersion ? <p>نسخهٔ تازه: {toFa(info.nextVersion)}</p> : null}
      <CourtyardLoader loading={status === "checking" || status === "downloading"} failed={Boolean(error)} />
      {status === "checking" ? <p role="status">در حال بررسی به‌روزرسانی…</p> : null}
      {status === "current" ? <p role="status">آخرین نسخهٔ اندروید نصب است.</p> : null}
      {status === "unpublished" ? <p role="status">بستهٔ تازه‌ای برای دریافت منتشر نشده است.</p> : null}
      {error ? <p role="alert">به‌روزرسانی کامل نشد. اتصال و مجوز نصب را بررسی کن و دوباره تلاش کن.</p> : null}
      {status === "downloading" ? <><progress value={progress} max={100} aria-label="پیشرفت دریافت به‌روزرسانی" /><p>{toFa(progress)}٪</p>
        <button type="button" className="btn-secondary" onClick={() => { void updater.cancel(); setStatus("available"); }}>لغو دریافت</button></> : null}
      {status === "ready" ? <><p>بسته بررسی شد. برای ادامه، نصب را در پنجرهٔ اندروید تأیید کن.</p><button type="button" className="btn-primary" onClick={() => void install()}>نصب به‌روزرسانی</button></> : null}
      {status === "available" ? <button type="button" className="btn-primary" onClick={() => void download()}>دریافت به‌روزرسانی</button> : null}
      {!["checking", "downloading", "ready", "available"].includes(status) ? <button type="button" className="btn-primary" onClick={() => void check()}>بررسی نسخهٔ اندروید</button> : null}
    </div>
  </Modal>;
}
