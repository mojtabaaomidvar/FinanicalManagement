/* رجیستری ماژول‌های خانه — منبع یگانه‌ی کاشی‌های صفحه‌ی هاب.

   هر ماژول یا «فعال» است (به یک مسیر واقعی می‌رود) یا «به‌زودی»
   (خاکستری و غیرقابل لمس). قاعده: هیچ کاشی فعالی نباید به جایی
   برود که هنوز ساخته نشده — کاشی‌های آینده صراحتاً برچسب «به‌زودی»
   می‌گیرند تا وعده‌ی الکی ندهیم.

   عنوان، آیکون و رنگ هر کاشی از رجیستری تم بخش‌ها (sectionThemes) می‌آید
   تا عنوان هر بخش فقط در یک جا تعریف شود. */

import type { Route } from "@/app/router";
import type { ModuleTone } from "@/shared/ui/ModuleTheme";
import { ROUTE_THEMES, sectionThemeForRoute } from "@/shared/ui/sectionThemes";
export type { ModuleTone } from "@/shared/ui/ModuleTheme";

export type HubModule = {
  id: string;
  title: string;
  /** زیرنویس ثابت؛ کاشی‌های فعال معمولاً زیرنویس زنده‌ی خودشان را دارند */
  sub?: string;
  icon?: string;
  tone: ModuleTone;
  /** مقصد؛ اگر undefined باشد یعنی هنوز ساخته نشده (به‌زودی) */
  route?: Route;
};

/* ماژول‌های آماده‌ی امروز */
const ACTIVE_MODULE_DEFINITIONS = [
  { id: "sms", sub: "ثبت پیامک و ادامهٔ بررسی‌های ناتمام", route: "sms" },
  { id: "finance", route: "dashboard" },
  { id: "transactions", route: "transactions" },
  { id: "accounts", route: "accounts" },
  { id: "budgets", route: "budgets" },
  { id: "bills", route: "bills" },
  { id: "calendar", route: "calendar" },
  { id: "shopping", route: "shopping" },
  { id: "inventory", route: "inventory" },
  { id: "market", route: "market" },
  { id: "chores", route: "tasks" },
  { id: "reports", route: "reports" },
  { id: "docs", sub: "اسناد خصوصی و مشترک", route: "documents" },
  { id: "meals", sub: "وعده‌های هفته و مواد لازم برای خرید", route: "meals" },
  { id: "equipment", sub: "گارانتی و سرویس‌های دوره‌ای", route: "equipment" },
  { id: "vehicles", sub: "سرویس، مدارک و هزینه‌های خودرو", route: "vehicles" },
  { id: "goals", sub: "هدف‌ها، آرزوها و موعدهای خصوصی من", route: "goals" },
  { id: "activities", sub: "برنامه‌ها، شرکت‌کنندگان و یادآورها", route: "activities" },
  { id: "children", sub: "مشخصات، کارها، برنامه‌ها و تولد", route: "children" },
  { id: "pets", sub: "مشخصات، کارهای مراقبتی و موعدها", route: "pets" },
] as const satisfies ReadonlyArray<{ id: string; sub?: string; route: Exclude<Route, "auth" | "invite"> }>;

export type ActiveHomeModuleId = (typeof ACTIVE_MODULE_DEFINITIONS)[number]["id"];
export const ACTIVE_MODULES = ACTIVE_MODULE_DEFINITIONS.map(({ id, route, ...definition }) => {
  const theme = ROUTE_THEMES[route];
  return { id, title: theme.title, sub: "sub" in definition ? definition.sub : undefined, icon: theme.icon, tone: theme.tone, route };
});

/* نقشه‌ی راه — دیده می‌شوند تا مسیر محصول روشن باشد، ولی غیرفعال‌اند.
   «قبوض و شارژ» و «تقویم و مناسبت‌ها» و «لیست خرید»/«انبار خانه» از این
   فهرست به ACTIVE_MODULES رفتند (۱۴۰۵/۰۷/۱۸ و ۱۴۰۵/۰۷/۱۹ و ۱۴۰۵/۰۷/۲۱). */
export const SOON_MODULES: HubModule[] = [];

/** Buttons and their portal forms use the same assigned tone as the home tile. */
export function moduleToneForRoute(route: Route): ModuleTone {
  return sectionThemeForRoute(route).tone;
}
