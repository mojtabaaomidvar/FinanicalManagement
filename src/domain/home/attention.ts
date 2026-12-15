import type { NotificationRef } from "@/domain/notification/notification.types";
import type { InventoryItem, ShoppingList } from "@/domain/shopping/shopping.types";
import type { CategoryBudget } from "@/domain/category/category-budget.types";
import { budgetStatus } from "@/domain/budget/budget.rules";
import type { Money } from "@/shared/lib/money";

export type HomeTarget = NotificationRef
  | { kind: "sms"; smsId: string }
  | { kind: "budget"; budgetId: string }
  | { kind: "shopping"; listId: string; itemId: string }
  | { kind: "inventory"; inventoryId: string };

export interface HomeRequest<K extends HomeTarget["kind"]> {
  target?: Extract<HomeTarget, { kind: K }> & { sequence: number };
  consumed?: () => void;
}

/** An open shopping item is the action for its stockout. Titles are not identities. */
export function purchaseNeeds(lists: ShoppingList[], inventory: InventoryItem[]) {
  const empty = new Map(inventory.filter(item => item.quantity === 0).map(item => [item.id, item]));
  const rows = lists.flatMap(list => list.items.filter(item => !item.boughtAt && item.listId === list.id).map(item => {
    const stockout = item.inventoryItemId !== null && empty.delete(item.inventoryItemId);
    return { item, list, stockout };
  }));
  return { rows, missing: [...empty.values()] };
}

export function budgetAlerts(budgets: CategoryBudget[], spend: Map<string, Money>) {
  return budgets.map(budget => ({ budget, ...budgetStatus(budget.amount, spend.get(budget.category) ?? "0") }))
    .filter(row => row.level !== "ok").sort((a, b) => b.percent - a.percent);
}
