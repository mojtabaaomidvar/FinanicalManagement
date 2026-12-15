import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { HOME_GROUPS } from "@/domain/home/homePreferences.rules";
import type { HomeGroupId } from "@/domain/home/homePreferences.types";
import "./FloatingNavigation.css";
import { useBackGuard } from "@/shared/lib/useBackGuard";
import type { ModuleTone } from "@/shared/ui/ModuleTheme";
import { CompanionLauncher, type CompanionHostState } from "@/features/companion/ui/CompanionLauncher";

export type QuickAddKind = "expense" | "income" | "transfer" | "shopping" | "task" | "activity" | "meal";

const QUICK_ITEMS: { kind: QuickAddKind; icon: string; label: string; tone: ModuleTone }[] = [
  { kind: "shopping", icon: "i-cart", label: "قلم خرید", tone: "lime" },
  { kind: "task", icon: "i-check", label: "کار خانه", tone: "emerald" },
  { kind: "activity", icon: "i-calendar", label: "رویداد خانوادگی", tone: "rose" },
  { kind: "meal", icon: "i-food", label: "وعدهٔ غذایی", tone: "copper" },
];

const tabs: { id: HomeGroupId | "hub"; label: string; icon: string }[] = [
  { id: "money", label: "مالی", icon: "i-wallet" },
  { id: "daily", label: "روزمره", icon: "i-check" },
  { id: "hub", label: "خانه", icon: "i-home" },
  { id: "belongings", label: "وسایل", icon: "i-briefcase" },
  { id: "family", label: "خانواده", icon: "i-users" },
];

export function FloatingNavigation({ activeGroup, onHome, onGroup, hidden, onAssistant, onQuickAdd, companion, tone = "teal" }: {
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
  const [financeOpen, setFinanceOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  useBackGuard(menuOpen, () => closeMenu(true));
  useBackGuard(menuOpen && financeOpen, () => setFinanceOpen(false));
  useEffect(() => { if (hidden) closeMenu(); }, [hidden]);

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
  }, [menuOpen, financeOpen]);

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
      if (financeOpen) { setFinanceOpen(false); return; }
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

  return <div className="floating-access" data-module-tone={tone} hidden={hidden}>
    <div className="floating-access-controls">
    <nav className="floating-navigation" aria-label="دسترسی سریع">
      <span className="navigation-spotlight" aria-hidden="true" />
      {tabs.map(({ id, icon, label }) => {
        const current = id === "hub" ? companion.module === "hub" : activeGroup === id;
        const title = HOME_GROUPS.find(group => group.id === id)?.title ?? label;
        return <button key={id} type="button" data-nav-group={id} aria-label={title} title={title}
          aria-current={current ? id === "hub" || companion.module === "sections" ? "page" : "location" : undefined}
          onClick={() => id === "hub" ? onHome() : onGroup(id)}>
          <svg aria-hidden="true"><use href={`#${icon}`} /></svg><span>{label}</span>
        </button>;
      })}
    </nav>
    <CompanionLauncher host={companion} hidden={hidden} onOpenAssistant={onAssistant} />
    <div ref={accessRef} className="floating-quick-zone">
    <button ref={addButtonRef} type="button" className={`floating-quick-add${collapsed ? " is-collapsed" : ""}`}
      aria-label="افزودن سریع" aria-haspopup="true" aria-expanded={menuOpen}
      aria-controls="quick-add-menu" onClick={() => {
        if (menuOpen) closeMenu(true);
        else { setFinanceOpen(false); setMenuOpen(true); }
      }}>
      <svg aria-hidden="true"><use href="#i-plus" /></svg><span aria-hidden="true">افزودن</span>
    </button>
    <div id="quick-add-menu" className={`quick-add-menu${menuOpen ? " is-open" : ""}`} role="group"
      aria-hidden={!menuOpen} ref={element => { if (element) element.inert = !menuOpen; }}
      onTransitionEnd={event => { if (event.target === event.currentTarget && event.propertyName === "opacity" && !menuOpen) setFinanceOpen(false); }}
      aria-label={financeOpen ? "نوع تراکنش مالی" : "گزینه‌های افزودن سریع"} onKeyDown={handleMenuKeyDown}>
      {financeOpen ? <>
        <button type="button" className="quick-add-back" onClick={() => setFinanceOpen(false)}>
          <svg aria-hidden="true"><use href="#i-arrow-r" /></svg><span>بازگشت به افزودن</span>
        </button>
        <p className="quick-add-heading">تراکنش مالی</p>
        <button type="button" className="quick-add-item" data-module-tone="sky" onClick={() => runQuickAdd("expense")}>
          <svg aria-hidden="true"><use href="#i-bill" /></svg><span>هزینه</span>
        </button>
        <button type="button" className="quick-add-item" data-module-tone="sky" onClick={() => runQuickAdd("income")}>
          <svg aria-hidden="true"><use href="#i-arrow-l" /></svg><span>درآمد</span>
        </button>
        <button type="button" className="quick-add-item" data-module-tone="sky" onClick={() => runQuickAdd("transfer")}>
          <svg aria-hidden="true"><use href="#i-repeat" /></svg><span>انتقال</span>
        </button>
      </> : <>
        <button type="button" className="quick-add-item" data-module-tone="sky" aria-haspopup="true" aria-expanded={financeOpen}
          onClick={() => setFinanceOpen(true)}>
          <svg aria-hidden="true"><use href="#i-wallet" /></svg><span>تراکنش مالی</span>
          <svg className="quick-add-arrow" aria-hidden="true"><use href="#i-arrow-l" /></svg>
        </button>
        {QUICK_ITEMS.map(item => <button key={item.kind} type="button" className="quick-add-item" data-module-tone={item.tone}
          onClick={() => runQuickAdd(item.kind)}>
          <svg aria-hidden="true"><use href={`#${item.icon}`} /></svg><span>{item.label}</span>
          <svg className="quick-add-arrow" aria-hidden="true"><use href="#i-arrow-l" /></svg>
        </button>)}
      </>}
    </div>
    </div>
    </div>
  </div>;
}
