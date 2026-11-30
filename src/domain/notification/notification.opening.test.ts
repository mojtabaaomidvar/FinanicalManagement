import { describe, expect, it } from "vitest";
import type { AppNotification } from "./notification.types";
import { notificationOpeningKey } from "./notification.opening";

const note: AppNotification = { id: "tasks:item", domain: "tasks", severity: "pending",
  dateIso: "2026-11-30", dismissible: false, ref: { kind: "tasks", taskId: "item" } };

describe("notification occurrence receipts", () => {
  it("is stable across rederivation and does not depend on urgency", () => {
    expect(notificationOpeningKey({ ...note, severity: "soon" })).toBe(notificationOpeningKey(note));
  });
  it("does not acknowledge a rescheduled deadline", () => {
    expect(notificationOpeningKey({ ...note, dateIso: "2026-12-01" })).not.toBe(notificationOpeningKey(note));
  });
  it("distinguishes undated items without changing their domain identity", () => {
    expect(notificationOpeningKey({ ...note, dateIso: null })).toBe("tasks:item:undated");
    expect(notificationOpeningKey({ ...note, id: "tasks:other", dateIso: null })).not.toBe(notificationOpeningKey(note));
  });
});
