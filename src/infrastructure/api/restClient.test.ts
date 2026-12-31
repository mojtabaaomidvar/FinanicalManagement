import { afterEach, describe, expect, it, vi } from "vitest";
import { RestClient } from "./restClient";
import { isFeatureDisabled } from "@/shared/lib/featureAccess";
import { isAssistantDisabledError, isMaintenanceError } from "@/shared/lib/appError";

afterEach(() => vi.unstubAllGlobals());

it("requires a fresh confirmation if the connection returns before session lookup finishes", async () => {
  const target = new EventTarget();
  const fetchMock = vi.fn(async () => new Response("{}"));
  vi.stubGlobal("window", target);
  vi.stubGlobal("navigator", { onLine: true });
  vi.stubGlobal("fetch", fetchMock);
  const getToken = vi.fn(async () => "test").mockImplementationOnce(async () => {
    target.dispatchEvent(new Event("offline"));
    target.dispatchEvent(new Event("online"));
    return "test";
  });
  const client = new RestClient({ getToken });
  const settle = () => client.post("/transactions/example/settle", {}, { serverConfirmation: true });
  await expect(settle()).rejects.toMatchObject({ code: "NETWORK" });
  expect(fetchMock).not.toHaveBeenCalled();
  await settle();
  expect(fetchMock).toHaveBeenCalledOnce();
});

it("does not send a server-confirmed transaction after the connection drops during session lookup", async () => {
  const network = { onLine: true };
  const fetchMock = vi.fn();
  vi.stubGlobal("navigator", network);
  vi.stubGlobal("fetch", fetchMock);
  const client = new RestClient({ getToken: async () => { network.onLine = false; return "test"; } });
  await expect(client.post("/transactions/example/settle", {}, { serverConfirmation: true })).rejects.toMatchObject({ code: "NETWORK" });
  expect(fetchMock).not.toHaveBeenCalled();
});

describe("managed feature error contract", () => {
  it("surfaces validated notices for interactive writes without interrupting reads or replay", async () => {
    const target = new EventTarget(), handler = vi.fn();
    vi.stubGlobal("window", target);
    target.addEventListener("khaneyar:feature-denied", handler);
    const access = { feature: "tasks", state: "restricted", notice: { message: "scheduled" } };
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error:"FEATURE_DISABLED", access }), {status:503})));
    const client = new RestClient({ getToken: async () => "token" });
    await expect(client.get("/tasks")).rejects.toThrow("scheduled");
    await expect(client.post("/tasks", {}, { bearer:"test" })).rejects.toThrow("scheduled");
    expect(handler).not.toHaveBeenCalled();
    await expect(client.post("/tasks", {})).rejects.toThrow("scheduled");
    expect(handler.mock.calls[0][0].detail).toEqual(access);
    access.notice.message = "<invalid>";
    await expect(client.post("/tasks", {})).rejects.not.toThrow("<invalid>");
    expect(handler).toHaveBeenCalledTimes(1);
  });
  it.each(["FEATURE_DISABLED", "FEATURE_READ_ONLY"])("retains explicit %s without retrying or using private server text", async code => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: code, message: "private-fixture-text" }), { status: 503 }));
    vi.stubGlobal("fetch", fetchMock);
    const client = new RestClient({ getToken: async () => "token" });
    const error = await client.get("/accounts").catch(error => error);
    expect(error).toMatchObject({ code, serverCode: code, status: 503 });
    if (!(error instanceof Error)) throw new Error("Expected a transport error");
    expect(error.message).not.toContain("private-fixture-text");
    expect(isFeatureDisabled(error)).toBe(code === "FEATURE_DISABLED");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("never converts an ordinary 503, unauthorized response or untrusted object into a disabled feature", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response('{"error":"SERVER"}', { status: 503 })));
    const error = await new RestClient({ getToken: async () => "token" }).get("/accounts").catch(error => error);
    expect(isFeatureDisabled(error)).toBe(false);
    expect(isFeatureDisabled({ serverCode: "FEATURE_DISABLED", status: 503 })).toBe(false);
  });
});

