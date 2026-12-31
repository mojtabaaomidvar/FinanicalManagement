import { afterEach, describe, expect, it, vi } from "vitest";
import { LocalFirstClient } from "./localFirstClient";
import { ShoppingOfflineEngine } from "../offline/shoppingOffline";
import type { SecureStorage } from "../storage/secureStorage.adapter";
import type { StoredSession } from "../../domain/auth/auth.types";
import type { OfflineMutation, OfflineMutationResult, OfflineSnapshot, ShoppingOfflineTransport } from "../../domain/shopping/offline.types";
import { projectResource, replaceResourceRows, resourceRows, resourceVersion, sameResourceVersion, type ResourceName } from "../../domain/shopping/resourceSync";
import { SupabaseTransactionRepository } from "../repositories/transactionRepository";
import { RestPetRepository } from "../repositories/petRepository";
import { SupabaseFamilyRepository } from "../repositories/familyRepository";

const family = "10000000-0000-4000-8000-000000000001", actor = "10000000-0000-4000-8000-000000000002";
const petId = "10000000-0000-4000-8000-000000000003";
const session = (id = actor, token = "fixture-session"): StoredSession => ({ token, member: { id }, family: { id: family } } as StoredSession);
const snapshot = (): OfflineSnapshot => ({ lists: [], inventory: [], tasks: [] });
class Memory implements SecureStorage {
  persistent = true; fail = false;
  values = new Map<string, unknown>();
  async get<T>(key: string): Promise<T | null> { return structuredClone(this.values.get(key) ?? null) as T | null; }
  async set<T>(key: string, value: T) { if (this.fail) throw new Error("fixture storage failure"); this.values.set(key, structuredClone(value)); }
  async remove(key: string) { this.values.delete(key); }
}
class Server implements ShoppingOfflineTransport {
  resources: Partial<Record<ResourceName, unknown>> = {};
  online = true; lostReply = false; applied = 0;
  receipts = new Map<string, OfflineMutationResult>();
  async snapshot() { if (!this.online) throw { code: "NETWORK" }; return snapshot(); }
  async resourceSnapshot(resource: ResourceName) { return structuredClone(this.resources[resource]); }
  async mutate(operation: OfflineMutation): Promise<OfflineMutationResult> {
    if (!this.online) throw { code: "NETWORK" };
    const receipt = this.receipts.get(operation.operation_id); if (receipt) return structuredClone(receipt);
    if (operation.kind !== "resource.write") throw new Error("Unexpected fixture operation");
    const write = operation.payload, resource = write.resource;
    const before = resourceRows(resource, this.resources[resource]).find(row => row.id === operation.entity_id);
    if (write.method !== "POST" && (!before || !sameResourceVersion(write.expected, resourceVersion(resource, before))))
      throw { status: 409, code: "SYNC_CONFLICT", message: "fixture conflict" };
    let value = projectResource(resource, this.resources[resource], operation.entity_id, write);
    value = replaceResourceRows(resource, value, resourceRows(resource, value).map(row => ({ ...row, sync_status: undefined,
      // Simulate canonical normalization, which cannot be predicted from a raw draft.
      ...(typeof row.name === "string" ? { name: row.name.trim() } : {}),
    })));
    this.resources[resource] = value; this.applied++;
    const result: OfflineMutationResult = { operation_id: operation.operation_id, entity_id: operation.entity_id,
      entity_type: "resource", revision: null, replayed: false, snapshot: snapshot(), resource_result: { resource, value } };
    this.receipts.set(operation.operation_id, structuredClone(result));
    if (this.lostReply) { this.lostReply = false; this.online = false; throw { code: "NETWORK" }; }
    return result;
  }
}
const engines: ShoppingOfflineEngine[] = [];
afterEach(() => { engines.splice(0).forEach(engine => engine.dispose()); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
async function setup(resource: ResourceName = "pets", value: unknown = { pets: [], can_create: true }) {
  const storage = new Memory(), server = new Server(); server.resources[resource] = structuredClone(value);
  await storage.set("session", session());
  const engine = new ShoppingOfflineEngine(storage, server); engines.push(engine);
  await engine.initialize({ familyId: family, memberId: actor, familyName: "نمونه", validatedAt: new Date().toISOString() });
  await engine.refresh();
  await engine.rememberResource(resource, value, await engine.scopeTicket());
  const tokens = { getToken: async () => (await storage.get<StoredSession>("session"))?.token ?? null };
  const client = new LocalFirstClient(tokens, engine);
  // Keep automatic delivery queued so assertions can observe the durable-commit boundary.
  const autoSync = vi.spyOn(engine, "sync").mockImplementation(async () => engine.readState());
  return { storage, server, engine, client, tokens, deliver: async () => { autoSync.mockRestore(); return engine.sync(); } };
}

describe("shared local-first repository boundary", () => {
  it.each(["transactions", "vehicles", "equipment"] as const)("uses stored %s if disconnected while preparing a list", async resource => {
    const data = resource === "vehicles" ? { vehicles: [], can_create: true } : [];
    const { client, engine } = await setup(resource, data);
    const network = { onLine: true };
    const fetchMock = vi.fn();
    vi.stubGlobal("navigator", network);
    vi.stubGlobal("fetch", fetchMock);
    const epoch = engine.resourceEpoch.bind(engine);
    vi.spyOn(engine, "resourceEpoch").mockImplementationOnce(async name => {
      const version = await epoch(name);
      network.onLine = false;
      return version;
    });
    expect(await client.get(`/${resource}`)).toEqual(data);
    expect(network.onLine).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("preserves server provenance in offline reads but excludes it from writable fields and conflict comparisons", async () => {
    const { client, engine, deliver } = await setup("transactions", [
      { id: petId, amount: "10", entry_source: "bank_sms" }, { id: "legacy", amount: "12" },
    ]);
    expect(await engine.readResource("transactions")).toMatchObject([{ entry_source: "bank_sms" }, { entry_source: "unknown" }]);
    await expect(client.patch(`/transactions/${petId}`, { entry_source: "manual" })).rejects.toMatchObject({ code: "SERVER" });
    await client.patch(`/transactions/${petId}`, { note: "updated" });
    const { pending } = await engine.readState();
    expect(pending).toHaveLength(1);
    const payload = pending[0].operation.payload;
    expect(payload).toMatchObject({ optimistic: { entry_source: "bank_sms", sync_status: "pending" } });
    expect(payload).not.toHaveProperty("expected.entry_source");
    expect(payload).not.toHaveProperty("body.entry_source");
    await deliver();
    expect((await engine.readState()).pending).toHaveLength(0);
    expect(resourceRows("transactions", await engine.readResource("transactions"))[0].entry_source).toBe("bank_sms");
  });

  it("marks a deleted destination as historical without removing the expense from the cache", async () => {
    const { client, engine, deliver } = await setup("equipment", [{ id: petId, title: "فر", revision: 1 }]);
    const share = { id: "one", asset_kind: "equipment", asset_id: petId, asset_title: "فر", asset_exists: true, amount: "2" };
    await engine.rememberResource("transactions", [{ id: "tx", amount: "2", allocations: [share] }], await engine.scopeTicket());
    await client.del(`/equipment/${petId}?base_revision=1`);
    await deliver();
    expect(await engine.readResource("transactions")).toMatchObject([{ id: "tx", amount: "2", allocations: [{ ...share, asset_exists: false }] }]);
  });
  it("retains exact shares and titles through queued edits and delivery", async () => {
    const { client, engine, deliver, server } = await setup("transactions", []);
    await engine.rememberResource("vehicles", { vehicles: [{ id: "car", title: "خودرو" }], can_create: true }, await engine.scopeTicket());
    await engine.rememberResource("equipment", [{ id: "oven", title: "فر" }], await engine.scopeTicket());
    const repo = new SupabaseTransactionRepository(client);
    const input = { memberId: actor, type: "expense" as const, category: "food", amount: "10.01", date: "2026-12-08" };
    const row = await repo.add({ ...input, allocations: [{ assetKind: "vehicle", assetId: "car", amount: "10" },
      { assetKind: "equipment", assetId: "oven", amount: "0.01" }] });
    expect(row.allocations).toMatchObject([{ assetTitle: "خودرو", amount: "10" }, { assetTitle: "فر", amount: "0.01" }]);
    await repo.update(row.id, { ...input, syncVersion: row.syncVersion, note: "ویرایش" });
    expect((await repo.list())[0].allocations).toEqual(row.allocations);
    await deliver();
    expect(server.applied).toBe(2);
    expect(resourceRows("transactions", server.resources.transactions)[0].allocations).toHaveLength(2);
  });
  it("commits a visible DTO before returning without awaiting any server delivery", async () => {
    const { client, engine, storage, server } = await setup();
    const fetchMock = vi.fn(() => { throw new Error("Network must not be used"); }); vi.stubGlobal("fetch", fetchMock);
    const row = await client.post<{ id: string; sync_status: string }>("/pets", { name: "پیشی", species: "گربه", breed: null, birth_date: null });
    expect(row.sync_status).toBe("pending"); expect(server.applied).toBe(0); expect(fetchMock).not.toHaveBeenCalled();
    expect([...storage.values.keys()]).toContain(`shopping-offline:${family}:${actor}`);
    expect(resourceRows("pets", (await engine.readState()).view.resources?.pets)[0].id).toBe(row.id);
  });

  it("does not acknowledge a storage failure and retains the last committed projection", async () => {
    const { client, storage, engine } = await setup(); storage.fail = true;
    await expect(client.post("/pets", { name: "نباید گم شود", species: "گربه" })).rejects.toThrow("storage failure");
    expect((await engine.readState()).pending).toHaveLength(0);
  });

  it("persists exponential backoff across reload and does not retry before its deadline", async () => {
    const { client, storage, server, engine, deliver } = await setup();
    await client.post("/pets", { name: "در صف", species: "گربه" }); server.online = false;
    await deliver(); const first = (await engine.readState()).pending[0];
    expect(first.attempts).toBe(1); expect(first.nextAttemptAt).toBeGreaterThan(Date.now());
    const reloaded = new ShoppingOfflineEngine(storage, server); engines.push(reloaded);
    expect((await reloaded.readState()).pending[0].nextAttemptAt).toBe(first.nextAttemptAt);
    server.online = true; await reloaded.sync({ respectBackoff: true }); expect(server.applied).toBe(0);
    await reloaded.sync(); expect(server.applied).toBe(1);
  });

  it("upgrades a v1 partition without rewriting pending operation identities or opening it to an old worker", async () => {
    const { client, engine, storage } = await setup();
    await client.post("/pets", { name: "نگه‌داری", species: "گربه" });
    const key = `shopping-offline:${family}:${actor}`;
    const saved = await storage.get<{ version: number; pending: unknown[] }>(key); saved!.version = 1;
    await storage.set(key, saved); const before = structuredClone(saved!.pending);
    await engine.initialize({ familyId: family, memberId: actor, familyName: "نمونه", validatedAt: new Date().toISOString() });
    expect((await storage.get<{ version: number }>(key))?.version).toBe(2);
    expect((await storage.get<{ pending: unknown[] }>(key))?.pending).toEqual(before);
    expect((await engine.readState()).pending).toHaveLength(1);
  });

  it("keeps a malformed successful reply as a recoverable change", async () => {
    const { client, server, engine, deliver } = await setup();
    await client.post("/pets", { name: "اصل پیش‌نویس", species: "گربه" });
    vi.spyOn(server, "mutate").mockImplementation(async operation => ({ operation_id: operation.operation_id, entity_id: operation.entity_id,
      entity_type: "resource", replayed: false, revision: null, snapshot: snapshot(), resource_result: { resource: "pets", value: { pets: [], can_create: true } } }));
    await deliver(); const state = await engine.readState();
    expect(state.pending).toHaveLength(1); expect(state.issues).toHaveLength(1);
    expect(state.pending[0].operation.payload).toMatchObject({ body: { name: "اصل پیش‌نویس" } });
  });

  it("restores queued exact-money inputs after reload and retries a lost reply once", async () => {
    const { client, server, engine, storage, deliver } = await setup("transactions", []);
    const row = await new SupabaseTransactionRepository(client).add({ memberId: actor, type: "income", category: "salary", amount: "90071992547.41", date: "2026-12-08" });
    server.lostReply = true; await deliver();
    const prior = (await engine.readState()).pending[0].operation;
    const reloaded = new ShoppingOfflineEngine(storage, server); engines.push(reloaded);
    expect(resourceRows("transactions", (await reloaded.readState()).view.resources?.transactions)[0].amount).toBe("90071992547.41");
    expect((await reloaded.readState()).pending[0].operation).toEqual(prior);
    server.online = true; await reloaded.sync(); await reloaded.sync();
    expect(server.applied).toBe(1); expect((await reloaded.readState()).pending).toHaveLength(0);
    expect(resourceRows("transactions", server.resources.transactions)[0].id).toBe(row.id);
  });

  it("normalizes an unattempted dependent edit from its acknowledged parent without overwriting external data", async () => {
    const { client, server, engine, tokens, deliver } = await setup();
    const created = await client.post<{ id: string }>("/pets", { name: " پیشی ", species: "گربه", breed: null, birth_date: null });
    const pets = new RestPetRepository(client, tokens);
    await pets.update(created.id, { name: "نام تازه", species: "گربه", breed: null, birthDate: null }, 1);
    await deliver();
    expect((await engine.readState()).issues).toHaveLength(0); expect(server.applied).toBe(2);
    expect(resourceRows("pets", server.resources.pets)[0]).toMatchObject({ name: "نام تازه", revision: 2 });
  });

  it("keeps conflicting drafts recoverable while an independent write still syncs", async () => {
    const original = { id: petId, name: "قدیمی", species: "گربه", breed: null, birth_date: null, revision: 1 };
    const { client, server, deliver } = await setup("pets", { pets: [original], can_create: true });
    await client.patch(`/pets/${petId}`, { name: "پیش‌نویس", species: "گربه", base_revision: 1 });
    await client.post("/pets", { name: "مستقل", species: "سگ" });
    server.resources.pets = { pets: [{ ...original, name: "ویرایش عضو دیگر", revision: 2 }], can_create: true };
    const state = await deliver();
    expect(state.issues).toHaveLength(1); expect(state.issues[0].operation.payload).toMatchObject({ body: { name: "پیش‌نویس" } });
    expect(resourceRows("pets", state.view.resources?.pets).find(row => row.id === petId)?.name).toBe("ویرایش عضو دیگر");
    expect(server.applied).toBe(1);
    await expect(client.patch(`/pets/${petId}`, { name: "دوباره", base_revision: 2 })).rejects.toThrow("بررسی");
  });

  it("rejects a stale revision already displayed in a form", async () => {
    const { client, tokens, engine } = await setup("pets", { pets: [{ id: petId, name: "نمونه", species: "گربه", revision: 2 }], can_create: true });
    await expect(new RestPetRepository(client, tokens).update(petId, { name: "قدیمی", species: "گربه", birthDate: null }, 1)).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(client.del(`/pets/${petId}?base_revision=1`)).rejects.toMatchObject({ code: "CONFLICT" });
    expect((await engine.readState()).pending).toHaveLength(0);
  });

  it("does not admit a request pinned to another token into the active partition", async () => {
    const { client, engine } = await setup();
    await expect(client.post("/pets", { name: "اشتباه", species: "گربه" }, { bearer: "different-session" })).rejects.toMatchObject({ code: "SESSION_EXPIRED" });
    expect((await engine.readState()).pending).toHaveLength(0);
  });

  it("does not expose a late read to a replacement session", async () => {
    const { client, storage } = await setup();
    let reply!: (response: Response) => void;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(resolve => { reply = resolve; })));
    const read = client.get("/pets");
    await vi.waitFor(() => expect(reply).toBeTypeOf("function"));
    await storage.set("session", session("20000000-0000-4000-8000-000000000002", "replacement"));
    reply(new Response(JSON.stringify({ pets: [{ id: petId, name: "خصوصی" }], can_create: true })));
    await expect(read).rejects.toMatchObject({ code: "SESSION_EXPIRED" });
  });

  it("ignores a read begun before an acknowledged local write", async () => {
    const { client, engine, deliver } = await setup();
    let reply!: (response: Response) => void;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(resolve => { reply = resolve; })));
    const read = client.get<{ pets: { id: string }[] }>("/pets");
    await vi.waitFor(() => expect(reply).toBeTypeOf("function"));
    const created = await client.post<{ id: string }>("/pets", { name: "تازه", species: "گربه" });
    await deliver(); reply(new Response('{"pets":[],"can_create":true}'));
    expect((await read).pets[0].id).toBe(created.id);
    expect(resourceRows("pets", (await engine.readState()).view.resources?.pets)).toHaveLength(1);
  });

  it("serves the projected local list during a failed network connection", async () => {
    const { client, engine, server } = await setup();
    await client.post("/pets", { name: "آفلاین", species: "گربه" }); server.online = false;
    expect((await client.get<{ pets: unknown[] }>("/pets")).pets).toHaveLength(1);
    expect((await engine.readState()).pending).toHaveLength(1);
  });

  it("keeps protected transaction and photo workflows on direct server confirmation", async () => {
    const { client, engine } = await setup("transactions", []);
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ id: petId, amount: "1", photos: [] }))); vi.stubGlobal("fetch", fetchMock);
    await client.post("/transactions", { amount: "1" }, { serverConfirmation: true });
    expect(fetchMock).toHaveBeenCalledTimes(1); expect((await engine.readState()).pending).toHaveLength(0);
  });

  it("strips credentials and nested private metadata before persistence", async () => {
    const { engine, storage } = await setup("transactions", []);
    await engine.rememberResource("transactions", [{ id: petId, amount: "1.23", token: "do-not-store",
      photos: [{ id: "p", url: "/photo", secret: "do-not-store" }], recurring_plan: { amount: "1.23", revision: 1, password: "do-not-store" } }], await engine.scopeTicket());
    expect(JSON.stringify(await storage.get(`shopping-offline:${family}:${actor}`))).not.toContain("do-not-store");
  });

  it("queues only own public profile fields and projects them without changing access or membership", async () => {
    const { client, engine, tokens } = await setup();
    await engine.rememberReference("members", [{ id: actor, family_id: family, name: "قدیمی", role: "owner", status: "active",
      membership_state: "active", gender: null, birth_date: null, avatar_url: null, theme: "dark", currency: "ریال" }], await engine.scopeTicket());
    const member = await new SupabaseFamilyRepository(client, tokens).updateOwnProfile({ name: "نام تازه", gender: "female", birthDate: null, avatarUrl: null });
    expect(member).toMatchObject({ name: "نام تازه", role: "owner", membershipState: "active", theme: "dark", currency: "ریال" });
    const state = await engine.readState();
    expect(state.pending[0].operation.payload).toMatchObject({ resource: "profiles", method: "PATCH", body: { name: "نام تازه", gender: "female" } });
    expect((state.view.references!.members as { name: string }[])[0].name).toBe("نام تازه");
    expect(state.pending[0].operation.payload).not.toHaveProperty("body.role");
  });
});
