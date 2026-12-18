import { Children, cloneElement, createContext, isValidElement, useContext, useEffect, useLayoutEffect, useRef, type HTMLAttributes, type ReactElement } from "react";
import { usePageActivity } from "@/shared/lib/pageActivity";
import { SectionThemeContext } from "./ModuleTheme";
import "./AppPage.css";

export const PageNavigationContext = createContext<{ back: () => void; canBack: boolean } | null>(null);
const useBrowserLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;
const PULL_RELEASE_HOLD_MS = 400;

export type PullToRefreshOptions = {
  enabled: boolean;
  onRefresh: () => void | Promise<unknown>;
  threshold?: number;
};

/** Existing source headers/copy stay intact; only scroll ownership is shared. */
export function AppPage({ children, className = "", pullToRefresh, showBack = true, ...props }: HTMLAttributes<HTMLElement> & { pullToRefresh?: PullToRefreshOptions; showBack?: boolean }) {
  const active = usePageActivity();
  const navigation = useContext(PageNavigationContext);
  const sectionTheme = useContext(SectionThemeContext);
  const scroll = useRef<HTMLDivElement>(null);
  const pullSurface = useRef<HTMLDivElement>(null);
  const cancelPull = useRef<(() => void) | null>(null);
  const position = useRef(0);
  const wasActive = useRef(active);
  const pullToRefreshRef = useRef(pullToRefresh);
  pullToRefreshRef.current = pullToRefresh;
  const activeRef = useRef(active);
  activeRef.current = active;
  // A scroll event may still be queued when navigation starts. Snapshot the
  // outgoing DOM before React hides it; layout-effect cleanup is already too late.
  if (wasActive.current && !active && scroll.current) position.current = scroll.current.scrollTop;
  wasActive.current = active;
  const elements = Children.toArray(children);
  const header = elements.find(child => isValidElement(child) && child.type === "header") as ReactElement<HTMLAttributes<HTMLElement>> | undefined;
  const hasPullToRefresh = Boolean(pullToRefresh);
  useEffect(() => { if (!active || !pullToRefresh?.enabled) cancelPull.current?.(); }, [active, pullToRefresh?.enabled]);
  useBrowserLayoutEffect(() => {
    if (!active) return;
    const restore = () => { if (scroll.current) scroll.current.scrollTop = position.current; };
    restore();
    const frame = requestAnimationFrame(restore);
    return () => cancelAnimationFrame(frame);
  }, [active]);
  useEffect(() => {
    const container = scroll.current;
    const surface = pullSurface.current;
    if (!container || !surface || !pullToRefreshRef.current) return;
    const indicator = container.querySelector<HTMLElement>("[data-pull-refresh-indicator]");
    const visual = indicator?.querySelector<HTMLElement>("[data-pull-refresh-visual]");
    const progress = indicator?.querySelector<HTMLElement>("[data-pull-refresh-progress]");
    const icon = indicator?.querySelector<HTMLElement>("[data-pull-refresh-icon]");
    let identifier: number | null = null;
    let startX = 0;
    let startY = 0;
    let distance = 0;
    let claimed = false;
    let running = false;
    let disposed = false;
    let hapticSent = false;
    let releaseTimer: ReturnType<typeof setTimeout> | undefined;
    let settleTimer: ReturnType<typeof setTimeout> | undefined;
    const threshold = () => {
      const value = pullToRefreshRef.current?.threshold ?? 68;
      return Number.isFinite(value) && value > 0 ? value : 68;
    };
    const finishSettle = () => {
      clearTimeout(settleTimer);
      delete surface.dataset.pullSettling;
      surface.style.removeProperty("transform");
      if (indicator) delete indicator.dataset.settling;
      visual?.style.removeProperty("opacity");
      icon?.style.removeProperty("transform");
      progress?.style.removeProperty("transform");
    };
    const settle = () => {
      delete surface.dataset.pullTracking;
      surface.dataset.pullSettling = "true";
      if (indicator) indicator.dataset.settling = "true";
      surface.style.transform = "translateY(0px)";
      if (visual) visual.style.opacity = "0";
      // The fallback also cleans up when the page is hidden before transitionend.
      clearTimeout(settleTimer);
      settleTimer = setTimeout(finishSettle, 250);
    };

    const resetGesture = () => {
      identifier = null;
      distance = 0;
      claimed = false;
      if (indicator) delete indicator.dataset.pulling;
      delete surface.dataset.pullTracking;
      if (!running) settle();
    };
    const cancelPending = () => {
      if (releaseTimer !== undefined) {
        clearTimeout(releaseTimer);
        releaseTimer = undefined;
        running = false;
        if (indicator) delete indicator.dataset.holding;
      }
      resetGesture();
    };
    cancelPull.current = cancelPending;
    const onStart = (event: TouchEvent) => {
      const options = pullToRefreshRef.current;
      if (!activeRef.current || !options?.enabled || running || event.touches.length !== 1 || container.scrollTop > 1) {
        resetGesture();
        return;
      }
      const target = event.target;
      if (target instanceof Element && target.closest("button, a, input, textarea, select, [contenteditable='true']")) {
        resetGesture();
        return;
      }
      for (let nested = target instanceof Element ? target : null; nested && nested !== container; nested = nested.parentElement) {
        if (nested.scrollHeight > nested.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(nested).overflowY)) {
          resetGesture();
          return;
        }
      }
      const touch = event.changedTouches[0];
      if (!touch) return;
      finishSettle();
      identifier = touch.identifier;
      startX = touch.clientX;
      startY = touch.clientY;
      distance = 0;
      hapticSent = false;
    };
    const onMove = (event: TouchEvent) => {
      if (identifier === null) return;
      const touch = Array.from(event.touches).find(item => item.identifier === identifier);
      if (!touch || event.touches.length !== 1 || !activeRef.current || !pullToRefreshRef.current?.enabled || container.scrollTop > 1) { resetGesture(); return; }
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;
      if (!claimed && Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      if (dy <= 0 || Math.abs(dx) > Math.abs(dy) * .8 || !event.cancelable) { resetGesture(); return; }
      distance = dy;
      claimed = true;
      if (event.cancelable) event.preventDefault();
      const limit = threshold();
      const fraction = Math.min(1, dy / limit);
      if (dy >= limit && !hapticSent) {
        hapticSent = true;
        // Haptics are optional: unsupported, denied or silent hardware never
        // changes the gesture or causes repeated pulses near the threshold.
        try { if (typeof navigator.vibrate === "function") navigator.vibrate(12); }
        catch { /* The visual ready state remains sufficient. */ }
      }
      // Direct manipulation: no React render or inherited CSS variable per move.
      const travel = Math.min(dy, limit) + (dy > limit ? Math.min(24, (dy - limit) * .2) : 0);
      surface.dataset.pullTracking = "true";
      surface.style.transform = `translateY(${travel}px)`;
      if (indicator) indicator.dataset.pulling = dy >= limit ? "ready" : "true";
      if (visual) visual.style.opacity = String(fraction);
      if (progress) progress.style.transform = `scaleX(${fraction})`;
      if (icon) icon.style.transform = `rotate(${fraction * 180}deg)`;
    };
    const onEnd = (event: TouchEvent) => {
      const ended = Array.from(event.changedTouches).find(item => item.identifier === identifier);
      if (identifier === null || !ended) return;
      distance = Math.max(0, ended.clientY - startY);
      const shouldRefresh = claimed && distance >= threshold() && activeRef.current && pullToRefreshRef.current?.enabled && !running;
      if (!shouldRefresh) { resetGesture(); return; }
      const limit = threshold();
      const releasedTravel = Math.min(distance, limit) + Math.min(24, Math.max(0, distance - limit) * .2);
      running = true;
      resetGesture();
      // Keep exactly the released pose before starting the existing callback.
      // The same lock covers both this hold and the network request.
      surface.dataset.pullTracking = "true";
      surface.style.transform = `translateY(${releasedTravel}px)`;
      if (visual) visual.style.opacity = "1";
      if (indicator) indicator.dataset.holding = "true";
      releaseTimer = setTimeout(() => {
        releaseTimer = undefined;
        if (disposed || !activeRef.current || !pullToRefreshRef.current?.enabled || document.hidden) {
          running = false;
          if (indicator) delete indicator.dataset.holding;
          resetGesture();
          return;
        }
        delete surface.dataset.pullTracking;
        surface.dataset.pullSettling = "true";
        surface.style.transform = "translateY(52px)";
        if (indicator) {
          delete indicator.dataset.holding;
          indicator.dataset.refreshing = "true";
        }
        let result: void | Promise<unknown>;
        try { result = pullToRefreshRef.current?.onRefresh(); }
        catch { result = undefined; }
        void Promise.resolve(result).catch(() => undefined).finally(() => {
          running = false;
          if (disposed) return;
          if (indicator) delete indicator.dataset.refreshing;
          settle();
        });
      }, PULL_RELEASE_HOLD_MS);
    };
    const onCancel = () => resetGesture();
    const onVisibility = () => { if (document.hidden) cancelPending(); };

    container.addEventListener("touchstart", onStart, { passive: true });
    container.addEventListener("touchmove", onMove, { passive: false });
    container.addEventListener("touchend", onEnd, { passive: true });
    container.addEventListener("touchcancel", onCancel, { passive: true });
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      disposed = true;
      cancelPull.current = null;
      clearTimeout(releaseTimer);
      finishSettle();
      if (indicator) { delete indicator.dataset.pulling; delete indicator.dataset.holding; delete indicator.dataset.refreshing; }
      container.removeEventListener("touchstart", onStart);
      container.removeEventListener("touchmove", onMove);
      container.removeEventListener("touchend", onEnd);
      container.removeEventListener("touchcancel", onCancel);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [hasPullToRefresh]);
  const backButton = showBack && navigation?.canBack ? <button key="page-back" type="button" className="icon-btn shared-page-back"
    aria-label="بازگشت به صفحهٔ قبل" onClick={navigation.back}>
    <svg aria-hidden="true"><use href="#i-arrow-r" /></svg>
  </button> : null;
  const watermark = sectionTheme ? <span key="section-watermark" className="section-header-watermark" aria-hidden="true">
    <svg><use href={`#${sectionTheme.icon}`} /></svg>
  </span> : null;
  return <section {...props} className={`${className} shared-app-page`}>
    {header ? cloneElement(header, { className: `${header.props.className ?? ""} shared-page-header` }, backButton, header.props.children, watermark) : null}
    <div ref={scroll} className="page-scroll" onScroll={event => {
      if (active) position.current = event.currentTarget.scrollTop;
    }}>{hasPullToRefresh ? <div ref={pullSurface} className="page-pull-surface">{elements.filter(child => child !== header)}</div> : elements.filter(child => child !== header)}</div>
  </section>;
}
