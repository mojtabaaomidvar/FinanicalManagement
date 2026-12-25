import { CATEGORIES } from "../category/category.catalog";
import type { expenseBehavior } from "./expenseBehavior";

type Report = ReturnType<typeof expenseBehavior>;
type Period = Report["current"];
const fixedExpenses = new Set(CATEGORIES.filter(item => item.type === "expense").map(item => item.id));

function periodContext(period: Period) {
  const aggregate = ({ count, amount, known, bySource, byPayment, meanDifference }: Period | Period["categories"][number]) => ({
    count, amount, known, bySource: bySource.map(row => ({ ...row })),
    byPayment: byPayment.map(row => ({ ...row })), manualMinusSmsMean: meanDifference,
  });
  return {
    start: period.start, endExclusive: period.endExclusive, ...aggregate(period),
    categories: period.categories.filter(row => fixedExpenses.has(row.key))
      .map(row => ({ category: row.key, ...aggregate(row) })),
    uncataloguedCount: period.categories.reduce((count, row) => fixedExpenses.has(row.key) ? count : count + row.count, 0),
  };
}

/** Local input for a future read-only consumer. Never attach this to a model request or telemetry. */
export function expenseBehaviorContext(report: Report) {
  return {
    version: 1, unit: "toman", scope: "visible_filtered_posted_expenses", partial: report.partial,
    current: periodContext(report.current), previous: report.previous && periodContext(report.previous),
    payer: null, recordedBy: null, automaticCoverage: null, missingExpenses: null,
  } as const;
}