describe("maintenance and assistant runtime errors", () => {
  it.each([
    ["MAINTENANCE", "khaneyar:maintenance"],
    ["RUNTIME_UNAVAILABLE", "khaneyar:maintenance"],
    ["ASSISTANT_DISABLED", "khaneyar:assistant-disabled"],
  ])("maps %s to a controlled message and notifies the app", async (code, eventName) => {
    const target = new EventTarget();
    vi.stubGlobal("window", target);
    const listener = vi.fn();
    target.addEventListener(eventName, listener);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: code, message: "private-fixture-text" }), { status: 503 })));
    const error = await new RestClient({ getToken: async () => "token" }).get("/accounts").catch(error => error);
    expect(error).toMatchObject({ code, serverCode: code, status: 503 });
    if (!(error instanceof Error)) throw new Error("Expected a transport error");
    expect(error.message).not.toContain("private-fixture-text");
    expect(isMaintenanceError(error)).toBe(code === "MAINTENANCE" || code === "RUNTIME_UNAVAILABLE");
    expect(isAssistantDisabledError(error)).toBe(code === "ASSISTANT_DISABLED");
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

describe("exact-money wire contract", () => {
  it("sends the capability on financial reads and preserves exact request strings", async () => {
    const fetchMock = vi.fn().mockImplementation(async () => new Response('{}'));
    vi.stubGlobal("fetch", fetchMock);
    const client = new RestClient({ getToken: async () => "session-token" });
    await client.get("/accounts");
    await client.post("/transactions", { amount: "90071992547.41" }, { bearer: "pinned-token" });
    for (const [, init] of fetchMock.mock.calls) {
      expect(init.headers["X-Khaneyar-Money-Contract"]).toBe("decimal-v1");
    }
    expect(fetchMock.mock.calls[1][1].headers.Authorization).toBe("Bearer pinned-token");
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).amount).toBe("90071992547.41");
  });

  it("keeps the old-compatible server update message without retrying the write", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      error: "CLIENT_UPDATE_REQUIRED", message: "ابتدا برنامه را به‌روزرسانی کنید.",
    }), { status: 409 }));
    vi.stubGlobal("fetch", fetchMock);
    const client = new RestClient({ getToken: async () => "token" });
    await expect(client.post("/accounts/id/corrections", { target_balance: "0.01" })).rejects.toMatchObject({
      serverCode: "CLIENT_UPDATE_REQUIRED", status: 409, message: "ابتدا برنامه را به‌روزرسانی کنید.",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("authenticated document transport", () => {
  const client = () => new RestClient({ getToken: async () => "session-token" });

  it("sends private multipart bytes with bearer authorization and no HTTP cache", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{"id":"document"}', {
      status: 201, headers: { "Content-Type": "application/json" },
    }));
    vi.stubGlobal("fetch", fetchMock);
    const form = new FormData();
    form.append("file", new Blob(["private-file"], { type: "application/pdf" }), "record.pdf");
    await client().postForm("/documents", form);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).not.toContain("session-token");
    expect(init.headers.Authorization).toBe("Bearer session-token");
    expect(init.headers["X-Khaneyar-Money-Contract"]).toBe("decimal-v1");
    expect(init.headers["Content-Type"]).toBeUndefined();
    expect(init.body).toBe(form);
    expect(init.cache).toBe("no-store");
  });

  it("downloads protected bytes through the same authenticated uncached transport", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("private-content", {
      headers: { "Content-Type": "application/pdf" },
    }));
    vi.stubGlobal("fetch", fetchMock);
    const blob = await client().getBlob("/documents/id/file");
    expect(await blob.text()).toBe("private-content");
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe("Bearer session-token");
    expect(fetchMock.mock.calls[0][1].headers["X-Khaneyar-Money-Contract"]).toBe("decimal-v1");
    expect(fetchMock.mock.calls[0][1].cache).toBe("no-store");
  });

  it("reports denied file access as an error instead of returning an error page as a file", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({
      error: "DOCUMENT_FORBIDDEN", message: "اجازهٔ دریافت ندارید.",
    }), { status: 403 })));
    await expect(client().getBlob("/documents/id/file")).rejects.toMatchObject({
      code: "FORBIDDEN", status: 403, serverCode: "DOCUMENT_FORBIDDEN",
    });
  });
});
