import { describe, expect, it } from "vitest";
import { checkQueuedWrite, denial, featureFor, rememberAccess, visibleInMenu, type AccessMap } from "./featureGate";
import { featureIds, featureStates } from "./featurePolicy";
import { quickDestination } from "@/widgets/quick-actions/addActions";
import { routeFromUrl } from "@/app/navigation";

describe("feature entry", () => {
  for (const feature of featureIds) it(`covers ${feature} independently`, () => {
    for (const state of featureStates) {
      const row = { feature, state, notice: {show_in_menu: false} };
      const map: AccessMap = { [feature]: row };
      const route = feature === "assistant" ? feature : routeFromUrl(new URL(`https://example.test/#/${feature}`));
      expect(featureFor(route)).toBe(feature);
      expect(!!denial(map, route)).toBe(!["enabled", "read_only"].includes(state));
      expect(!!denial(map, route, true)).toBe(state !== "enabled");
      expect(visibleInMenu(map, route)).toBe(!denial(map, route));
      expect(denial(map, "settings")).toBeUndefined();
      expect(denial(map, feature === "tasks" ? "shopping" : "tasks")).toBeUndefined();
    }
  });
  it("keeps visible but locked financial shortcuts from opening", () => {
    const map: AccessMap = { transactions: { feature: "transactions", state: "premium", notice: {} } };
    for (const page of ["dashboard", "reports", quickDestination("transfer"), quickDestination("income"), quickDestination("expense")]) {
      expect(visibleInMenu(map, page)).toBe(true);
      expect(denial(map, page)?.state).toBe("premium");
    }
  });
  it("scopes restrictions to the current actor and maps calendar writes", () => {
    const clear = rememberAccess("a:b", { calendar: { feature:"calendar", state:"read_only", notice:{ message:"locked" } } });
    try {
      expect(() => checkQueuedWrite({familyId:"a",memberId:"b"}, "events")).toThrow("locked");
      expect(() => checkQueuedWrite({familyId:"a",memberId:"c"}, "events")).not.toThrow();
      expect(() => checkQueuedWrite({familyId:"a",memberId:"b"}, "profiles")).not.toThrow();
    } finally { clear(); }
  });
});
