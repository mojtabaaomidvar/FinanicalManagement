import type { ProductReport } from "./analytics.types";

// Daily buckets are validated consecutive Tehran dates; the last is still open.
export function compareGrowth(report: ProductReport) {
  if (report.daily.length !== report.days) return null;
  const days = Math.floor((report.days - 1) / 2);
  function period(end: number) {
    const points = report.daily.slice(end - days, end);
    return { start: points[0].day, end: points[days - 1].day,
      families: points.reduce((sum, p) => sum + p.families_created, 0),
      registrations: points.reduce((sum, p) => sum + p.registrations_completed, 0) };
  }
  const latest = period(report.days - 1), previous = period(report.days - 1 - days);
  return { days, latest, previous, families_change: latest.families - previous.families,
    registrations_change: latest.registrations - previous.registrations };
}

export const comparisonLabels = {
  title: /* @copy-text growth.compare.title */ "مقایسهٔ رشد در روزهای کامل",
  previous: /* @copy-text growth.compare.previous */ "دورهٔ قبل",
  latest: /* @copy-text growth.compare.latest */ "دورهٔ اخیر",
  difference: /* @copy-text growth.compare.change */ "تغییر تعداد",
  families: /* @copy-text growth.compare.families */ "خانه‌های جدید",
  registrations: /* @copy-text growth.compare.registrations */ "ثبت‌نام‌های دارای تاریخ",
};
