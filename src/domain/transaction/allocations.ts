import { addMoney, compareMoney, subtractMoney, type Money } from "@/shared/lib/money";
import { parseScheduledAmount } from "./recurring.rules";
import type { AssetAllocation, Transaction } from "./transaction.types";

export type Destination = Pick<AssetAllocation, "assetId" | "assetKind" | "assetTitle">;
export const destinationKey = (asset: Destination) => `${asset.assetKind}:${asset.assetId}`;

export function checkShares(rows: AssetAllocation[], amount: Money | null, currency: string,
  original: Transaction | null, edited: boolean) {
  const review = Boolean(original?.allocations?.length && amount && compareMoney(original.amount, amount) !== 0);
  const seen = new Set<string>();
  let total = "0";
  const shares: AssetAllocation[] = [];
  for (const row of rows) {
    const value = parseScheduledAmount(row.amount, currency);
    const key = destinationKey(row);
    if (value === null || seen.has(key) || !row.assetId) continue;
    seen.add(key);
    shares.push({ ...row, amount: value });
    total = addMoney(total, value);
  }
  const difference = amount && subtractMoney(amount, total);
  const invalid = shares.length !== rows.length || rows.some(row => !row.assetExists);
  // An untouched snapshot can reference an asset that no longer exists.
  const blocked = edited ? rows.length > 0 && (invalid || difference !== "0") : review;
  return { total, difference, invalid, review, blocked, input: edited && !blocked ? shares : undefined };
}

export function assetCosts(transactions: Transaction[], kind: Destination["assetKind"], id: string) {
  const rows = transactions.flatMap(tx => {
    if (tx.type !== "expense") return [];
    const share = tx.allocations?.find(item => item.assetKind === kind && item.assetId === id && item.assetExists);
    return share ? [{ tx, amount: share.amount }] : [];
  });
  return { rows, total: rows.reduce((sum, item) => addMoney(sum, item.amount), "0") };
}
