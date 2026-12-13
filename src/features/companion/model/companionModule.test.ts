import { describe, expect, it } from "vitest";
import { companionModule, outfitForHostModule } from "./events";

describe("companion outfit follows the active household module", () => {
  it.each([
    ["hub", "home", "plain"],
    ["sections", "home", "plain"],
    ["transactions", "finance", "studying"],
    ["accounts", "finance", "studying"],
    ["budgets", "finance", "studying"],
    ["bills", "finance", "studying"],
    ["reports", "finance", "studying"],
    ["market", "finance", "studying"],
    ["goals", "finance", "studying"],
    ["meals", "cooking", "cooking"],
    ["tasks", "cleaning", "cleaning"],
    ["shopping", "inventory", "shopping"],
    ["inventory", "inventory", "shopping"],
    ["vehicles", "vehicles", "repairs"],
    ["equipment", "repairs", "repairs"],
    ["calendar", "family", "plain"],
    ["activities", "family", "plain"],
    ["children", "family", "plain"],
    ["pets", "family", "plain"],
    ["notifications", "home", "plain"],
  ])("maps %s to module %s and outfit %s", (route, module, outfit) => {
    expect(companionModule(route)).toBe(module);
    expect(outfitForHostModule(module)).toBe(outfit);
  });

  it("falls back to the home outfit for unknown host modules", () => {
    expect(outfitForHostModule("unknown-module")).toBe("plain");
  });
});
