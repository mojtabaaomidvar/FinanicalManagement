import { denial, type AccessMap } from "@/shared/lib/featureGate";
import { GROUP_THEMES, ROUTE_THEMES } from "@/shared/ui/sectionThemes";
import type { HomeGroupId } from "@/domain/home/homePreferences.types";

export type TourLocation = { route: "hub"; group?: HomeGroupId };
export type TourStep = TourLocation & { id: string; selector: string; title: string; body: string };

const groups: readonly HomeGroupId[] = ["money", "daily", "belongings", "family"];
const groupCopy: Record<HomeGroupId, string> = {
  money: /* @copy-text ky015.tour.group.money */ "برای پیگیری خرج و درآمد، بودجه و قبض‌ها به این بخش سر بزن.",
  daily: /* @copy-text ky015.tour.group.daily */ "اینجا می‌توانی خرید، کارهای خانه و وعده‌های غذایی را با خانواده هماهنگ کنی.",
  belongings: /* @copy-text ky015.tour.group.belongings */ "اطلاعات وسایل خانه، خودروها و اسناد را اینجا پیدا می‌کنی.",
  family: /* @copy-text ky015.tour.group.family */ "برای برنامه‌ریزی دورهمی‌ها و پیگیری مناسبت‌ها و هدف‌های مشترک به این بخش بیا.",
};

export function buildJoinTour(access: AccessMap, assistantAvailable: boolean): TourStep[] {
  const steps: TourStep[] = [{
    id: "home",
    route: "hub",
    selector: '[data-nav-group="hub"]',
    title: ROUTE_THEMES.hub.title,
    body: /* @copy-text ky015.tour.home */ "به خانه‌یار خوش آمدی! خانه نقطهٔ شروع تو برای دیدن بخش‌های برنامه است.",
  }];
  for (const group of groups) steps.push({
    id: `group-${group}`,
    route: "hub",
    group,
    selector: `[data-nav-group="${group}"]`,
    title: GROUP_THEMES[group].title,
    body: groupCopy[group],
  });
  steps.push({
    id: "settings-entry",
    route: "hub",
    selector: '[data-tour-anchor="settings-entry"]',
    title: ROUTE_THEMES.settings.title,
    body: /* @copy-text ky015.tour.settings-entry */ "تنظیمات از تصویر پروفایل بالای صفحهٔ خانه باز می‌شود.",
  });
  if (assistantAvailable && access.assistant && !denial(access, "assistant")) steps.push({
    id: "assistant",
    route: "hub",
    selector: '[data-tour-anchor="assistant"]',
    title: /* @copy-text ky015.tour.assistant-title */ "دستیار خانه‌یار",
    body: /* @copy-text ky015.tour.assistant */ "برای پرسیدن سؤال دربارهٔ بخش‌های خانه‌یار، دستیار را از این دکمه باز کن.",
  });
  return steps;
}
