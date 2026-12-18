import type { ReactNode } from "react";
import type { Route } from "@/app/router";
import type { HomeGroupId, HomePreferences } from "@/domain/home/homePreferences.types";
import { Icon } from "@/shared/ui";
import { toFa } from "@/shared/lib/digits";
import { GROUP_THEMES } from "@/shared/ui/sectionThemes";
import { ACTIVE_MODULES, type HubModule } from "./modules";
import "./HomeModules.css";

const byId = new Map(ACTIVE_MODULES.map(module => [module.id, module]));
function PinIcon() {
  return <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="m9 3 6 0-1 7 4 4H6l4-4-1-7ZM12 14v7" />
  </svg>;
}
export function HomeModules({ preferences, onChange, disabled, subtitle, onNav, group: selectedGroup,
  saving, pending, conflict, error, restricted, onRetry }: {
  group?: HomeGroupId;
  preferences: HomePreferences; onChange: (next: HomePreferences) => void; disabled: boolean;
  subtitle: (module: HubModule) => ReactNode; onNav: (route: Route) => void;
  saving: boolean; pending: boolean;
  conflict: boolean; error: string | null; restricted: boolean; onRetry: () => void;
}) {
  function pin(module: HubModule) {
    const pinned = preferences.pins.includes(module.id);
    return <button type="button" className="home-pin-button" data-pin-module={module.id} disabled={disabled}
      aria-pressed={pinned} aria-label={`${pinned ? "برداشتن پین" : "پین در بالا"} ${module.title}`}
      title={pinned ? "برداشتن پین" : "پین در بالا"}
      onClick={() => {
        if (!disabled) onChange({ ...preferences,
          pins: pinned ? preferences.pins.filter(id => id !== module.id) : [...preferences.pins, module.id] });
      }}><PinIcon /></button>;
  }
  function moduleIcon(module: HubModule) {
    return module.icon ? <span className="hub-tile-ic" aria-hidden="true"><Icon name={module.icon} size={20} /></span> : null;
  }
  function tile(id: string) {
    const module = byId.get(id)!;
    return <article key={id} className={`home-module-tile tone-${module.tone}`} data-module-id={id}>
      <div role="button" tabIndex={0} className="home-module-main" data-home-module={id} data-open-module={id}
        onKeyDown={event => { if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); if (module.route) onNav(module.route); } }}
        aria-label={`بازکردن ${module.title}`} onClick={() => module.route && onNav(module.route)}>
        <span className="home-module-top">{moduleIcon(module)}<b>{module.title}</b></span>
        <span className="home-module-sub hub-tile-sub">{subtitle(module)}</span>
      </div>
      {pin(module)}
    </article>;
  }
  return <div className="home-modules">
    <section className="home-catalog" aria-label="بخش‌های دسته‌بندی‌شدهٔ خانه">
      {(selectedGroup ? [selectedGroup] : preferences.groupOrder).map(id => {
        const groupId = id as HomeGroupId, ids = preferences.groupModules[groupId], theme = GROUP_THEMES[groupId];
        return <section key={id} className={`home-group tone-${theme.tone}`} data-home-group={id} aria-labelledby={`home-group-${id}`}>
          <header className="home-group-head">
            <span className="hub-tile-ic" aria-hidden="true"><Icon name={theme.icon} size={20} /></span>
            <h2 id={`home-group-${id}`}>{theme.title}</h2><span className="home-group-count">{toFa(ids.length)} بخش</span>
          </header>
          <div className="home-group-grid">{ids.length ? ids.map(tile) : <p className="home-empty-group">بخشی در این دسته نیست.</p>}</div>
        </section>;
      })}
    </section>
    <div className="home-preferences-status" role={error ? "alert" : "status"}>
      {error ? <>{error}<button type="button" className="home-text-button" onClick={onRetry}>{conflict ? "دریافت تنظیمات تازه" : "تلاش دوباره"}</button></>
        : saving ? "در حال ذخیرهٔ دسترسی‌های شخصی…" : pending ? "تغییرها پس از اتصال ذخیره می‌شوند."
          : restricted ? "دسترسی‌های شخصی در این دستگاه نگه داشته می‌شوند." : null}
    </div>
  </div>;
}
