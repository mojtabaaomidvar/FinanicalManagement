import type { PendingSavingsOperation, SavingsAction, SavingsRepository, SavingsScope } from "@/domain/savings/savings.types";
import type { SecureStorage } from "@/infrastructure/storage/secureStorage.adapter";
import { canCoordinateWalletOperations, withWalletOperationLock } from "@/infrastructure/storage/walletOperationLock";
import { AppError, isAppError } from "@/shared/lib/appError";

const keyFor = (scope: SavingsScope) => `family-savings:${JSON.stringify([scope.familyId, scope.memberId])}`;
const unresolved = () => new AppError("CONFLICT", "نتیجهٔ عملیات قبلی مشخص نیست؛ ابتدا رسید همان عملیات را بررسی کنید.");
/** Online-only, durable operation identity, no automatic write retry or outbox. */
export class FamilySavingsUseCase {
  constructor(private readonly repo: SavingsRepository, private readonly storage: SecureStorage) {}
  list(scope: SavingsScope) { return this.repo.list(scope); }
  goal(scope: SavingsScope, id: string) { return this.repo.goal(scope, id); }
  wallets(scope: SavingsScope) { return this.repo.wallets(scope); }
  transfers(scope: SavingsScope, id: string, management = false) { return this.repo.transfers(scope, id, management); }
  eligible(scope: SavingsScope, id: string) { return this.repo.eligible(scope, id); }
  async pending(scope: SavingsScope) {
    const value = await this.storage.get<PendingSavingsOperation>(keyFor(scope), { rejectInvalid: true });
    if (value && (value.version !== 1 || value.scope?.familyId !== scope.familyId || value.scope?.memberId !== scope.memberId
      || !/^[a-f\d]{8}(-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(value.operationId) || !value.action)) throw unresolved();
    return value;
  }
  execute(scope: SavingsScope, action: SavingsAction) {
    return withWalletOperationLock(keyFor(scope), async () => {
      if (await this.pending(scope)) throw unresolved();
      if (this.storage.persistent !== true || !canCoordinateWalletOperations())
        throw new AppError("SERVER", "نگهداری امن شناسهٔ عملیات ممکن نیست؛ درخواست ارسال نشد.");
      const pending: PendingSavingsOperation = { version: 1, scope: { ...scope }, operationId: crypto.randomUUID(), action };
      await this.storage.set(keyFor(scope), pending);
      if ((await this.pending(scope))?.operationId !== pending.operationId) throw unresolved();
      let receipt;
      try { receipt = await this.repo.command(scope, pending.operationId, action); }
      catch (error) {
        if (isAppError(error) && (error.code === "FEATURE_DISABLED" || error.code === "FEATURE_READ_ONLY"
          || error.status !== undefined && error.status >= 400 && error.status < 500
          && ![401, 403, 404, 408, 429].includes(error.status))) await this.storage.remove(keyFor(scope));
        throw error;
      }
      try { await this.storage.remove(keyFor(scope)); } catch { /* Saved receipt remains recoverable. */ }
      return receipt;
    });
  }
  resolve(scope: SavingsScope) {
    return withWalletOperationLock(keyFor(scope), async () => {
      const value = await this.pending(scope);
      if (!value) return null;
      let receipt;
      try { receipt = await this.repo.receipt(scope, value.operationId); }
      catch (error) {
        if (isAppError(error) && error.status === 404) throw unresolved();
        throw error;
      }
      try { await this.storage.remove(keyFor(scope)); } catch { /* Keep identity if cleanup fails. */ }
      return receipt;
    });
  }
}
