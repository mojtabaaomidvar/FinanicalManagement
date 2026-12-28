import { useLayoutEffect, useRef } from "react";
import { toFa } from "@/shared/lib/digits";
import { useBackGuard } from "@/shared/lib/useBackGuard";
import type { TourStep } from "./joinTourSteps";
import "./JoinTour.css";

const edge = 12;
const gap = 17;
const ring = 4;

export function JoinTour({ steps, index, onSelect, onClose }: {
  steps: readonly TourStep[];
  index: number;
  onSelect: (id: string) => void;
  onClose: () => void;
}) {
  const step = steps[index];
  const dialog = useRef<HTMLDialogElement>(null);
  const card = useRef<HTMLElement>(null);
  const shade = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  useBackGuard(true, onClose);

  useLayoutEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    return () => modal.close();
  }, []);

  useLayoutEffect(() => {
    const modal = dialog.current!;
    const popup = card.current!;
    const shell = modal.parentElement!;
    const viewport = window.visualViewport;
    let frame = 0;
    let scroller: HTMLElement | null = null;
    let previousScroll = 0;

    function update() {
      frame = 0;
      const width = modal.clientWidth;
      const height = modal.clientHeight;
      if (!width || !height) return;
      const viewportRect = modal.getBoundingClientRect();
      const safe = getComputedStyle(modal);
      const limits = {
        left: edge + (parseFloat(safe.paddingLeft) || 0), right: width - edge - (parseFloat(safe.paddingRight) || 0),
        top: edge + (parseFloat(safe.paddingTop) || 0), bottom: height - edge - (parseFloat(safe.paddingBottom) || 0),
      };
      const target = [...shell.querySelectorAll<HTMLElement>(step.selector)].find(element =>
        !element.closest("[hidden]") && element.getClientRects().length && getComputedStyle(element).visibility === "visible");
      const container = target?.closest<HTMLElement>(".page-scroll");
      if (target && container) {
        if (scroller !== container) {
          scroller = container;
          previousScroll = container.scrollTop;
          resize.observe(target);
        }
        const rect = target.getBoundingClientRect();
        const scrollRect = container.getBoundingClientRect();
        const nav = shell.querySelector(".floating-navigation")?.getBoundingClientRect();
        const visibleBottom = Math.min(scrollRect.bottom, nav?.height ? nav.top - 20 : scrollRect.bottom);
        const start = scrollRect.top + ring + 2;
        const end = visibleBottom - ring - 2;
        if (rect.top < start - 1 || rect.bottom > end + 1) {
          container.scrollTop += (rect.top + rect.bottom - start - end) / 2;
        }
      }
      const bounds = target?.getBoundingClientRect();
      const wantedLeft = bounds ? Math.max(0, bounds.left - viewportRect.left - ring) : 0;
      const wantedTop = bounds ? Math.max(0, bounds.top - viewportRect.top - ring) : 0;
      const wantedRight = bounds ? Math.min(width, bounds.right - viewportRect.left + ring) : 0;
      const wantedBottom = bounds ? Math.min(height, bounds.bottom - viewportRect.top + ring) : 0;
      const lit = Boolean(bounds?.width && bounds.height && wantedRight > wantedLeft && wantedBottom > wantedTop);
      const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
      const css = (key: string, value: number) => modal.style.setProperty(key, `${value}px`);
      css("--tour-x1", lit ? wantedLeft : 0);
      css("--tour-y1", lit ? wantedTop : 0);
      css("--tour-x2", lit ? wantedRight : 0);
      css("--tour-y2", lit ? wantedBottom : 0);
      modal.dataset.tourAnchored = String(lit);
      const x = wantedLeft, y = wantedTop, r = wantedRight, b = wantedBottom;
      const radius = Math.min(step.id === "home" || step.id === "settings-entry" || step.id === "notifications" ? 40 : 16, (r - x) / 2, (b - y) / 2);
      css("--tour-radius", radius);
      // A single rounded hole keeps the original control sharp without copying its DOM.
      const hole = `M${x + radius} ${y} H${r - radius} Q${r} ${y} ${r} ${y + radius} V${b - radius} Q${r} ${b} ${r - radius} ${b} H${x + radius} Q${x} ${b} ${x} ${b - radius} V${y + radius} Q${x} ${y} ${x + radius} ${y}Z`;
      shade.current!.style.clipPath = lit ? `path(evenodd, "M0 0H${width}V${height}H0Z ${hole}")` : "none";

      const maxHeight = Math.max(0, limits.bottom - limits.top);
      const popupWidth = Math.min(height < 510 ? 392 : 352, Math.max(0, limits.right - limits.left));
      css("--tour-popup-width", popupWidth);
      // Measure the new text without the previous step's height or scrollbar.
      css("--tour-popup-height", maxHeight);
      const naturalHeight = () => Math.ceil(popup.getBoundingClientRect().height);
      const above = wantedTop - limits.top - gap;
      const below = limits.bottom - wantedBottom - gap;
      const right = limits.right - wantedRight - gap;
      const leftSpace = wantedLeft - limits.left - gap;
      modal.removeAttribute("data-tour-compact");
      if (lit && Math.max(above, below) < naturalHeight() && Math.max(right, leftSpace) < popupWidth) {
        modal.dataset.tourCompact = "true";
      }
      const popupHeight = naturalHeight();
      let left = (width - popupWidth) / 2;
      let top = (height - popupHeight) / 2;
      let heightLimit = maxHeight;
      if (lit) {
        left = (wantedLeft + wantedRight - popupWidth) / 2;
        if (below >= popupHeight) top = wantedBottom + gap;
        else if (above >= popupHeight) top = wantedTop - gap - popupHeight;
        else if (leftSpace >= popupWidth || right >= popupWidth) {
          left = leftSpace >= popupWidth ? wantedLeft - gap - popupWidth : wantedRight + gap;
          top = (wantedTop + wantedBottom - popupHeight) / 2;
        } else {
          heightLimit = Math.max(0, above, below);
          top = below >= above ? wantedBottom + gap : limits.top;
        }
      }
      left = clamp(left, limits.left, limits.right - popupWidth);
      top = clamp(top, limits.top, limits.bottom - Math.min(popupHeight, heightLimit));
      css("--tour-popup-left", left);
      css("--tour-popup-top", top);
      css("--tour-popup-height", heightLimit);
      css("--tour-tip-x", left + clamp((x + r) / 2 - left, 24, popupWidth - 24));
      css("--tour-tip-y", top > b ? top : top + popup.offsetHeight);
      modal.dataset.tourTip = lit && (top > b || top + popup.offsetHeight < y) ? "true" : "false";
    }

    const refresh = () => { if (!frame) frame = requestAnimationFrame(update); };
    const observer = new MutationObserver(records => {
      if (records.some(record => !modal.contains(record.target))) refresh();
    });
    observer.observe(shell, { subtree: true, childList: true, attributes: true, attributeFilter: ["hidden", "class"] });
    const resize = new ResizeObserver(refresh);
    resize.observe(modal);
    resize.observe(popup);
    viewport?.addEventListener("resize", refresh);
    viewport?.addEventListener("scroll", refresh);
    window.addEventListener("scroll", refresh, true);
    update();
    refresh();
    popup.scrollTop = 0;
    title.current?.focus({ preventScroll: true });
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      resize.disconnect();
      viewport?.removeEventListener("resize", refresh);
      viewport?.removeEventListener("scroll", refresh);
      window.removeEventListener("scroll", refresh, true);
      if (scroller) scroller.scrollTop = previousScroll;
    };
  }, [step.id, step.selector]);

  return <dialog ref={dialog} className="join-tour-layer" data-tour-step={step.id} aria-labelledby="join-tour-title"
    aria-describedby="join-tour-description" onCancel={event => { event.preventDefault(); onClose(); }}>
    <div aria-hidden="true" ref={shade} className="join-tour-shade" />
    <div aria-hidden="true" className="join-tour-highlight" />
    <div aria-hidden="true" className="join-tour-tip" />
    <section className="join-tour-popover" ref={card}>
      <div className="join-tour-header">
        <p className="join-tour-progress">مرحلهٔ {toFa(index + 1)} از {toFa(steps.length)}</p>
        <button type="button" className="join-tour-skip" onClick={() => onClose()}>رد کردن تور</button>
      </div>
      <div className="join-tour-description">
        <h2 ref={title} tabIndex={-1} id="join-tour-title">{step.title}</h2>
        <p id="join-tour-description">{step.body}</p>
      </div>
      <div className="join-tour-actions">
        <button type="button" className="btn-secondary" disabled={index === 0} onClick={() => onSelect(steps[index - 1].id)}>قبلی</button>
        {index === steps.length - 1 ? <button type="button" className="btn-primary" onClick={() => onClose()}>پایان تور</button>
          : <button type="button" className="btn-primary" onClick={() => onSelect(steps[index + 1].id)}>بعدی</button>}
      </div>
    </section>
  </dialog>;
}
