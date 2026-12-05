import { useEffect, useState } from "react";

export function useMobileViewport() {
  const [keyboard, setKeyboard] = useState(false);
  useEffect(() => {
    const viewport = window.visualViewport;
    const root = document.documentElement;
    const update = () => {
      // Pinch zoom must not be mistaken for an on-screen keyboard.
      const normalScale = !viewport || Math.abs(viewport.scale - 1) < 0.01;
      const height = normalScale ? viewport?.height ?? window.innerHeight : window.innerHeight;
      const top = normalScale ? viewport?.offsetTop ?? 0 : 0;
      const editing = document.activeElement?.matches("textarea, input:not([type=checkbox]):not([type=radio]), [contenteditable=true]") ?? false;
      const keyboardOpen = normalScale && (window.innerHeight - height > 120 || editing && matchMedia("(pointer: coarse)").matches);
      const iosStandalone = (navigator as Navigator & { standalone?: boolean }).standalone === true;
      const installed = matchMedia("(display-mode: standalone)").matches
        || matchMedia("(display-mode: fullscreen)").matches
        || iosStandalone;
      // An installed app owns the full CSS canvas. A shorter visual viewport
      // must only shrink it while editing, not leave a permanent bottom strip.
      const fillCanvas = installed && !keyboardOpen;
      // The owner's iOS Home Screen reports dvh=813 but lvh=844 on an 844px
      // screen. Use that CSS canvas only here; browser chrome and keyboards
      // still follow the visual viewport rather than a physical screen size.
      const canvasHeight = iosStandalone ? "100lvh" : "100dvh";
      root.style.setProperty("--app-viewport-height", fillCanvas ? canvasHeight : `${height}px`);
      root.style.setProperty("--app-viewport-top", fillCanvas ? "0px" : `${top}px`);
      // Keep navigation labels above the part of the large iOS canvas that
      // falls outside the visible viewport, while its surface still fills it.
      const coveredBottom = fillCanvas && iosStandalone && normalScale
        ? `max(0px, calc(100lvh - ${height + top}px))` : "0px";
      root.style.setProperty("--app-viewport-covered-bottom", coveredBottom);
      // The visible viewport can already end above the browser's bottom area.
      // Reserve only the safe area still inside it, rather than adding it twice.
      const bottomGap = normalScale && !fillCanvas ? Math.max(0, root.clientHeight - height - top) : 0;
      root.style.setProperty("--app-viewport-bottom-gap", `${bottomGap}px`);
      setKeyboard(keyboardOpen);
    };
    update();
    viewport?.addEventListener("resize", update);
    viewport?.addEventListener("scroll", update);
    window.addEventListener("resize", update);
    document.addEventListener("focusin", update);
    document.addEventListener("focusout", update);
    return () => {
      viewport?.removeEventListener("resize", update); viewport?.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
      document.removeEventListener("focusin", update); document.removeEventListener("focusout", update);
      root.style.removeProperty("--app-viewport-height"); root.style.removeProperty("--app-viewport-top");
      root.style.removeProperty("--app-viewport-bottom-gap");
      root.style.removeProperty("--app-viewport-covered-bottom");
    };
  }, []);
  return keyboard;
}
