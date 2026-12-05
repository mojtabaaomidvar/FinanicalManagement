import { Children, cloneElement, createContext, isValidElement, useContext, useEffect, useLayoutEffect, useRef, type HTMLAttributes, type ReactElement } from "react";
import { usePageActivity } from "@/shared/lib/pageActivity";
import "./AppPage.css";

export const PageNavigationContext = createContext<{ back: () => void; canBack: boolean } | null>(null);
const useBrowserLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

export type PullToRefreshOptions = {
  enabled: boolean;
  onRefresh: () => void | Promise<unknown>;
  threshold?: number;
};

/** Existing source headers/copy stay intact; only scroll ownership is shared. */
export function AppPage({ children, className = "", pullToRefresh, ...props }: HTMLAttributes<HTMLElement> & { pullToRefresh?: PullToRefreshOptions }) {
  const active = usePageActivity();
  const navigation = useContext(PageNavigationContext);
  const scroll = useRef<HTMLDivElement>(null);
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
  useBrowserLayoutEffect(() => {
    if (!active) return;
    const restore = () => { if (scroll.current) scroll.current.scrollTop = position.current; };
    restore();
    const frame = requestAnimationFrame(restore);
    return () => cancelAnimationFrame(frame);
  }, [active]);
  useEffect(() => {
    const container = scroll.current;
    if (!container || !pullToRefreshRef.current) return;
    const indicator = container.querySelector<HTMLElement>("[data-pull-refresh-indicator]");
    let identifier: number | null = null;
    let startX = 0;
    let startY = 0;
    let distance = 0;
    let claimed = false;
    let running = false;

    const resetGesture = () => {
      identifier = null;
      distance = 0;
      claimed = false;
      if (!indicator) return;
      indicator.style.removeProperty("transform");
      delete indicator.dataset.pulling;
    };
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
      identifier = touch.identifier;
      startX = touch.clientX;
      startY = touch.clientY;
      distance = 0;
    };
    const onMove = (event: TouchEvent) => {
      if (identifier === null) return;
      const touch = Array.from(event.touches).find(item => item.identifier === identifier);
      if (!touch || event.touches.length !== 1 || !activeRef.current || !pullToRefreshRef.current?.enabled || container.scrollTop > 1) { resetGesture(); return; }
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      if (dy <= 0 || Math.abs(dx) > Math.abs(dy) * .8 || !event.cancelable) { resetGesture(); return; }
      distance = dy;
      if (dy < 8) return;
      claimed = true;
      if (event.cancelable) event.preventDefault();
      if (indicator) {
        const threshold = pullToRefreshRef.current?.threshold ?? 68;
        indicator.style.transform = `translateY(${Math.min(dy, threshold) - 44}px)`;
        indicator.dataset.pulling = dy >= threshold ? "ready" : "true";
      }
    };
    const onEnd = (event: TouchEvent) => {
      if (identifier === null || !Array.from(event.changedTouches).some(item => item.identifier === identifier)) return;
      const threshold = pullToRefreshRef.current?.threshold ?? 68;
      const shouldRefresh = claimed && distance >= threshold && activeRef.current && pullToRefreshRef.current?.enabled && !running;
      resetGesture();
      if (!shouldRefresh) return;
      running = true;
      if (indicator) {
        indicator.dataset.refreshing = "true";
      }
      let result: void | Promise<unknown>;
      try { result = pullToRefreshRef.current?.onRefresh(); }
      catch { result = undefined; }
      void Promise.resolve(result).catch(() => undefined).finally(() => {
        running = false;
        if (indicator) {
          delete indicator.dataset.refreshing;
          indicator.style.removeProperty("transform");
        }
      });
    };
    const onCancel = () => resetGesture();

    container.addEventListener("touchstart", onStart, { passive: true });
    container.addEventListener("touchmove", onMove, { passive: false });
    container.addEventListener("touchend", onEnd, { passive: true });
    container.addEventListener("touchcancel", onCancel, { passive: true });
    return () => {
      container.removeEventListener("touchstart", onStart);
      container.removeEventListener("touchmove", onMove);
      container.removeEventListener("touchend", onEnd);
      container.removeEventListener("touchcancel", onCancel);
    };
  }, []);
  const backButton = navigation?.canBack ? <button key="page-back" type="button" className="icon-btn shared-page-back"
    aria-label="بازگشت به صفحهٔ قبل" onClick={navigation.back}>
    <svg aria-hidden="true"><use href="#i-arrow-r" /></svg>
  </button> : null;
  return <section {...props} className={`${className} shared-app-page`}>
    {header ? cloneElement(header, { className: `${header.props.className ?? ""} shared-page-header` }, backButton, header.props.children) : null}
    <div ref={scroll} className="page-scroll" onScroll={event => {
      if (active) position.current = event.currentTarget.scrollTop;
    }}>{elements.filter(child => child !== header)}</div>
  </section>;
}
