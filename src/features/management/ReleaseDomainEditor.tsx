import { useState } from "react";
import history from "virtual:release-history";
import { isReleaseVersion, type DisplayRelease, type DomainDraft, type ReleaseComponent } from "@/domain/release-history/release-history";
import { DomainTags } from "@/features/release-history/ReleaseHistoryList";

export function ReleaseDomainEditor({ component, releases }: { component: ReleaseComponent; releases: DisplayRelease[] }) {
  const [version, setVersion] = useState(releases[0]?.version ?? "");
  const [newVersion, setNewVersion] = useState("");
  const [selected, setSelected] = useState(releases[0]?.domains ?? []);
  const [failed, setFailed] = useState(false);
  const previous = releases.find(item => item.version === version)?.domains ?? [];
  const changed = previous.length !== selected.length || selected.some(id => !previous.includes(id));
  const duplicate = !version && releases.some(item => item.version === newVersion);
  const valid = isReleaseVersion(version || newVersion) && !duplicate;

  function download() {
    const draft: DomainDraft = { schema_version: 1, release_id: `${component}-${version || newVersion}`, previous, domains: selected };
    setFailed(false);
    try {
      const link = document.createElement("a");
      link.download = `${draft.release_id}-domains.json`;
      link.href = URL.createObjectURL(new Blob([JSON.stringify(draft, null, 2)], { type: "application/json" }));
      try { link.click(); } finally { setTimeout(() => URL.revokeObjectURL(link.href), 1000); }
    } catch { setFailed(true); }
  }

  return <details className="release-domain-editor">
    <summary>تنظیم حوزه‌های نسخه</summary>
    <p className="mg-hint">پیش از تغییر نسخه یا خروج، فایل پیش‌نویس را بگیرید. حوزه‌ها پس از بررسی و ثبت در منبع، در ساخت بعدی نمایش داده می‌شوند.</p>
    <label>نسخهٔ مورد نظر
      <select dir="auto" value={version} onChange={event => {
        const next = event.target.value;
        setVersion(next); setNewVersion(""); setFailed(false);
        setSelected(releases.find(item => item.version === next)?.domains ?? []);
      }}>
        {releases.map(item => <option key={item.id} value={item.version}>{item.version}</option>)}
        <option value="">نسخهٔ جدید</option>
      </select>
    </label>
    {!version ? <>
      <label>شمارهٔ نسخهٔ جدید<input dir="ltr" value={newVersion} maxLength={20}
        onChange={event => setNewVersion(event.target.value.trim())} aria-invalid={!!newVersion && !valid} /></label>
      {duplicate ? <p role="alert">این نسخه موجود است. آن را از فهرست انتخاب کنید.</p>
        : <p className="mg-hint">شماره را با ارقام انگلیسی در سه بخش بنویسید. برای ثبت حوزه‌ها، ابتدا نسخه را به تاریخچه اضافه کنید.</p>}
    </> : null}
    <fieldset><legend>حوزه‌های مرتبط با نسخه</legend>
      {history.domain_catalog.map(({ id, label }) => <label key={id}>
        <input type="checkbox" value={id} checked={selected.includes(id)} onChange={event => {
          setFailed(false);
          setSelected(event.target.checked ? [...selected, id] : selected.filter(key => key !== id));
        }} />{label}
      </label>)}
    </fieldset>
    <DomainTags ids={selected} />
    {changed && !selected.length ? <p role="status">با ثبت این پیش‌نویس همهٔ حوزه‌های این نسخه حذف می‌شوند.</p> : null}
    <button type="button" disabled={!valid || !changed} onClick={download}>دریافت پیش‌نویس حوزه‌ها</button>
    {failed ? <p role="alert">ساخت فایل پیش‌نویس ممکن نشد. دوباره تلاش کنید.</p> : null}
  </details>;
}
