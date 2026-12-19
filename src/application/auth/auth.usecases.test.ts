import { describe, expect, it, vi } from "vitest";
import { RestoreSessionUseCase } from "./auth.usecases";
import type { AuthRepository, SessionStore } from "@/domain/auth/auth.repository";
import type { StoredSession } from "@/domain/auth/auth.types";
import { AppError } from "@/shared/lib/appError";

const stored = {
  token: "stored-token",
  member: { id: "member-1", familyId: "family-1" },
  family: { id: "family-1", name: "خانهٔ نمونه" },
} as unknown as StoredSession;

function sessionStore(value: StoredSession | null = stored) {
  return {
    load: vi.fn().mockResolvedValue(value),
    save: vi.fn(),
    clear: vi.fn().mockResolvedValue(undefined),
  } satisfies SessionStore;
}

describe("RestoreSessionUseCase under managed runtime states", () => {
  it.each(["MAINTENANCE", "RUNTIME_UNAVAILABLE"])("keeps the stored session during %s", async code => {
    const store = sessionStore();
    const auth = { validateSession: vi.fn().mockRejectedValue(new AppError(code as "MAINTENANCE" | "RUNTIME_UNAVAILABLE", "پیام")) } as unknown as AuthRepository;
    const useCase = new RestoreSessionUseCase(store, auth);
    await expect(useCase.execute()).rejects.toMatchObject({ code });
    expect(store.clear).not.toHaveBeenCalled();
    expect(store.load).toHaveBeenCalledTimes(1);
  });

  it("still clears an invalid session on ordinary authorization failures", async () => {
    const store = sessionStore();
    const auth = { validateSession: vi.fn().mockRejectedValue(new AppError("SESSION_EXPIRED", "نشست منقضی شده")) } as unknown as AuthRepository;
    const useCase = new RestoreSessionUseCase(store, auth);
    await expect(useCase.execute()).resolves.toBeNull();
    expect(store.clear).toHaveBeenCalledTimes(1);
  });

  it("does not clear the session when the network is unavailable without an offline scope", async () => {
    const store = sessionStore();
    const auth = { validateSession: vi.fn().mockRejectedValue(new AppError("NETWORK", "قطعی شبکه")) } as unknown as AuthRepository;
    const useCase = new RestoreSessionUseCase(store, auth);
    await expect(useCase.execute()).resolves.toBeNull();
    expect(store.clear).not.toHaveBeenCalled();
  });

  it("restores the sanitized offline scope when available", async () => {
    const store = sessionStore();
    const auth = { validateSession: vi.fn().mockRejectedValue(new AppError("NETWORK", "قطعی شبکه")) } as unknown as AuthRepository;
    const offline = { loadScope: vi.fn().mockResolvedValue({ familyId: "family-1", familyName: "خانهٔ نمونه", memberId: "member-1" }) };
    const useCase = new RestoreSessionUseCase(store, auth, offline);
    const restored = await useCase.execute();
    expect(restored).toMatchObject({ offline: true, member: { id: "member-1", familyId: "family-1" } });
    expect(store.clear).not.toHaveBeenCalled();
  });
});
