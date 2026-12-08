export interface ViewportInput {
  layoutHeight: number; visualHeight: number; top: number; scale: number;
  baselineHeight: number; editing: boolean; coarse: boolean; installed: boolean; iosStandalone: boolean;
}

/** Geometry only; no focus, scrolling, React state, or device-string assumptions. */
export function viewportState(input: ViewportInput) {
  const normalScale = Math.abs(input.scale - 1) < 0.01;
  const height = normalScale ? input.visualHeight : input.layoutHeight;
  const top = normalScale ? input.top : 0;
  const obscured = Math.max(input.layoutHeight, input.baselineHeight) - height;
  const keyboard = normalScale && input.editing && input.coarse && obscured > 120;
  const fillCanvas = input.installed && !keyboard;
  return {
    keyboard,
    height: fillCanvas ? input.iosStandalone ? "100lvh" : "100dvh" : `${height}px`,
    top: fillCanvas ? "0px" : `${top}px`,
    visibleHeight: `${height}px`, visibleTop: `${top}px`,
    coveredBottom: fillCanvas && input.iosStandalone && normalScale
      ? `max(0px, calc(100lvh - ${height + top}px))` : "0px",
    bottomGap: `${normalScale && !fillCanvas ? Math.max(0, input.layoutHeight - height - top) : 0}px`,
  };
}

export function focusScrollDelta(field: { top: number; bottom: number }, area: { top: number; bottom: number }, gap = 12): number {
  if (area.bottom <= area.top + gap * 2) return 0;
  if (field.bottom - field.top > area.bottom - area.top - gap * 2) return Math.min(0, field.top - area.top - gap);
  if (field.bottom > area.bottom - gap) return field.bottom - area.bottom + gap;
  if (field.top < area.top + gap) return field.top - area.top - gap;
  return 0;
}

/** Move only the field's own scroll container; never scroll the document or ancestors. */
export function revealFocusedField() {
  if (window.visualViewport && Math.abs(window.visualViewport.scale - 1) >= 0.01) return;
  const field = document.activeElement;
  if (!(field instanceof HTMLElement) || !field.matches('input:not([type=checkbox]):not([type=radio]),textarea,select,[contenteditable=true]')
    || field.closest('[hidden],[inert]')) return;
  let container = field.parentElement;
  while (container && container !== document.body) {
    if (/(auto|scroll)/.test(getComputedStyle(container).overflowY) && container.scrollHeight > container.clientHeight) break;
    container = container.parentElement;
  }
  if (!container || container === document.body) return;
  const bounds = container.getBoundingClientRect();
  const viewport = window.visualViewport;
  const top = viewport?.offsetTop ?? 0, bottom = top + (viewport?.height ?? window.innerHeight);
  const delta = focusScrollDelta(field.getBoundingClientRect(), { top: Math.max(top, bounds.top), bottom: Math.min(bottom, bounds.bottom) });
  if (Math.abs(delta) > 1) container.scrollTop += delta;
}
