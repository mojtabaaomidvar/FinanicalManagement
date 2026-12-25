import { useEffect, useRef } from "react";
import history from "virtual:release-history";
import { APP_VERSION } from "@/shared/config/version";
import { Modal } from "@/shared/ui/Modal";
import { ReleaseHistoryList } from "./ReleaseHistoryList";

export function ReleaseHistoryDialog({ open, close, currentReleaseOnly = false }: {
  open: boolean; close: () => void; currentReleaseOnly?: boolean;
}) {
  const dialog = useRef<HTMLElement>(null);
  const titleId = currentReleaseOnly ? "release-update-title" : "release-history-title";
  const releases = currentReleaseOnly ? history.releases.filter(release => release.version === APP_VERSION) : history.releases;
  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement;
    dialog.current?.focus();
    return () => { if (opener instanceof HTMLElement && opener.isConnected) opener.focus(); };
  }, [open]);
  return <Modal open={open} onClose={close} dialogSemantics={false}
    sheetClassName={`release-history-sheet${currentReleaseOnly ? " release-update-sheet" : ""}`}
    overlayClassName={currentReleaseOnly ? "release-update-overlay" : undefined} dragToClose={!currentReleaseOnly}>
    <section ref={dialog} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}
      onKeyDown={event => {
        if (event.key !== "Tab") return;
        const controls = dialog.current?.querySelectorAll<HTMLElement>('button, select, summary, a[href], [tabindex="0"]');
        if (!controls?.length) { event.preventDefault(); return; }
        const first = controls[0], last = controls[controls.length - 1];
        if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }}>
      <div className="release-history-heading"><h2 id={titleId}>{currentReleaseOnly ? "تغییرات نسخهٔ جدید" : "تاریخچهٔ نسخه‌ها"}</h2>
        <button type="button" className="btn-ghost" onClick={close}>{currentReleaseOnly ? "متوجه شدم" : "بستن تاریخچه"}</button></div>
      {!currentReleaseOnly ? <p className="release-history-hint">تغییرات نسخه‌های برنامه تا نسخهٔ نصب‌شده روی این دستگاه؛ بدون نیاز به اینترنت.</p> : null}
      <ReleaseHistoryList releases={releases} activeVersion={APP_VERSION} filterable={!currentReleaseOnly} />
    </section>
  </Modal>;
}
