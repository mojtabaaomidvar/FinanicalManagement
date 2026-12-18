/* رجیستری تم بخش‌ها — منبع یگانهٔ عنوان، آیکون، رنگ تأکیدی و گرادیان هدر هر بخش.
   هر بخش جدید فقط یک ورودی در همین جدول ثبت می‌کند؛ هدر، ناوبری، کاشی‌ها و
   حالت‌های فعال همگی از همین‌جا رنگ و عنوان می‌گیرند. */

import type { CSSProperties } from "react";
import type { Route } from "@/app/router";
import type { HomeGroupId } from "@/domain/home/homePreferences.types";
import type { ModuleTone } from "./ModuleTheme";

export type SectionTheme = {
  /** Exact section title shown in headers, navigation labels and catalog headings. */
  title: string;
  icon: string;
  tone: ModuleTone;
  /** Accent used for active states, links and primary actions. */
  accent: string;
  accentSoft: string;
  /** Soft glass gradient tinted by the section accent. */
  headerGradient: string;
};

const tint = (primary: string, secondary: string, hint?: string) =>
  `linear-gradient(120deg, color-mix(in srgb, ${primary} 22%, transparent) 0%, color-mix(in srgb, ${secondary} 15%, transparent) 56%${hint ? `, color-mix(in srgb, ${hint} 16%, transparent) 100%` : ""})`;

const emeraldAccent = "var(--t-emerald-fg)";
const emeraldSoft = "var(--t-emerald-bg)";
const financeGradient = tint("var(--t-teal-fg)", "var(--t-emerald-fg)", "var(--palette-gold-4)");

export const GROUP_THEMES: Record<HomeGroupId, SectionTheme> = {
  money: {
    title: "مالی",
    icon: "i-wallet",
    tone: "emerald",
    accent: emeraldAccent,
    accentSoft: emeraldSoft,
    headerGradient: financeGradient,
  },
  daily: {
    title: "روزمره",
    icon: "i-check",
    tone: "teal",
    accent: "var(--t-teal-fg)",
    accentSoft: "var(--t-teal-bg)",
    headerGradient: tint("var(--t-teal-fg)", "var(--t-lime-fg)"),
  },
  belongings: {
    title: "وسایل",
    icon: "i-briefcase",
    tone: "copper",
    accent: "var(--t-copper-fg)",
    accentSoft: "var(--t-copper-bg)",
    headerGradient: tint("var(--t-copper-fg)", "var(--t-indigo-fg)"),
  },
  family: {
    title: "خانواده",
    icon: "i-users",
    tone: "rose",
    accent: "var(--t-rose-fg)",
    accentSoft: "var(--t-rose-bg)",
    headerGradient: tint("var(--t-rose-fg)", "var(--t-violet-fg)"),
  },
};

type ThemedRoute = Exclude<Route, "auth" | "invite">;

