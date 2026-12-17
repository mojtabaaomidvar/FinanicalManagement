import { describe, expect, it } from "vitest";
import {
  ADD_ACTION_REGISTRY,
  addActionsForRoute,
  addActionsForSection,
  addSectionForRoute,
  registerAddActions,
  type AddAction,
} from "./addActions";

const kinds = (route: Parameters<typeof addActionsForRoute>[0], group?: Parameters<typeof addActionsForRoute>[1]) =>
  addActionsForRoute(route, group).map((action) => action.kind);

describe("context-aware add action registry", () => {
  it("keeps Home without add actions for now", () => {
    expect(addActionsForRoute("hub")).toEqual([]);
    expect(addActionsForRoute("sections")).toEqual([]);
  });

  it("shows only finance actions on finance pages", () => {
    for (const route of ["dashboard", "transactions", "accounts", "budgets", "bills", "reports", "market"] as const) {
      expect(kinds(route)).toEqual(["expense", "income", "transfer"]);
    }
  });

  it("shows only the current page's add actions on daily and family pages", () => {
    expect(kinds("shopping")).toEqual(["shopping"]);
    expect(kinds("tasks")).toEqual(["task"]);
    expect(kinds("meals")).toEqual(["meal"]);
    expect(kinds("calendar")).toEqual(["activity"]);
    expect(kinds("activities")).toEqual(["activity"]);
    expect(kinds("inventory")).toEqual([]);
    expect(kinds("documents")).toEqual([]);
    expect(kinds("equipment")).toEqual([]);
    expect(kinds("vehicles")).toEqual([]);
  });

  it("maps group overview pages to the actions of that section", () => {
    expect(addSectionForRoute("sections", "money")).toBe("sections:money");
    expect(kinds("sections", "money")).toEqual(["expense", "income", "transfer"]);
    expect(kinds("sections", "daily")).toEqual(["shopping", "task", "meal"]);
    expect(kinds("sections", "family")).toEqual(["activity"]);
    expect(kinds("sections", "belongings")).toEqual([]);
  });

  it("lets future sections register their own actions", () => {
    const action: AddAction = { kind: "shopping", label: "آیتم آزمایشی", icon: "i-cart", tone: "lime" };
    registerAddActions("inventory", [action]);
    expect(addActionsForSection("inventory")).toEqual([action]);
    expect(ADD_ACTION_REGISTRY.get("inventory")).toEqual([action]);
  });
});
