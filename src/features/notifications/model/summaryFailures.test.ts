import { describe, expect, it } from "vitest";
import { AppError } from "@/shared/lib/appError";
import { summaryFailure } from "./summaryFailures";

describe("bounded summary failure classification", () => {
  it("distinguishes actionable failures while discarding private exception text", () => {
    const cases = [
      [new AppError("NETWORK", "private-token-and-data"), "network"],
      [new AppError("SESSION_EXPIRED", "private-token-and-data"), "session"],
      [Object.assign(new AppError("SERVER", "private-token-and-data"), { status: 403 }), "permission"],
      [Object.assign(new AppError("SERVER", "private-token-and-data"), { status: 503, serverCode: "DOCUMENTS_NOT_CONFIGURED" }), "configuration"],
      [Object.assign(new AppError("SERVER", "private-token-and-data"), { status: 429 }), "limit"],
      [new Error("private-token-and-data"), "unavailable"],
    ] as const;
    for (const [error, reason] of cases) {
      expect(summaryFailure("documents", error)).toEqual({ source: "documents", reason });
      expect(JSON.stringify(summaryFailure("documents", error))).not.toContain("private-token");
    }
  });
  it("never interprets unknown server codes or public health as configuration proof", () => {
    const error = Object.assign(new AppError("SERVER", "private"), { status: 503, serverCode: "UNTRUSTED_PRIVATE_VALUE" });
    expect(summaryFailure("goals", error)).toEqual({ source: "goals", reason: "unavailable" });
    expect(summaryFailure("goals", { status: "ok" }).reason).toBe("unavailable");
  });
});
