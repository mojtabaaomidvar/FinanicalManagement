import type { Money } from "@/shared/lib/money";

export interface SavingsScope { familyId: string; memberId: string }
export interface FamilySavingsGoal {
  id: string; title: string; note: string | null; fundingMode: "family_wallet" | "personal_accounts";
  targetAmount: Money; targetDate: string | null; status: "active" | "archived"; revision: number;
  canManage: boolean; createdBy: string; walletAccountId: string | null; walletRevision: number | null;
  progress: Money | null; myContribution: Money | null; remaining: Money | null; surplus: Money | null;
  participants: { memberId: string; active: boolean }[];
  myAccounts: { accountId: string; active: boolean }[];
}
export interface FamilyWallet {
  id: string; title: string; balance: Money | null; revision: number;
  goalId: string | null; canManage: boolean; archived: boolean;
}
export interface SavingsTransfer {
  transactionId: string; memberId: string; direction: "credit" | "debit"; amount: Money; date: string;
}
export interface EligibleSavingsTransfer { id: string; amount: Money; date: string; fingerprint: string }
export interface SavingsReceipt {
  operationId: string; familyId: string; actorId: string; entityId: string; kind: string; status: "saved";
  goalId: string | null; walletAccountId: string | null; transactionId: string | null; replayed: boolean;
}
/** Paths and methods are constructed by the savings UI, never accepted as user input. */
export interface SavingsAction { path: string; method: "POST" | "PATCH" | "PUT" | "DELETE"; values: Record<string, unknown> }
export interface PendingSavingsOperation { version: 1; scope: SavingsScope; operationId: string; action: SavingsAction }
export interface SavingsRepository {
  list(scope: SavingsScope): Promise<{ goals: FamilySavingsGoal[]; canCreate: boolean }>;
  wallets(scope: SavingsScope): Promise<FamilyWallet[]>;
  goal(scope: SavingsScope, id: string): Promise<FamilySavingsGoal>;
  transfers(scope: SavingsScope, id: string, management?: boolean): Promise<SavingsTransfer[]>;
  eligible(scope: SavingsScope, id: string): Promise<EligibleSavingsTransfer[]>;
  command(scope: SavingsScope, operationId: string, action: SavingsAction): Promise<SavingsReceipt>;
  receipt(scope: SavingsScope, operationId: string): Promise<SavingsReceipt>;
}
