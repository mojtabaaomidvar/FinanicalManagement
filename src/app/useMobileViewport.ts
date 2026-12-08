import { useEffect, useState } from "react";
import { revealFocusedField, viewportState } from "@/shared/lib/viewport";

export function useMobileViewport() {
  const [keyboard, setKeyboard] = useState(false);
  useEffect(() => {
    const viewport = window.visualViewport;
    const root = document.documentElement;
    let frame = 0, revealFrame = 0;
    let baselineHeight = window.innerHeight;
    let width = window.innerWidth;
    const properties = ["--app-viewport-height", "--app-viewport-top", "--app-visible-height", "--app-visible-top", "--app-viewport-covered-bottom", "--app-viewport-bottom-gap"];
    const update = () => {
      const editing = document.activeElement?.matches("textarea, input:not([type=checkbox]):not([type=radio]), [contenteditable=true]") ?? false;
      if (Math.abs(window.innerWidth - width) > 100) { width = window.innerWidth; baselineHeight = window.innerHeight; }
      if (!editing) baselineHeight = Math.max(baselineHeight, window.innerHeight);
      const iosStandalone = (navigator as Navigator & { standalone?: boolean }).standalone === true;
      const installed = matchMedia("(display-mode: standalone)").matches
        || matchMedia("(display-mode: fullscreen)").matches
        || iosStandalone;
      const state = viewportState({ layoutHeight: window.innerHeight, visualHeight: viewport?.height ?? window.innerHeight,
        top: viewport?.offsetTop ?? 0, scale: viewport?.scale ?? 1, baselineHeight, editing,
        coarse: matchMedia("(pointer: coarse)").matches, installed, iosStandalone });
      const values = [state.height, state.top, state.visibleHeight, state.visibleTop, state.coveredBottom, state.bottomGap];
      properties.forEach((property, index) => {
        if (root.style.getPropertyValue(property) !== values[index]) root.style.setProperty(property, values[index]);
      });
      setKeyboard(previous => previous === state.keyboard ? previous : state.keyboard);
      cancelAnimationFrame(revealFrame);
      revealFrame = requestAnimationFrame(revealFocusedField);
    };
    const schedule = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(update); };
    update();
    viewport?.addEventListener("resize", schedule);
    viewport?.addEventListener("scroll", schedule);
    window.addEventListener("resize", schedule);
    document.addEventListener("focusin", schedule);
    document.addEventListener("focusout", schedule);
    return () => {
      viewport?.removeEventListener("resize", schedule); viewport?.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      document.removeEventListener("focusin", schedule); document.removeEventListener("focusout", schedule);
      cancelAnimationFrame(frame); cancelAnimationFrame(revealFrame);
      properties.forEach(property => root.style.removeProperty(property));
    };
  }, []);
  return keyboard;
}
