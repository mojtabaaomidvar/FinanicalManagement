import { describe, expect, it, vi } from "vitest";
import { FamilySavingsUseCase } from "./savings.usecases";
import type { SavingsAction, SavingsRepository, SavingsScope, SavingsReceipt } from "@/domain/savings/savings.types";
import type { SecureStorage } from "@/infrastructure/storage/secureStorage.adapter";
import { AppError } from "@/shared/lib/appError";

const scope: SavingsScope = { familyId: "family", memberId: "member" };
const action: SavingsAction = { path: "/family-wallets/wallet/transactions", method: "POST", values: { action: "create", base_revision: 2, transaction: { amount: "0.25" } } };
const receipt = (operationId: string): SavingsReceipt => ({ operationId, ...scope, actorId: scope.memberId,
  kind: "create_transaction", entityId: "transaction", status: "saved", goalId: "goal", walletAccountId: "wallet", transactionId: "transaction", replayed: false });
function setup(persistent = true) {
  const values = new Map<string, unknown>();
  const storage: SecureStorage = { persistent, get: vi.fn(async (key: string) => values.get(key) ?? null) as SecureStorage["get"],
    set: vi.fn(async (key, value) => { values.set(key, value); }), remove: vi.fn(async key => { values.delete(key); }) };
  const repo: SavingsRepository = { list: vi.fn(), wallets: vi.fn(), goal: vi.fn(), eligible: vi.fn(), transfers: vi.fn(),
    command: vi.fn(async (_scope, operationId) => receipt(operationId)), receipt: vi.fn() };
  return { values, storage, repo, useCase: new FamilySavingsUseCase(repo, storage) };
}
const fail = (status: number) => { const error = new AppError("SERVER", "test failure"); error.status = status; return error; };
describe("savings durable operation and scope", () => {
  it("persists an exact operation before the only write and clears after confirmed receipt", async () => {
    const { useCase, repo } = setup();
    vi.mocked(repo.command).mockImplementation(async (actualScope, operationId, request) => {
      expect(actualScope).toEqual(scope);
      expect((await useCase.pending(scope))?.action).toEqual(action);
      expect((await useCase.pending(scope))?.operationId).toEqual(operationId);
      expect(request).toEqual(action);
      return receipt(operationId);
    });
    const saved = await useCase.execute(scope, action);
    expect(saved.transactionId).toBe("transaction");
    expect(repo.command).toHaveBeenCalledTimes(1);
    expect(await useCase.pending(scope)).toBeNull();
  });
  it("recovers a lost response after reload by receipt only", async () => {
    const { useCase, repo, storage } = setup();
    vi.mocked(repo.command).mockRejectedValue(new AppError("NETWORK", "test network"));
    await expect(useCase.execute(scope, action)).rejects.toThrow();
    const retained = await useCase.pending(scope);
    expect(retained).not.toBeNull();
    const reloaded = new FamilySavingsUseCase(repo, storage);
    await expect(reloaded.execute(scope, action)).rejects.toMatchObject({ code: "CONFLICT" });
    vi.mocked(repo.receipt).mockResolvedValue(receipt(retained!.operationId));
    expect((await reloaded.resolve(scope))?.transactionId).toBe("transaction");
    expect(repo.command).toHaveBeenCalledTimes(1);
    expect(repo.receipt).toHaveBeenCalledWith(scope, retained!.operationId);
    expect(await reloaded.pending(scope)).toBeNull();
  });
  it.each([401, 403, 404, 408, 429, 500, 503])("retains ambiguous status %s and blocks replacement", async status => {
    const { useCase, repo } = setup();
    vi.mocked(repo.command).mockRejectedValue(fail(status));
    await expect(useCase.execute(scope, action)).rejects.toThrow();
    expect(await useCase.pending(scope)).not.toBeNull();
    await expect(useCase.execute(scope, action)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(repo.command).toHaveBeenCalledTimes(1);
  });
  it.each([409, 422])("permits a newly reviewed operation after definite rejection %s", async status => {
    const { useCase, repo } = setup();
    vi.mocked(repo.command).mockRejectedValue(fail(status));
    await expect(useCase.execute(scope, action)).rejects.toThrow();
    expect(await useCase.pending(scope)).toBeNull();
  });
  it("treats an explicit feature rejection as unsaved even when HTTP503", async () => {
    const { useCase, repo } = setup();
    const error = new AppError("FEATURE_READ_ONLY", "test feature"); error.status = 503;
    vi.mocked(repo.command).mockRejectedValue(error);
    await expect(useCase.execute(scope, action)).rejects.toThrow();
    expect(await useCase.pending(scope)).toBeNull();
  });
  it("a receipt404 remains unknown and never triggers another write", async () => {
    const { useCase, repo } = setup();
    vi.mocked(repo.command).mockRejectedValue(fail(500));
    await expect(useCase.execute(scope, action)).rejects.toThrow();
    vi.mocked(repo.receipt).mockRejectedValue(fail(404));
    await expect(useCase.resolve(scope)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await useCase.pending(scope)).not.toBeNull();
    expect(repo.command).toHaveBeenCalledTimes(1);
  });
  it("isolates retained operations by both member and family", async () => {
    const { useCase, repo } = setup();
    vi.mocked(repo.command).mockRejectedValue(fail(500));
    await expect(useCase.execute(scope, action)).rejects.toThrow();
    expect(await useCase.pending({ ...scope, memberId: "other" })).toBeNull();
    expect(await useCase.pending({ ...scope, familyId: "other" })).toBeNull();
    expect(await useCase.pending(scope)).not.toBeNull();
  });
  it("refuses a write when secure staging is unavailable", async () => {
    const { useCase, repo } = setup(false);
    await expect(useCase.execute(scope, action)).rejects.toThrow();
    expect(repo.command).not.toHaveBeenCalled();
  });
  it("serializes simultaneous clicks and retains the first unknown identity", async () => {
    const { useCase, repo } = setup();
    vi.mocked(repo.command).mockRejectedValue(fail(500));
    const outcomes = await Promise.allSettled([useCase.execute(scope, action), useCase.execute(scope, action)]);
    expect(outcomes.every(result => result.status === "rejected")).toBe(true);
    expect(repo.command).toHaveBeenCalledTimes(1);
  });
});
