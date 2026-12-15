import { describe, expect, it, vi } from "vitest";
import type { UseCases } from "@/application/useCases";
import { AppError } from "@/shared/lib/appError";
import { readHomeData } from "./homeData";

function policy(code: string, status = 503) {
  const error = new AppError("SERVER", "server-private-detail");
  error.serverCode = code; error.status = status;
  return error;
}

function fixture() {
  const names = ["getFamily", "getMembers", "listTransactions", "listAccounts", "listSubcategories", "listCustomCategories",
    "syncBirthdays", "listEvents", "listCategoryBudgets", "listBills", "listShoppingLists", "listInventory"] as const;
  const calls = Object.fromEntries(names.map(name => [name, { execute: vi.fn().mockResolvedValue(name === "getFamily" ? { id: "family" } : [{ id: name }]) }])) as unknown as UseCases;
  return calls;
}

describe("independent household reads under managed feature controls", () => {
  it("shows shopping before a slow bill read and ignores its late result after switching households", async () => {
    const uc = fixture(), bills = vi.fn();
    let finish!: () => void, current = true;
    vi.mocked(uc.listBills.execute).mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve([]); }));
    let shown!: () => void;
    const shoppingReady = new Promise<void>(resolve => { shown = resolve; });
    const done = readHomeData(uc, false, () => current, { bills, shopping: result => {
      expect(result.status).toBe("ready"); shown();
    } });
    await shoppingReady;
    current = false;
    finish();
    await done;
    expect(bills).not.toHaveBeenCalled();
  });
  it("keeps exact successful financial/household data when transactions are disabled, then reads them after re-enable", async () => {
    const uc = fixture();
    vi.mocked(uc.listTransactions.execute).mockRejectedValueOnce(policy("FEATURE_DISABLED"));
    const first = await readHomeData(uc, true, () => true);
    expect(first.transactions.status).toBe("disabled");
    expect(first.accounts).toEqual({ status: "ready", value: [{ id: "listAccounts" }] });
    expect(first.family).toEqual({ status: "ready", value: { id: "family" } });
    expect(first.bills.status).toBe("ready");
    const second = await readHomeData(uc, false, () => true);
    expect(second.transactions).toEqual({ status: "ready", value: [{ id: "listTransactions" }] });
    expect(uc.syncBirthdays.execute).toHaveBeenCalledTimes(1);
  });

  it.each(["SERVER", "FEATURE_READ_ONLY", "DOCUMENTS_NOT_CONFIGURED"])("keeps %s failures visible without discarding healthy sources", async code => {
    const uc = fixture(), error = policy(code);
    vi.mocked(uc.listAccounts.execute).mockRejectedValue(error);
    const result = await readHomeData(uc, false, () => true);
    expect(result.accounts).toEqual({ status: "error", error });
    expect(result.transactions.status).toBe("ready");
    expect(result.inventory.status).toBe("ready");
  });

  it("still loads a read-only calendar when birthday synchronization is refused", async () => {
    const uc = fixture();
    vi.mocked(uc.syncBirthdays.execute).mockRejectedValue(policy("FEATURE_READ_ONLY"));
    expect((await readHomeData(uc, true, () => true)).calendar.status).toBe("ready");
    expect(uc.listEvents.execute).toHaveBeenCalledTimes(1);
  });

  it("does not fetch events after an identity changes during birthday synchronization", async () => {
    const uc = fixture();
    vi.mocked(uc.syncBirthdays.execute).mockResolvedValue(0);
    expect((await readHomeData(uc, true, () => false)).calendar).toEqual({ status: "ready", value: [] });
    expect(uc.listEvents.execute).not.toHaveBeenCalled();
  });
});
