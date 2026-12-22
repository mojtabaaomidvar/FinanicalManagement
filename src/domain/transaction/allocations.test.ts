import { describe, expect, it } from "vitest";
import { assetCosts, checkShares } from "./allocations";
import type { AssetAllocation, Transaction } from "./transaction.types";
import { mapTransaction, type TransactionRow } from "@/infrastructure/repositories/mappers";
import { toTransactionBody } from "@/infrastructure/repositories/transactionRepository";
import { resourceRows, resourceVersion, sanitizeResource } from "../shopping/resourceSync";

const car: AssetAllocation = { assetId: "a", assetKind: "vehicle", assetExists: true, assetTitle: "خودرو", amount: "0.1" };
const fridge: AssetAllocation = { ...car, assetKind: "equipment", assetTitle: "یخچال", amount: "0.2" };
const original = { id: "tx", amount: "0.3", type: "expense", allocations: [car, fridge] } as Transaction;

describe("asset shares", () => {
  it("balances Persian and rial input without rounding sub-toman shares", () => {
    const result = checkShares([{ ...car, amount: "۱" }, { ...fridge, amount: "۲" }], "0.3", "ریال", null, true);
    expect(result.input).toEqual([car, fridge]);
    expect(result.difference).toBe("0");
    expect(checkShares([car, fridge], "0.29", "تومان", null, true).difference).toBe("-0.01");
  });
  it.each(["0", "-2", "0.001", "1x", "", "1,00"])("rejects an invalid share %s", amount => {
    expect(checkShares([{ ...car, amount }, fridge], "0.2", "تومان", null, true).blocked).toBe(true);
  });
  it("requires a reviewed replacement or explicit clearing when the amount changes", () => {
    const rows = [{ ...car, assetExists: false }, fridge];
    expect(checkShares(rows, "0.3", "تومان", original, false)).toMatchObject({ blocked: false, input: undefined });
    expect(checkShares(rows, "0.4", "تومان", original, false)).toMatchObject({ review: true, blocked: true });
    expect(checkShares(rows, "0.3", "تومان", original, true).blocked).toBe(true);
    expect(checkShares([car, car], "0.2", "تومان", original, true).blocked).toBe(true);
    expect(checkShares([], "0.4", "تومان", original, true).input).toEqual([]);
    expect(checkShares([fridge], "0.2", "تومان", original, true).input).toEqual([fridge]);
  });
  it("counts each share once, including services, and distinguishes kinds with identical IDs", () => {
    const service: Transaction = { ...original, id: "service", sourceKind: "vehicle_service", allocations: [{ ...car, amount: "0.3" }] };
    const txs: Transaction[] = [original, service, { ...original, type: "income" }, { ...original, type: "transfer" }];
    expect(assetCosts(txs, "vehicle", "a")).toEqual({ total: "0.4", rows: [{ tx: original, amount: "0.1" }, { tx: service, amount: "0.3" }] });
    expect(assetCosts(txs, "equipment", "a").total).toBe("0.2");
  });
  it("preserves the historical DTO in the version and sends only editable values on writes", () => {
    const dto = { id: "s", asset_id: "a", asset_kind: "vehicle", asset_title: "خودرو", asset_exists: false, amount: "0.1" };
    const clean = sanitizeResource("transactions", [{ id: "t", amount: "0.1", type: "expense", allocations: [{ ...dto, private: true }] }]);
    const row = resourceRows("transactions", clean)[0];
    expect(resourceVersion("transactions", row).allocations).toEqual([dto]);
    const tx = mapTransaction(row as unknown as TransactionRow);
    expect(tx.allocations).toEqual([{ ...car, id: "s", assetExists: false }]);
    expect(toTransactionBody(tx).allocations).toEqual([{ asset_kind: "vehicle", asset_id: "a", amount: "0.1" }]);
    expect(toTransactionBody({ ...tx, allocations: undefined })).not.toHaveProperty("allocations");
    expect(toTransactionBody({ ...tx, allocations: [] }).allocations).toEqual([]);
  });
});
