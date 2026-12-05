import type { UseCases } from "@/application/useCases";
import { isAppError } from "@/shared/lib/appError";
import { readModule } from "@/shared/lib/featureAccess";

/** Each existing source settles independently; disabled modules cannot discard
 * successful household/financial reads. No policy is inferred from HTTP alone. */
export async function readHomeData(useCases: UseCases, birthdays: boolean, current: () => boolean) {
  const [family, members, transactions, accounts, subcategories, categories, calendar, budgets, bills, shopping, inventory] = await Promise.all([
    readModule(() => useCases.getFamily.execute()),
    readModule(() => useCases.getMembers.execute()),
    readModule(() => useCases.listTransactions.execute()),
    readModule(() => useCases.listAccounts.execute()),
    readModule(() => useCases.listSubcategories.execute()),
    readModule(() => useCases.listCustomCategories.execute()),
    readModule(async () => {
      if (birthdays) {
        try { await useCases.syncBirthdays.execute(); }
        catch (error) {
          // A read-only calendar still permits reading existing events.
          if (!(isAppError(error) && error.status === 503 && error.serverCode === "FEATURE_READ_ONLY")) throw error;
        }
      }
      return current() ? useCases.listEvents.execute() : [];
    }),
    readModule(() => useCases.listCategoryBudgets.execute()),
    readModule(() => useCases.listBills.execute()),
    readModule(() => useCases.listShoppingLists.execute()),
    readModule(() => useCases.listInventory.execute()),
  ]);
  return { family, members, transactions, accounts, subcategories, categories, calendar, budgets, bills, shopping, inventory };
}
