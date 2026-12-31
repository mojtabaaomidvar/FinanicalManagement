import { useEffect, useState } from "react";
import type { UseCases } from "@/application/useCases";
import { checkShares, destinationKey, type Destination } from "@/domain/transaction/allocations";
import type { AssetAllocation, Transaction } from "@/domain/transaction/transaction.types";
import { formatMoneyInput, parseMoneyInput } from "@/shared/lib/money";

export function useAssetShares(useCases: UseCases, enabled: boolean, original: Transaction | null,
  amount: string | null, currency: string) {
  const [draft, setDraft] = useState<AssetAllocation[]>();
  const [choices, setChoices] = useState<Destination[] | "loading" | "failed" | "denied">("loading");
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let active = true;
    setChoices("loading");
    if (!enabled || !useCases) return;
    void Promise.all([useCases.listVehicles.execute(), useCases.listEquipment.execute()]).then(([cars, items]) => {
      if (!active) return;
      setChoices(cars.canCreate ? [
        ...cars.vehicles.filter(car => car.canViewHistory).map(car => ({ assetKind: "vehicle" as const, assetId: car.id, assetTitle: car.title })),
        ...items.map(item => ({ assetKind: "equipment" as const, assetId: item.id, assetTitle: item.title })),
      ] : "denied");
    }).catch(() => { if (active) setChoices("failed"); });
    return () => { active = false; };
  }, [enabled, useCases, attempt]);

  const available = Array.isArray(choices) ? choices : [];
  const rows = (draft ?? (original?.allocations ?? []).map(row => ({ ...row, amount: formatMoneyInput(row.amount, currency) })))
    .map(row => Array.isArray(choices) && !available.some(asset => destinationKey(asset) === destinationKey(row))
      ? { ...row, assetExists: false } : row);
  const remaining = available.filter(asset => !rows.some(row => destinationKey(row) === destinationKey(asset)));
  const check = checkShares(rows, amount, currency, original, draft !== undefined);
  const blocked = enabled && (check.blocked || (draft !== undefined && choices === "denied"));
  function convert(next: string) {
    if (!draft) return true;
    const parsed = draft.map(row => row.amount === "" ? "" : parseMoneyInput(row.amount, currency));
    if (parsed.includes(null)) return false;
    setDraft(draft.map((row, i) => ({ ...row, amount: parsed[i] ? formatMoneyInput(parsed[i]!, next) : "" })));
    return true;
  }
  return { ...check, blocked, rows, choices, remaining, enabled, convert, draft, reset: () => setDraft(undefined),
    restore: (rows: AssetAllocation[] | undefined) => setDraft(rows),
    retry: () => retry(n => n + 1),
    add: (key: string) => {
      const item = remaining.find(asset => destinationKey(asset) === key);
      if (item) setDraft([...rows, { ...item, amount: "", assetExists: true }]);
    },
    change: (index: number, amount: string) => setDraft(rows.map((row, i) => i === index ? { ...row, amount } : row)),
    remove: (index: number) => setDraft(rows.filter((_, i) => i !== index)),
  };
}
