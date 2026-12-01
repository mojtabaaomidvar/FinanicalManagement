import { describe, expect, it } from "vitest";
import { orderNotificationCards } from "./notificationPresentation";

describe("notification card presentation", () => {
  const rows = ["bills", "tasks", "event", "vehicles", "activities", "goals"].map((domain, id) => ({ id, domain }));
  it("puts unopened cards first while preserving the real source order", () => {
    const shown = orderNotificationCards(rows, item => [0, 2].includes(item.id));
    expect(shown.map(row => row.item.id)).toEqual([1, 3, 4, 5, 0, 2]);
    expect(shown.map(row => row.emphasis)).toEqual([1, 2, 3, 4, 0, 0]);
    expect(rows.map(row => row.id)).toEqual([0, 1, 2, 3, 4, 5]);
  });
  it("reassigns emphasis immediately when a card opens, disappears or changes position", () => {
    const opened = new Set([0]);
    expect(orderNotificationCards(rows, item => opened.has(item.id))[0].item.id).toBe(1);
    opened.add(1);
    expect(orderNotificationCards(rows, item => opened.has(item.id))[0].item.id).toBe(2);
    const remaining = rows.filter(row => row.id !== 2).reverse();
    expect(orderNotificationCards(remaining, item => opened.has(item.id)).map(row => [row.item.id, row.emphasis]))
      .toEqual([[5, 1], [4, 2], [3, 3], [1, 0], [0, 0]]);
  });
  it("does not assign emphasis from notification category and supports all-read/empty lists", () => {
    expect(orderNotificationCards(rows, () => false).map(row => row.emphasis)).toEqual([1, 2, 3, 4, 4, 4]);
    expect(orderNotificationCards(rows, () => true).every(row => row.emphasis === 0)).toBe(true);
    expect(orderNotificationCards([], () => false)).toEqual([]);
  });
});
