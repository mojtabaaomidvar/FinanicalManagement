import { useContext, type ReactNode } from "react";
import { FeatureContext } from "@/app/useFeatureAccess";
import { denial, visibleInMenu } from "@/shared/lib/featureGate";
import { stateLabels } from "@/shared/ui/FeatureNotice";
import type { Route } from "@/app/router";
import type { HomeGroupId, HomePreferences } from "@/domain/home/homePreferences.types";
import { Icon } from "@/shared/ui";
import { GROUP_THEMES } from "@/shared/ui/sectionThemes";
import { ACTIVE_MODULES, type HubModule } from "./modules";
import "./HomeModules.css";

const byId = new Map<string, HubModule>(ACTIVE_MODULES.map(module => [module.id, module]));
export function HomeModules({ preferences, subtitle, onNav, group: selectedGroup,
  saving, pending, conflict, error, restricted, onRetry }: {
  group?: HomeGroupId;
  preferences: HomePreferences;
  subtitle: (module: HubModule) => ReactNode; onNav: (route: Route) => void;
  saving: boolean; pending: boolean;
  conflict: boolean; error: string | null; restricted: boolean; onRetry: () => void;
}) {
  const access = useContext(FeatureContext);
  function moduleIcon(module: HubModule) {
    return module.icon ? <span className="hub-tile-ic" aria-hidden="true"><Icon name={module.icon} size={20} /></span> : null;
  }
  function tile(id: string) {
    const module = byId.get(id)!;
    const denied = module.route && denial(access, module.route);
    return <article key={id} className={`home-module-tile tone-${module.tone}`} data-module-id={id}>
      <div role="button" tabIndex={0} className="home-module-main" data-home-module={id} data-open-module={id}
        onKeyDown={event => { if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); if (module.route) onNav(module.route); } }}
        aria-label={`بازکردن ${module.title}`} onClick={() => module.route && onNav(module.route)}>
        <span className="home-module-top">{moduleIcon(module)}<b>{module.title}</b></span>
        <span className="home-module-sub hub-tile-sub">{denied ? stateLabels[denied.state] : subtitle(module)}</span>
      </div>
    </article>;
  }
  return <div className="home-modules">
    <section className="home-catalog" aria-label="بخش‌های دسته‌بندی‌شدهٔ خانه">
      {(selectedGroup ? [selectedGroup] : preferences.groupOrder).map(id => {
        const groupId = id as HomeGroupId, theme = GROUP_THEMES[groupId];
        const ids = preferences.groupModules[groupId].filter(key => visibleInMenu(access, byId.get(key)?.route ?? ""));
        return <section key={id} className={`home-group tone-${theme.tone}`} data-home-group={id}
          aria-label={selectedGroup ? theme.title : undefined}
          aria-labelledby={selectedGroup ? undefined : `home-group-${id}`}>
          {selectedGroup ? null : <header className="home-group-head">
            <span className="hub-tile-ic" aria-hidden="true"><Icon name={theme.icon} size={20} /></span>
            <h2 id={`home-group-${id}`}>{theme.title}</h2>
          </header>}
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
