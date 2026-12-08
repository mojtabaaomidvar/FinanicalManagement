import { describe, expect, it } from "vitest";
import { focusScrollDelta, viewportState } from "./viewport";

const baseline = { layoutHeight: 844, visualHeight: 813, top: 0, scale: 1, baselineHeight: 844,
  editing: false, coarse: true, installed: true, iosStandalone: true };
describe("shared viewport and keyboard geometry", () => {
  it("keeps the measured installed iOS canvas and bounds sheets to visible area", () => {
    expect(viewportState(baseline)).toMatchObject({ height: "100lvh", keyboard: false, visibleHeight: "813px" });
  });
  it("does not guess a keyboard from focus with hardware keyboard or browser chrome", () => {
    expect(viewportState({ ...baseline, editing: true }).keyboard).toBe(false);
  });
  it("handles both visual-only and layout viewport keyboard resizes", () => {
    expect(viewportState({ ...baseline, visualHeight: 360, top: 24, editing: true })).toMatchObject({ height: "360px", top: "24px", keyboard: true });
    expect(viewportState({ ...baseline, layoutHeight: 360, visualHeight: 360, editing: true })).toMatchObject({ keyboard: true, height: "360px" });
  });
  it("allows zoom without mistaking it for a keyboard", () => {
    expect(viewportState({ ...baseline, visualHeight: 300, scale: 2, editing: true }).keyboard).toBe(false);
  });
  it("restores the installed canvas when the keyboard is closed", () => {
    expect(viewportState({ ...baseline, editing: false }).height).toBe("100lvh");
    expect(viewportState({ ...baseline, iosStandalone: false }).height).toBe("100dvh");
  });
  it("reveals only the obscured part and never recenters an already visible field", () => {
    const area = { top: 100, bottom: 400 };
    expect(focusScrollDelta({ top: 150, bottom: 200 }, area)).toBe(0);
    expect(focusScrollDelta({ top: 350, bottom: 450 }, area)).toBe(62);
    expect(focusScrollDelta({ top: 90, bottom: 150 }, area)).toBe(-22);
    expect(focusScrollDelta({ top: 80, bottom: 600 }, area)).toBe(-32);
  });
});
