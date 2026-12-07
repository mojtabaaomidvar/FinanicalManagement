import type { ReqOpts, RestClient } from "@/infrastructure/api/restClient";
import type { SessionStore } from "@/domain/auth/auth.repository";
import type { FamilySavingsGoal, FamilyWallet, SavingsRepository, SavingsScope, SavingsAction, SavingsReceipt } from "@/domain/savings/savings.types";
import { AppError } from "@/shared/lib/appError";
import { normalizeMoney } from "@/shared/lib/money";

interface GoalRow {
  id: string; title: string; note: string | null; funding_mode: FamilySavingsGoal["fundingMode"];
  target_amount: string; target_date: string | null; status: FamilySavingsGoal["status"]; revision: number;
  can_manage: boolean; created_by_member_id: string; wallet_account_id: string | null; wallet_revision: number | null;
  progress: string | null; my_contribution: string | null; remaining: string | null; surplus: string | null;
  participants: { member_id: string; active: boolean }[]; my_accounts: { account_id: string; active: boolean }[];
}
interface WalletRow { id: string; title: string; balance: string | null; revision: number; goal_id: string | null; can_manage: boolean; archived: boolean }
interface ReceiptRow { operation_id: string; family_id: string; actor_id: string; entity_id: string; kind: string; status: string; goal_id?: string | null; wallet_account_id?: string | null; transaction_id?: string | null; replayed: boolean }
const invalid = () => new AppError("SERVER", "پاسخ پس‌انداز معتبر نیست؛ اطلاعات را دوباره دریافت کنید.");
const money = (value: string | null) => value === null ? null : normalizeMoney(value);
function mapGoal(row: GoalRow): FamilySavingsGoal {
  if (!row || !row.id || typeof row.title !== "string" || !Number.isSafeInteger(row.revision) || row.revision < 1
    || !["family_wallet", "personal_accounts"].includes(row.funding_mode)
    || !["active", "archived"].includes(row.status) || typeof row.can_manage !== "boolean"
    || !Array.isArray(row.participants) || !Array.isArray(row.my_accounts)) throw invalid();
  return { id: row.id, title: row.title, note: row.note, fundingMode: row.funding_mode,
    targetAmount: normalizeMoney(row.target_amount), targetDate: row.target_date, status: row.status,
    revision: row.revision, canManage: row.can_manage, createdBy: row.created_by_member_id,
    walletAccountId: row.wallet_account_id, walletRevision: row.wallet_revision,
    progress: money(row.progress), myContribution: money(row.my_contribution), remaining: money(row.remaining), surplus: money(row.surplus),
    participants: row.participants.map(item => ({ memberId: item.member_id, active: item.active })),
    myAccounts: row.my_accounts.map(item => ({ accountId: item.account_id, active: item.active })) };
}
export class RestSavingsRepository implements SavingsRepository {
  constructor(private readonly client: RestClient, private readonly session: SessionStore) {}
  private async options(scope: SavingsScope): Promise<ReqOpts> {
    const session = await this.session.load();
    if (!session?.token || session.family.id !== scope.familyId || session.member.id !== scope.memberId
      || session.member.familyId !== scope.familyId) throw new AppError("SESSION_EXPIRED", "نشست تغییر کرده است؛ پس‌انداز را دوباره باز کنید.");
    return { bearer: session.token, cache: "no-store" };
  }
  async list(scope: SavingsScope) {
    const row = await this.client.get<{ goals: GoalRow[]; can_create: boolean }>("/family-savings", await this.options(scope));
    if (!row || !Array.isArray(row.goals) || typeof row.can_create !== "boolean") throw invalid();
    return { goals: row.goals.map(mapGoal), canCreate: row.can_create };
  }
  async goal(scope: SavingsScope, id: string) {
    return mapGoal(await this.client.get<GoalRow>(`/family-savings/${encodeURIComponent(id)}`, await this.options(scope)));
  }
  async wallets(scope: SavingsScope): Promise<FamilyWallet[]> {
    const rows = await this.client.get<WalletRow[]>("/family-wallets", await this.options(scope));
    if (!Array.isArray(rows)) throw invalid();
    return rows.map(row => {
      if (!row.id || !Number.isSafeInteger(row.revision) || row.revision < 0 || typeof row.can_manage !== "boolean") throw invalid();
      return { id: row.id, title: row.title, balance: money(row.balance), revision: row.revision, goalId: row.goal_id, canManage: row.can_manage, archived: row.archived };
    });
  }
  async transfers(scope: SavingsScope, id: string, management = false) {
    const rows = await this.client.get<{ transaction_id: string; member_id: string; direction: "credit" | "debit"; amount: string; date: string }[]>(
      `/family-savings/${encodeURIComponent(id)}/transfers?management=${management}`, await this.options(scope));
    if (!Array.isArray(rows)) throw invalid();
    return rows.map(row => ({ transactionId: row.transaction_id, memberId: row.member_id, direction: row.direction, amount: normalizeMoney(row.amount), date: row.date }));
  }
  async eligible(scope: SavingsScope, id: string) {
    const rows = await this.client.get<{ id: string; amount: string; date: string; transaction_fingerprint: string }[]>(
      `/family-savings/${encodeURIComponent(id)}/eligible-transfers`, await this.options(scope));
    if (!Array.isArray(rows)) throw invalid();
    return rows.map(row => ({ id: row.id, amount: normalizeMoney(row.amount), date: row.date, fingerprint: row.transaction_fingerprint }));
  }
  async command(scope: SavingsScope, operationId: string, action: SavingsAction) {
    if (!/^\/(family-savings|family-wallets)(\/[a-zA-Z0-9-]+)*$/.test(action.path)) throw invalid();
    const opts = await this.options(scope);
    const body = { ...action.values, operation_id: operationId, confirmed: true };
    const row = action.method === "PUT" ? await this.client.put<ReceiptRow>(action.path, body, opts)
      : action.method === "PATCH" ? await this.client.patch<ReceiptRow>(action.path, body, opts)
        : action.method === "DELETE" ? await this.client.del<ReceiptRow>(action.path, opts, body)
          : await this.client.post<ReceiptRow>(action.path, body, opts);
    return this.mapReceipt(row, scope, operationId);
  }
  async receipt(scope: SavingsScope, operationId: string) {
    return this.mapReceipt(await this.client.get<ReceiptRow>(`/family-savings/operations/${encodeURIComponent(operationId)}`, await this.options(scope)), scope, operationId);
  }
  private mapReceipt(row: ReceiptRow, scope: SavingsScope, operationId: string): SavingsReceipt {
    if (!row || row.status !== "saved" || row.operation_id !== operationId || row.family_id !== scope.familyId
      || row.actor_id !== scope.memberId || !row.entity_id || typeof row.kind !== "string") throw invalid();
    return { operationId, familyId: row.family_id, actorId: row.actor_id, entityId: row.entity_id,
      status: "saved", kind: row.kind, goalId: row.goal_id ?? null, walletAccountId: row.wallet_account_id ?? null,
      transactionId: row.transaction_id ?? null, replayed: row.replayed === true };
  }
}