export const ROUTE_THEMES: Record<ThemedRoute, SectionTheme> = {
  hub: {
    title: "خانه",
    icon: "i-home",
    tone: "teal",
    accent: "var(--t-teal-fg)",
    accentSoft: "var(--t-teal-bg)",
    headerGradient: tint("var(--t-emerald-fg)", "var(--t-teal-fg)", "var(--palette-gold-4)"),
  },
  sections: {
    title: "بخش‌های خانه",
    icon: "i-grid4",
    tone: "teal",
    accent: "var(--t-teal-fg)",
    accentSoft: "var(--t-teal-bg)",
    headerGradient: tint("var(--t-teal-fg)", "var(--t-emerald-fg)"),
  },
  notifications: {
    title: "اعلان‌ها",
    icon: "i-bell",
    tone: "teal",
    accent: "var(--t-teal-fg)",
    accentSoft: "var(--t-teal-bg)",
    headerGradient: tint("var(--t-teal-fg)", "var(--t-sky-fg)"),
  },
  sms: {
    title: "پیامک‌های بانکی",
    icon: "i-sms",
    tone: "sky",
    accent: "var(--t-sky-fg)",
    accentSoft: "var(--t-sky-bg)",
    headerGradient: tint("var(--t-sky-fg)", "var(--t-indigo-fg)"),
  },
  dashboard: {
    title: "خرج و درآمد",
    icon: "i-swap",
    tone: "emerald",
    accent: emeraldAccent,
    accentSoft: emeraldSoft,
    headerGradient: financeGradient,
  },
  transactions: {
    title: "تراکنش‌ها",
    icon: "i-receipt",
    tone: "sky",
    accent: "var(--t-sky-fg)",
    accentSoft: "var(--t-sky-bg)",
    headerGradient: tint("var(--t-sky-fg)", "var(--t-emerald-fg)"),
  },
  reports: {
    title: "گزارش‌ها",
    icon: "i-chart",
    tone: "indigo",
    accent: "var(--t-indigo-fg)",
    accentSoft: "var(--t-indigo-bg)",
    headerGradient: tint("var(--t-indigo-fg)", "var(--t-teal-fg)"),
  },
  accounts: {
    title: "کیف پول‌ها",
    icon: "i-wallet",
    tone: "emerald",
    accent: emeraldAccent,
    accentSoft: emeraldSoft,
    headerGradient: financeGradient,
  },
  budgets: {
    title: "بودجه‌بندی",
    icon: "i-piggy",
    tone: "amber",
    accent: "var(--t-amber-fg)",
    accentSoft: "var(--t-amber-bg)",
    headerGradient: tint("var(--palette-gold-4)", "var(--t-amber-fg)"),
  },
  bills: {
    title: "قبوض و شارژ",
    icon: "i-bill",
    tone: "rose",
    accent: "var(--t-rose-fg)",
    accentSoft: "var(--t-rose-bg)",
    headerGradient: tint("var(--t-rose-fg)", "var(--t-amber-fg)"),
  },
  calendar: {
    title: "تقویم و مناسبت‌ها",
    icon: "i-clock",
    tone: "sky",
    accent: "var(--t-sky-fg)",
    accentSoft: "var(--t-sky-bg)",
    headerGradient: tint("var(--t-sky-fg)", "var(--t-teal-fg)"),
  },
  shopping: {
    title: "لیست خرید",
    icon: "i-cart",
    tone: "lime",
    accent: "var(--t-lime-fg)",
    accentSoft: "var(--t-lime-bg)",
    headerGradient: tint("var(--t-lime-fg)", "var(--t-emerald-fg)"),
  },
  inventory: {
    title: "انبار خانه",
    icon: "i-grid4",
    tone: "amber",
    accent: "var(--t-amber-fg)",
    accentSoft: "var(--t-amber-bg)",
    headerGradient: tint("var(--palette-gold-4)", "var(--t-copper-fg)"),
  },
  tasks: {
    title: "کارهای خانه",
    icon: "i-check",
    tone: "emerald",
    accent: emeraldAccent,
    accentSoft: emeraldSoft,
    headerGradient: tint("var(--t-emerald-fg)", "var(--t-teal-fg)"),
  },
  documents: {
    title: "اسناد خانه",
    icon: "i-briefcase",
    tone: "indigo",
    accent: "var(--t-indigo-fg)",
    accentSoft: "var(--t-indigo-bg)",
    headerGradient: tint("var(--t-indigo-fg)", "var(--t-teal-fg)"),
  },
  meals: {
    title: "برنامهٔ غذایی",
    icon: "i-food",
    tone: "copper",
    accent: "var(--t-copper-fg)",
    accentSoft: "var(--t-copper-bg)",
    headerGradient: tint("var(--t-copper-fg)", "var(--t-amber-fg)"),
  },
  equipment: {
    title: "وسایل خانه",
    icon: "i-grid4",
    tone: "copper",
    accent: "var(--t-copper-fg)",
    accentSoft: "var(--t-copper-bg)",
    headerGradient: tint("var(--t-copper-fg)", "var(--t-indigo-fg)"),
  },
  vehicles: {
    title: "خودرو و نگهداری",
    icon: "i-car",
    tone: "indigo",
    accent: "var(--t-indigo-fg)",
    accentSoft: "var(--t-indigo-bg)",
    headerGradient: tint("var(--t-indigo-fg)", "var(--t-teal-fg)"),
  },
  goals: {
    title: "اهداف و آرزوها",
    icon: "i-heart",
    tone: "violet",
    accent: "var(--t-violet-fg)",
    accentSoft: "var(--t-violet-bg)",
    headerGradient: tint("var(--t-violet-fg)", "var(--t-rose-fg)"),
  },
  activities: {
    title: "تفریح و برنامه‌های خانوادگی",
    icon: "i-fun",
    tone: "rose",
    accent: "var(--t-rose-fg)",
    accentSoft: "var(--t-rose-bg)",
    headerGradient: tint("var(--t-rose-fg)", "var(--t-amber-fg)"),
  },
  children: {
    title: "فرزندان و برنامه‌های آن‌ها",
    icon: "i-users",
    tone: "rose",
    accent: "var(--t-rose-fg)",
    accentSoft: "var(--t-rose-bg)",
    headerGradient: tint("var(--t-rose-fg)", "var(--t-teal-fg)"),
  },
  pets: {
    title: "حیوانات خانگی و مراقبت",
    icon: "i-paw",
    tone: "amber",
    accent: "var(--t-amber-fg)",
    accentSoft: "var(--t-amber-bg)",
    headerGradient: tint("var(--palette-gold-4)", "var(--t-rose-fg)"),
  },
  market: {
    title: "ارز و بورس",
    icon: "i-trend",
    tone: "amber",
    accent: "var(--t-amber-fg)",
    accentSoft: "var(--t-amber-bg)",
    headerGradient: tint("var(--palette-gold-4)", "var(--t-amber-fg)"),
  },
  settings: {
    title: "تنظیمات",
    icon: "i-gear",
    tone: "violet",
    accent: "var(--t-violet-fg)",
    accentSoft: "var(--t-violet-bg)",
    headerGradient: tint("var(--t-violet-fg)", "var(--t-indigo-fg)"),
  },
};

/** Theme for a top-level route, or a group overview when `route === "sections"`. */
export function sectionThemeForRoute(route: Route, group?: HomeGroupId): SectionTheme {
  if (route === "auth" || route === "invite") return ROUTE_THEMES.hub;
  if (route === "sections" && group) return GROUP_THEMES[group];
  return ROUTE_THEMES[route];
}

export function sectionThemeId(route: Route, group?: HomeGroupId): string {
  if (route === "auth" || route === "invite") return "hub";
  return route === "sections" && group ? `sections:${group}` : route;
}

/** CSS variables consumed by page headers, module accents and bottom navigation. */
export function sectionThemeVars(theme: SectionTheme): CSSProperties {
  return {
    "--module-accent": theme.accent,
    "--module-soft": theme.accentSoft,
    "--section-accent": theme.accent,
    "--section-accent-soft": theme.accentSoft,
    "--section-header-gradient": theme.headerGradient,
  } as CSSProperties;
}
