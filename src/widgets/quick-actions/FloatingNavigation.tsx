import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { HOME_GROUPS } from "@/domain/home/homePreferences.rules";
import type { HomeGroupId } from "@/domain/home/homePreferences.types";
import type { Route } from "@/app/router";
import "./FloatingNavigation.css";
import { useBackGuard } from "@/shared/lib/useBackGuard";
import type { ModuleTone } from "@/shared/ui/ModuleTheme";
import { CompanionLauncher, type CompanionHostState } from "@/features/companion/ui/CompanionLauncher";
import { addActionsForRoute, type AddAction, type QuickAddKind } from "./addActions";

export type { QuickAddKind } from "./addActions";

const sideTabs: { id: HomeGroupId; label: string; icon: string }[] = [
  { id: "money", label: "مالی", icon: "i-wallet" },
  { id: "daily", label: "روزمره", icon: "i-check" },
  { id: "belongings", label: "وسایل", icon: "i-briefcase" },
  { id: "family", label: "خانواده", icon: "i-users" },
];
const homeTab = { id: "hub" as const, label: "خانه", icon: "i-home" };

export function FloatingNavigation({ route, activeGroup, onHome, onGroup, hidden, onAssistant, onQuickAdd, companion, tone = "teal" }: {
  route: Route;
  activeGroup?: HomeGroupId;
  onHome: () => void; onGroup: (id: HomeGroupId) => void; hidden: boolean;
  onAssistant: () => void;
  companion: CompanionHostState;
  onQuickAdd: (kind: QuickAddKind) => void;
  tone?: ModuleTone;
}) {
  const accessRef = useRef<HTMLDivElement>(null);
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const actions = addActionsForRoute(route, activeGroup);
  useBackGuard(menuOpen, () => closeMenu(true));
  useEffect(() => { if (hidden) closeMenu(); }, [hidden]);
  useEffect(() => { closeMenu(); }, [route, activeGroup]);

  useEffect(() => {
    if (!menuOpen) return;
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !accessRef.current?.contains(event.target)) {
        closeMenu();
      }
    };
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [menuOpen]);

  useEffect(() => {
    if (!menuOpen) return;
    accessRef.current?.querySelector<HTMLButtonElement>(".quick-add-menu button")?.focus();
  }, [menuOpen]);

  useEffect(() => {
    const onScroll = (event?: Event) => {
      const scroller = document.querySelector('.page-visit:not([hidden]) .page-scroll');
      if (event && event.target !== document && event.target !== scroller) return;
      const next = (scroller?.scrollTop ?? window.scrollY) > 32;
      setCollapsed(next);
      if (next) closeMenu();
    };
    onScroll();
    document.addEventListener("scroll", onScroll, { passive: true, capture: true });
    return () => document.removeEventListener("scroll", onScroll, true);
  }, [companion.module, activeGroup]);

  function closeMenu(restoreFocus = false) {
    if (restoreFocus || accessRef.current?.querySelector(".quick-add-menu")?.contains(document.activeElement)) {
      addButtonRef.current?.focus();
    }
    setMenuOpen(false);
  }

  function runQuickAdd(kind: QuickAddKind) {
    addButtonRef.current?.focus();
    closeMenu(false);
    onQuickAdd(kind);
  }

  function handleMenuKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeMenu(true);
      return;
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    const buttons = [...(event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"))];
    if (!buttons.length) return;
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1
      : event.key === "ArrowDown" ? (index + 1 + buttons.length) % buttons.length
        : (index - 1 + buttons.length) % buttons.length;
    event.preventDefault();
    buttons[next]?.focus();
  }

  function renderSideTab({ id, icon, label }: (typeof sideTabs)[number]) {
    const current = activeGroup === id;
    const title = HOME_GROUPS.find(group => group.id === id)?.title ?? label;
    return <button key={id} type="button" data-nav-group={id} aria-label={title} title={title}
      aria-current={current ? companion.module === "sections" ? "page" : "location" : undefined}
      onClick={() => onGroup(id)}>
      <svg aria-hidden="true"><use href={`#${icon}`} /></svg><span>{label}</span>
    </button>;
  }

  const homeCurrent = companion.module === "hub";
  const homeTitle = homeTab.label;

  return <div className="floating-access" data-module-tone={tone} hidden={hidden}>
    <div className="floating-access-controls">
    <nav className="floating-navigation" aria-label="دسترسی سریع">
      <div className="navigation-wing">
        {sideTabs.slice(0, 2).map(renderSideTab)}
      </div>
      <button type="button" className="navigation-home" data-nav-group={homeTab.id}
        aria-label={homeTitle} title={homeTitle} aria-current={homeCurrent ? "page" : undefined}
        onClick={onHome}>
        <svg aria-hidden="true"><use href={`#${homeTab.icon}`} /></svg><span>{homeTab.label}</span>
      </button>
      <div className="navigation-wing">
        {sideTabs.slice(2).map(renderSideTab)}
      </div>
    </nav>
    <CompanionLauncher host={companion} hidden={hidden} onOpenAssistant={onAssistant} />
    {actions.length ? <div ref={accessRef} className="floating-quick-zone">
    <button ref={addButtonRef} type="button" className={`floating-quick-add${collapsed ? " is-collapsed" : ""}`}
      aria-label="افزودن سریع" aria-haspopup="true" aria-expanded={menuOpen}
      aria-controls="quick-add-menu" onClick={() => {
        if (menuOpen) closeMenu(true);
        else setMenuOpen(true);
      }}>
      <svg aria-hidden="true"><use href="#i-plus" /></svg><span aria-hidden="true">افزودن</span>
    </button>
    <div id="quick-add-menu" className={`quick-add-menu${menuOpen ? " is-open" : ""}`} role="group"
      aria-hidden={!menuOpen} ref={element => { if (element) element.inert = !menuOpen; }}
      aria-label="گزینه‌های افزودن سریع" onKeyDown={handleMenuKeyDown}>
      {actions.map((action: AddAction) => <button key={action.kind} type="button" className="quick-add-item" data-module-tone={action.tone}
        onClick={() => runQuickAdd(action.kind)}>
        <svg aria-hidden="true"><use href={`#${action.icon}`} /></svg><span>{action.label}</span>
        <svg className="quick-add-arrow" aria-hidden="true"><use href="#i-arrow-l" /></svg>
      </button>)}
    </div>
    </div> : null}
    </div>
  </div>;
}
