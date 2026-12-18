import { describe, expect, it } from "vitest";
import { MAIN_ROUTES } from "@/app/router";
import { ACTIVE_MODULES } from "@/pages/HubPage/modules";
import { HOME_GROUPS } from "@/domain/home/homePreferences.rules";
import {
  GROUP_THEMES,
  ROUTE_THEMES,
  sectionThemeForRoute,
  sectionThemeId,
  sectionThemeVars,
} from "./sectionThemes";

describe("section theme registry", () => {
  it("defines a complete theme for every top-level section route", () => {
    for (const route of MAIN_ROUTES) {
      const theme = ROUTE_THEMES[route as keyof typeof ROUTE_THEMES];
      expect(theme, route).toBeTruthy();
      expect(theme.title.trim().length, route).toBeGreaterThan(0);
      expect(theme.icon, route).toMatch(/^i-/);
      expect(theme.accent, route).toMatch(/^var\(--/);
      expect(theme.accentSoft, route).toMatch(/^var\(--/);
      expect(theme.headerGradient, route).toContain("linear-gradient");
    }
  });

  it("keeps group titles and icons in one place for Home and section overviews", () => {
    expect(HOME_GROUPS.map(group => group.id)).toEqual(Object.keys(GROUP_THEMES));
    for (const group of HOME_GROUPS) {
      const theme = GROUP_THEMES[group.id];
      expect(theme.title.trim().length).toBeGreaterThan(0);
      expect(theme.icon).toMatch(/^i-/);
      expect(sectionThemeForRoute("sections", group.id)).toBe(theme);
      expect(sectionThemeId("sections", group.id)).toBe(`sections:${group.id}`);
    }
    expect(GROUP_THEMES.money.title).toBe("مالی");
    expect(GROUP_THEMES.money.tone).toBe("emerald");
    expect(GROUP_THEMES.money.headerGradient).toContain("palette-gold");
  });

  it("gives inventory a warm amber/copper identity and finance a calm emerald/teal one", () => {
    expect(ROUTE_THEMES.inventory.tone).toBe("amber");
    expect(ROUTE_THEMES.inventory.headerGradient).toContain("copper");
    expect(ROUTE_THEMES.dashboard.tone).toBe("emerald");
    expect(ROUTE_THEMES.dashboard.headerGradient).toContain("teal");
    expect(ROUTE_THEMES.dashboard.headerGradient).toContain("palette-gold");
  });

  it("derives Home catalog module titles, icons and tones from the same registry", () => {
    for (const module of ACTIVE_MODULES) {
      const theme = ROUTE_THEMES[module.route as keyof typeof ROUTE_THEMES];
      expect(module.title).toBe(theme.title);
      expect(module.icon).toBe(theme.icon);
      expect(module.tone).toBe(theme.tone);
    }
  });

  it("falls back to the Home theme for pre-auth routes and uses the group title for section overviews", () => {
    expect(sectionThemeForRoute("auth")).toBe(ROUTE_THEMES.hub);
    expect(sectionThemeForRoute("invite")).toBe(ROUTE_THEMES.hub);
    expect(sectionThemeId("auth")).toBe("hub");
    expect(sectionThemeId("invite")).toBe("hub");
    expect(sectionThemeId("sections")).toBe("sections");
    expect(sectionThemeForRoute("sections").title).toBe("بخش‌های خانه");
    expect(sectionThemeForRoute("sections", "money").title).toBe("مالی");
  });

  it("exposes header, page tint and key UI variables for CSS", () => {
    const vars = sectionThemeVars(GROUP_THEMES.money) as Record<string, string>;
    expect(vars["--module-accent"]).toBe(GROUP_THEMES.money.accent);
    expect(vars["--module-soft"]).toBe(GROUP_THEMES.money.accentSoft);
    expect(vars["--section-accent"]).toBe(GROUP_THEMES.money.accent);
    expect(vars["--section-accent-soft"]).toBe(GROUP_THEMES.money.accentSoft);
    expect(vars["--section-header-gradient"]).toBe(GROUP_THEMES.money.headerGradient);
  });
});
