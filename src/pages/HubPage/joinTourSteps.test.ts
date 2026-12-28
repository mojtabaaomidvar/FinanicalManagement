import { describe, expect, it } from "vitest";
import type { AccessMap } from "@/shared/lib/featureGate";
import { buildJoinTour } from "./joinTourSteps";

const enabledAssistant: AccessMap = {
  assistant: { feature: "assistant", state: "enabled", notice: {} },
};

describe("first login tour", () => {
  it("has six essential stops and an optional seventh assistant stop", () => {
    const steps = buildJoinTour(enabledAssistant, true);
    expect(steps.map(step => step.id)).toEqual([
      "home", "group-money", "group-daily", "group-belongings", "group-family", "settings-entry", "assistant",
    ]);
    expect(steps).toHaveLength(7);
    expect(buildJoinTour({}, true)).toHaveLength(6);
    expect(buildJoinTour(enabledAssistant, false)).toHaveLength(6);
  });

  it("gives one general explanation for each bottom navigation section", () => {
    const steps = buildJoinTour(enabledAssistant, true);
    const groups = steps.filter(step => step.id.startsWith("group-"));
    expect(groups.map(step => [step.id, step.selector])).toEqual([
      ["group-money", '[data-nav-group="money"]'],
      ["group-daily", '[data-nav-group="daily"]'],
      ["group-belongings", '[data-nav-group="belongings"]'],
      ["group-family", '[data-nav-group="family"]'],
    ]);
    expect(groups.every(step => step.body.length > 10)).toBe(true);
    expect(steps.some(step => ["shopping", "chores", "calendar", "finance", "transactions"].includes(step.id))).toBe(false);
  });

  it("points to the real settings entry and omits a restricted assistant", () => {
    const steps = buildJoinTour({ assistant: { feature: "assistant", state: "restricted", notice: {} } }, true);
    expect(steps.find(step => step.id === "settings-entry")?.selector).toBe('[data-tour-anchor="settings-entry"]');
    expect(steps.some(step => step.id === "assistant")).toBe(false);
    expect(steps).toHaveLength(6);
  });
});
