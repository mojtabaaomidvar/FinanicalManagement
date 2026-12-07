import { describe, expect, it, vi } from "vitest";
import { RestSavingsRepository } from "./savingsRepository";
import type { RestClient } from "@/infrastructure/api/restClient";
import type { SessionStore } from "@/domain/auth/auth.repository";
const scope = { familyId: "family", memberId: "member" };
const row = { id: "goal", title: "هدف", note: null, funding_mode: "personal_accounts", target_amount: "100.25", target_date: null,
  status: "active", revision: 2, can_manage: false, created_by_member_id: "creator", wallet_account_id: null, wallet_revision: null,
  progress: "-0.01", my_contribution: "-0.01", remaining: "100.26", surplus: "0", participants: [], my_accounts: [] };
function setup() {
  const client = { get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), del: vi.fn() };
  const session = { load: vi.fn(async () => ({ token: "pinned", family: { id: "family" }, member: { id: "member", familyId: "family" } })) };
  return { client, session, repo: new RestSavingsRepository(client as unknown as RestClient, session as unknown as SessionStore) };
}
describe("family savings projection and session pinning", () => {
  it("keeps exact negative allocation and pins no-store bearer", async () => {
    const { repo, client } = setup(); client.get.mockResolvedValue({ goals: [row], can_create: true });
    const result = await repo.list(scope);
    expect(result.goals[0].progress).toBe("-0.01"); expect(result.goals[0].remaining).toBe("100.26");
    expect(client.get).toHaveBeenCalledWith("/family-savings", { bearer: "pinned", cache: "no-store" });
    expect(result.goals[0]).not.toHaveProperty("family_id");
  });
  it("preserves unavailable money as null", async () => {
    const { repo, client } = setup(); client.get.mockResolvedValue({ ...row, progress: null, remaining: null, surplus: null, my_contribution: null });
    expect((await repo.goal(scope, "goal")).progress).toBeNull();
  });
  it("rejects a scope change before any network call", async () => {
    const { repo, client } = setup();
    await expect(repo.list({ ...scope, memberId: "other" })).rejects.toMatchObject({ code: "SESSION_EXPIRED" });
    expect(client.get).not.toHaveBeenCalled();
  });
  it("sends explicit confirmation and the retained operation identity with PUT", async () => {
    const { repo, client } = setup();
    client.put.mockResolvedValue({ operation_id: "op", family_id: "family", actor_id: "member", entity_id: "goal", kind: "account", status: "saved", goal_id: "goal", replayed: false });
    await repo.command(scope, "op", { path: "/family-savings/goal/accounts/account", method: "PUT", values: { base_revision: 2, active: true } });
    expect(client.put).toHaveBeenCalledWith("/family-savings/goal/accounts/account", { base_revision: 2, active: true, operation_id: "op", confirmed: true }, { bearer: "pinned", cache: "no-store" });
  });
  it.each([{ actor_id: "other" }, { family_id: "other" }, { operation_id: "other" }, { status: "prepared" }])("rejects a foreign or unfinished receipt %s", async change => {
    const { repo, client } = setup();
    client.get.mockResolvedValue({ operation_id: "op", family_id: "family", actor_id: "member", entity_id: "goal", kind: "create_goal", status: "saved", ...change });
    await expect(repo.receipt(scope, "op")).rejects.toThrow();
  });
});
