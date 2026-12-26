import type { Route } from "@/app/router";
import type { HomeGroupId } from "@/domain/home/homePreferences.types";
import type { ModuleTone } from "@/shared/ui/ModuleTheme";

export type QuickAddKind = "expense" | "income" | "transfer" | "shopping" | "task" | "activity" | "meal";

export const quickDestination = (kind: QuickAddKind): Route => kind === "shopping" ? "shopping" : kind === "task" ? "tasks"
  : kind === "activity" ? "activities" : kind === "meal" ? "meals" : "transactions";

export interface AddAction {
  kind: QuickAddKind;
  label: string;
  icon: string;
  tone: ModuleTone;
}

const ACTIONS = {
  expense: { kind: "expense", label: "هزینه", icon: "i-bill", tone: "sky" },
  income: { kind: "income", label: "درآمد", icon: "i-arrow-l", tone: "sky" },
  transfer: { kind: "transfer", label: "انتقال", icon: "i-repeat", tone: "sky" },
  shopping: { kind: "shopping", label: "قلم خرید", icon: "i-cart", tone: "lime" },
  task: { kind: "task", label: "کار خانه", icon: "i-check", tone: "emerald" },
  activity: { kind: "activity", label: "رویداد خانوادگی", icon: "i-calendar", tone: "rose" },
  meal: { kind: "meal", label: "وعدهٔ غذایی", icon: "i-food", tone: "copper" },
} satisfies Record<QuickAddKind, AddAction>;

const FINANCE_ACTIONS: readonly AddAction[] = [ACTIONS.expense, ACTIONS.income, ACTIONS.transfer];
const SHOPPING_ACTIONS: readonly AddAction[] = [ACTIONS.shopping];
const TASK_ACTIONS: readonly AddAction[] = [ACTIONS.task];
const MEAL_ACTIONS: readonly AddAction[] = [ACTIONS.meal];
const ACTIVITY_ACTIONS: readonly AddAction[] = [ACTIONS.activity];
const DAILY_ACTIONS: readonly AddAction[] = [ACTIONS.shopping, ACTIONS.task, ACTIONS.meal];

/**
 * Context-aware add actions keyed by section (route, or `sections:<group>` for
 * a group overview). Home (`hub`) intentionally has no registered actions yet.
 * Future sections can register their own actions with `registerAddActions`.
 */
const registry = new Map<string, readonly AddAction[]>([
  ["dashboard", FINANCE_ACTIONS],
  ["transactions", FINANCE_ACTIONS],
  ["accounts", FINANCE_ACTIONS],
  ["budgets", FINANCE_ACTIONS],
  ["bills", FINANCE_ACTIONS],
  ["reports", FINANCE_ACTIONS],
  ["market", FINANCE_ACTIONS],
  ["shopping", SHOPPING_ACTIONS],
  ["tasks", TASK_ACTIONS],
  ["meals", MEAL_ACTIONS],
  ["calendar", ACTIVITY_ACTIONS],
  ["activities", ACTIVITY_ACTIONS],
  ["sections:money", FINANCE_ACTIONS],
  ["sections:daily", DAILY_ACTIONS],
  ["sections:family", ACTIVITY_ACTIONS],
]);

export const ADD_ACTION_REGISTRY: ReadonlyMap<string, readonly AddAction[]> = registry;

/** Register add actions for a new section without touching the navigation component. */
export function registerAddActions(section: string, actions: readonly AddAction[]): void {
  registry.set(section, Object.freeze([...actions]));
}

export function addSectionForRoute(route: Route, activeGroup?: HomeGroupId): string | undefined {
  if (route === "sections") return activeGroup ? `sections:${activeGroup}` : undefined;
  return route;
}

export function addActionsForSection(section: string | undefined): readonly AddAction[] {
  return (section && registry.get(section)) || [];
}

export function addActionsForRoute(route: Route, activeGroup?: HomeGroupId): readonly AddAction[] {
  return addActionsForSection(addSectionForRoute(route, activeGroup));
}
