import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { confirmOpening, mergeOpenings, readOpeningJournal, recordOpening } from "./notificationOpeningJournal";

describe("member-scoped opening metadata", () => {
  beforeEach(() => {
    const items = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => { items.set(key, value); } });
  });
  afterEach(() => { vi.unstubAllGlobals(); });
  it("keeps two users and two families independent for the same occurrence", () => {
    recordOpening("family:A", "bills:item:2026-11-30");
    expect(readOpeningJournal("family:A").opened).toEqual(["bills:item:2026-11-30"]);
    expect(readOpeningJournal("family:B").opened).toEqual([]);
    expect(readOpeningJournal("another-family:A").opened).toEqual([]);
  });
  it("retains a failed or offline receipt and confirms only that occurrence", () => {
    recordOpening("retry:A", "tasks:one:undated");
    recordOpening("retry:A", "tasks:two:undated");
    confirmOpening("retry:A", "tasks:one:undated");
    expect(readOpeningJournal("retry:A").pending).toEqual(["tasks:two:undated"]);
    expect(readOpeningJournal("retry:A").opened).toHaveLength(2);
  });
  it("merges another device's receipts without losing an in-flight local opening", () => {
    recordOpening("merge:A", "tasks:local:undated");
    expect(mergeOpenings("merge:A", ["bills:remote:2026-11-30"]).opened).toEqual([
      "tasks:local:undated", "bills:remote:2026-11-30",
    ]);
    expect(mergeOpenings("merge:A", ["tasks:local:undated"]).pending).toEqual([]);
  });
  it("uses scoped memory when browser storage is unavailable", () => {
    vi.stubGlobal("localStorage", { getItem: () => { throw new Error("blocked"); },
      setItem: () => { throw new Error("blocked"); } });
    recordOpening("blocked:A", "tasks:item:undated");
    expect(confirmOpening("blocked:A", "tasks:item:undated").opened).toEqual(["tasks:item:undated"]);
    expect(readOpeningJournal("blocked:B").opened).toEqual([]);
  });
  it("retains pending openings when storage reads work but writes exceed quota", () => {
    vi.stubGlobal("localStorage", { getItem: () => null,
      setItem: () => { throw new Error("quota"); } });
    recordOpening("quota:A", "tasks:item:undated");
    expect(readOpeningJournal("quota:A").pending).toEqual(["tasks:item:undated"]);
    expect(confirmOpening("quota:A", "tasks:item:undated").opened).toEqual(["tasks:item:undated"]);
  });
  it("does not retain content or pending state after an empty identity", () => {
    expect(recordOpening("", "tasks:item:undated")).toEqual({ opened: [], pending: [] });
  });
  it("keeps a newer pending receipt when existing storage is readable but full", () => {
    let persisted = JSON.stringify({ opened: ["tasks:old:undated"], pending: [] });
    let blocked = true;
    vi.stubGlobal("localStorage", { getItem: () => persisted,
      setItem: (_key: string, value: string) => {
        if (blocked) throw new Error("quota");
        persisted = value;
      } });
    recordOpening("quota-existing:A", "tasks:new:undated");
    expect(readOpeningJournal("quota-existing:A")).toEqual({
      opened: ["tasks:old:undated", "tasks:new:undated"], pending: ["tasks:new:undated"],
    });
    blocked = false;
    confirmOpening("quota-existing:A", "tasks:new:undated");
    expect(readOpeningJournal("quota-existing:A").pending).toEqual([]);
    expect(JSON.parse(persisted).opened).toEqual(["tasks:old:undated", "tasks:new:undated"]);
  });
});
