import type { UseCases } from "@/application/useCases";
import { isAppError } from "@/shared/lib/appError";
import { readModule, type ModuleRead } from "@/shared/lib/featureAccess";

export type HomeSource = "transactions" | "calendar" | "budgets" | "bills" | "shopping" | "inventory";
export type HomeStatus = Partial<Record<HomeSource | "tasks", ModuleRead<unknown>["status"] | "loading">>;

export function homeReaders(uc: UseCases) {
  return {
    transactions: () => uc.listTransactions.execute(),
    calendar: () => uc.listEvents.execute(),
    budgets: () => uc.listCategoryBudgets.execute(),
    bills: () => uc.listBills.execute(),
    shopping: () => uc.listShoppingLists.execute(),
    inventory: () => uc.listInventory.execute(),
  };
}

type Handler = { [K in HomeSource]?: (result: ModuleRead<Awaited<ReturnType<ReturnType<typeof homeReaders>[K]>>>) => void };

/** Each existing source settles independently; disabled modules cannot discard
 * successful household/financial reads. No policy is inferred from HTTP alone. */
export async function readHomeData(useCases: UseCases, birthdays: boolean, current: () => boolean, handlers: Handler = {}) {
  const readers = homeReaders(useCases);
  async function report<T>(load: () => Promise<T>, settled?: (result: ModuleRead<T>) => void) {
    const result = await readModule(load);
    if (current()) settled?.(result);
    return result;
  }
  const [family, members, transactions, accounts, subcategories, categories, calendar, budgets, bills, shopping, inventory] = await Promise.all([
    readModule(() => useCases.getFamily.execute()),
    readModule(() => useCases.getMembers.execute()),
    report(readers.transactions, handlers.transactions),
    readModule(() => useCases.listAccounts.execute()),
    readModule(() => useCases.listSubcategories.execute()),
    readModule(() => useCases.listCustomCategories.execute()),
    report(async () => {
      if (birthdays) {
        try { await useCases.syncBirthdays.execute(); }
        catch (error) {
          // A read-only calendar still permits reading existing events.
          if (!(isAppError(error) && error.status === 503 && error.serverCode === "FEATURE_READ_ONLY")) throw error;
        }
      }
      return current() ? readers.calendar() : [];
    }, handlers.calendar),
    report(readers.budgets, handlers.budgets),
    report(readers.bills, handlers.bills),
    report(readers.shopping, handlers.shopping),
    report(readers.inventory, handlers.inventory),
  ]);
  return { family, members, transactions, accounts, subcategories, categories, calendar, budgets, bills, shopping, inventory };
}
