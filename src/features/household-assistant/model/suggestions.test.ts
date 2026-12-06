import { describe, expect, it } from "vitest";
import { assistantSuggestions, type SuggestionSnapshot } from "./suggestions";

const snapshot = (overrides: Partial<SuggestionSnapshot> = {}): SuggestionSnapshot => ({
  route: "hub", memberId: "member", familyId: "family", offline: false, loading: false, incomplete: false,
  disabledFeatures: [], tasks: [], shoppingLists: [], inventory: [], ...overrides,
});

describe("assistant request starters", () => {
  it("requires the current member and family, with no anonymous carry-over", () => {
    expect(assistantSuggestions(snapshot({ memberId: "" }))).toEqual([]);
    expect(assistantSuggestions(snapshot({ familyId: "" }))).toEqual([]);
  });

  it("uses the opened route while preserving finance as a read-only request", () => {
    expect(assistantSuggestions(snapshot({ route: "meals" }))[0].id).toBe("meals");
    expect(assistantSuggestions(snapshot({ route: "transactions" }))[0].id).toBe("finance");
    expect(assistantSuggestions(snapshot({ route: "goals" }))[0].id).toBe("goals");
    expect(assistantSuggestions(snapshot({ route: "tasks" }))[0].id).toBe("task-start");
  });

  it("ranks only observed zero stock; an absent row is not a shortage", () => {
    expect(assistantSuggestions(snapshot())[0].id).toBe("task-start");
    expect(assistantSuggestions(snapshot({ inventory: [{ quantity: 0 }] }))[0].id).toBe("stock");
    expect(assistantSuggestions(snapshot({ inventory: [{ quantity: 1 }] }))[0].id).toBe("task-start");
  });

  it.each(["offline", "loading", "incomplete"] as const)("does not derive household claims from %s data", state => {
    const input = snapshot({ [state]: true, inventory: [{ quantity: 0 }], tasks: [{ completed: false }] });
    expect(assistantSuggestions(input)[0].id).toBe("task-start");
  });

  it("omits explicitly disabled feature combinations and handles every feature unavailable", () => {
    const input = snapshot({ route: "transactions", disabledFeatures: ["accounts", "tasks", "meals"] });
    const ids = assistantSuggestions(input).map(item => item.id);
    expect(ids).not.toContain("finance");
    expect(ids).not.toContain("tasks");
    expect(ids).not.toContain("task-start");
    expect(ids).not.toContain("meals");
    expect(assistantSuggestions(snapshot({ disabledFeatures: ["tasks", "shopping", "inventory", "meals"] }))).toEqual([]);
  });

  it("never copies record content or mutates the snapshot", () => {
    const input = snapshot({ tasks: [{ completed: false }], inventory: [{ quantity: 0 }] });
    const before = JSON.stringify(input);
    const suggestions = assistantSuggestions(input);
    expect(JSON.stringify(input)).toBe(before);
    expect(new Set(suggestions.map(item => item.id)).size).toBe(suggestions.length);
    expect(suggestions.length).toBeLessThanOrEqual(3);
    expect(suggestions.every(item => typeof item.prompt === "string" && typeof item.label === "string")).toBe(true);
  });
});
