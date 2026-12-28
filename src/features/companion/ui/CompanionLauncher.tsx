import { useEffect, useMemo, useRef, useState } from "react";
import { createCompanionEvents, companionModule } from "../model/events";
import { hasNativeCompanion, nativeCompanion } from "../model/native";
import type { IntegratedCompanionRuntime } from "../runtime/integrated-runtime.mjs";
import "./companion.css";

export interface CompanionHostState {
  module: string; open: boolean; thinking: boolean; responding: boolean; suggestionAvailable: boolean;
  error: boolean; critical: boolean; keyboardOpen: boolean;
}

const MOBILE_STAGE_SIZE = 84;
const DESKTOP_STAGE_SIZE = 112;

function companionStageSize() {
  return matchMedia('(max-width: 700px)').matches ? MOBILE_STAGE_SIZE : DESKTOP_STAGE_SIZE;
}

export function CompanionLauncher({ host, onOpenAssistant, hidden, tourActive = false }: {
  host: CompanionHostState; onOpenAssistant: () => void; hidden: boolean; tourActive?: boolean;
}) {
  const element = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null), ripple = useRef<HTMLSpanElement>(null);
  const runtime = useRef<IntegratedCompanionRuntime | null>(null);
  const events = useMemo(createCompanionEvents, []);
  const [ready, setReady] = useState(false), [failed, setFailed] = useState(false), [retry, setRetry] = useState(0);
  const animations = true, quality = "low";
  const [interaction, setInteraction] = useState(false), [background, setBackground] = useState(document.hidden);
  const native = hasNativeCompanion();
  const visible = !hidden && !interaction && !background;
  const current = useRef({ visible, animations }); current.current = { visible, animations };

  useEffect(() => {
    const editing = () => document.activeElement?.matches('input:not([type=checkbox]):not([type=radio]),textarea,[contenteditable=true]') ?? false;
    const update = () => {
      const critical = host.critical || Boolean(document.querySelector('.modal-overlay,.dp-overlay,dialog[open]:not(.join-tour-layer)'));
      const isEditing = editing();
      setInteraction(critical || host.keyboardOpen || isEditing);
      events.emit({ type: "user.interaction", critical, keyboardOpen: host.keyboardOpen, editing: isEditing });
    };
    const visibility = () => {
      setBackground(document.hidden);
      events.emit({ type: document.hidden ? "application.background" : "application.foreground" });
    };
    const pointer = (event: PointerEvent) => { if (event.isPrimary) {
      if (tourActive) return;
      runtime.current?.handleScreenTouch(event);
      if (native) void nativeCompanion.touch().catch(() => {});
    } };
    const observer = new MutationObserver(update);
    observer.observe(document.body, { childList: true, subtree: true });
    document.addEventListener("focusin", update); document.addEventListener("focusout", update);
    document.addEventListener("visibilitychange", visibility);
    document.addEventListener("pointerdown", pointer, { capture: true, passive: true });
    update(); visibility();
    return () => {
      observer.disconnect(); document.removeEventListener("focusin", update); document.removeEventListener("focusout", update);
      document.removeEventListener("visibilitychange", visibility); document.removeEventListener("pointerdown", pointer, true);
    };
  }, [events, host.critical, host.keyboardOpen, native, tourActive]);

  useEffect(() => {
    events.emit({ type: "module.changed", module: companionModule(host.module) });
    events.emit({ type: !host.open ? "assistant.closed" : host.error ? "assistant.error" : host.thinking ? "assistant.thinking"
      : host.responding ? "assistant.responding" : "assistant.opened" });
    if (host.open && host.suggestionAvailable) events.emit({ type: "assistant.suggestion_available" });
  }, [events, host.module, host.open, host.error, host.thinking, host.responding, host.suggestionAvailable]);

  useEffect(() => {
    let active = true, unsubscribe: (() => void) | undefined;
    let instance: IntegratedCompanionRuntime | undefined;
    let nativeListener: { remove(): Promise<void> } | undefined;
    setReady(false); setFailed(false);
    const fail = (error?: unknown) => {
      if (!active) return;
      if (import.meta.env.MODE === "copy-workbench" && element.current) {
        Object.defineProperty(element.current, "__companionError", { configurable: true, value: error instanceof Error ? error.message : String(error) });
      }
      setFailed(true); setReady(false); instance?.dispose(); runtime.current = null;
      if (native) void nativeCompanion.dispose().catch(() => {});
    };
    void (async () => {
      if (native) {
        const rect = element.current!.querySelector('.companion-stage')!.getBoundingClientRect();
        nativeListener = await nativeCompanion.addListener("companionError", fail);
        if (!active) { await nativeListener.remove(); return; }
        await nativeCompanion.mount({ x: rect.left, y: rect.top, width: rect.width || companionStageSize(), height: rect.height || companionStageSize(), quality,
          animationsEnabled: current.current.animations, reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches });
        if (!active) { await nativeCompanion.dispose(); return; }
        unsubscribe = events.subscribe(event => { void nativeCompanion.dispatch({ event }).catch(fail); });
      } else {
        const { IntegratedCompanionRuntime: Runtime } = await import("../runtime/integrated-runtime.mjs");
        if (!active) return;
        instance = new Runtime({ canvas: canvas.current!, screenEffect: ripple.current!, assetBase: "/companion/v1.0-rc1/", quality, transparent: true });
        runtime.current = instance;
        if (import.meta.env.MODE === "copy-workbench") {
          Object.defineProperty(element.current!, "__companionRuntime", { configurable: true, value: instance });
        }
        instance.addEventListener("error", fail);
        unsubscribe = events.subscribe(event => instance?.dispatch(event));
        await instance.init();
        if (!active) { instance.dispose(); return; }
        instance.setAnimationsEnabled(current.current.animations); instance.setVisible(current.current.visible);
      }
      if (active) setReady(true);
    })().catch(fail);
    return () => {
      active = false; unsubscribe?.(); instance?.dispose(); runtime.current = null;
      if (element.current) delete (element.current as HTMLDivElement & { __companionRuntime?: unknown }).__companionRuntime;
      void nativeListener?.remove();
      if (native) void nativeCompanion.dispose().catch(() => {});
    };
  }, [events, native, quality, retry]);

  useEffect(() => {
    const update = () => {
      runtime.current?.setVisible(visible); runtime.current?.setAnimationsEnabled(animations);
      if (!native || !ready) return;
      const rect = element.current!.querySelector('.companion-stage')!.getBoundingClientRect();
      void nativeCompanion.update({ x: rect.left, y: rect.top, width: rect.width, height: rect.height, visible: visible && !tourActive,
        animationsEnabled: animations, reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches }).catch(() => setFailed(true));
    };
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    const observer = new ResizeObserver(update); if (element.current) observer.observe(element.current);
    update(); window.addEventListener("resize", update); window.visualViewport?.addEventListener("resize", update); motion.addEventListener("change", update);
    return () => { observer.disconnect(); window.removeEventListener("resize", update); window.visualViewport?.removeEventListener("resize", update); motion.removeEventListener("change", update); };
  }, [animations, native, ready, visible, tourActive]);

  return <div ref={element} className="companion-launcher floating-assistant" hidden={hidden || interaction || background}
    data-companion-ready={ready} data-companion-renderer={native ? "native" : "web"}>
    <button type="button" className="companion-stage" data-tour-anchor="assistant" aria-label="بازکردن دستیار خانه‌یار" onClick={onOpenAssistant}>
      <canvas ref={canvas} aria-hidden="true" hidden={native || failed} />
      <span ref={ripple} className="companion-screen-ripple" aria-hidden="true" />
      {!ready || failed || (native && tourActive) ? <span className="companion-fallback">دستیار</span> : null}
    </button>
    {failed ? <div className="companion-error" role="status"><span>نمایش همراه آماده نشد.</span><button type="button" onClick={() => setRetry(value => value + 1)}>تلاش دوباره</button></div> : null}
  </div>;
}
