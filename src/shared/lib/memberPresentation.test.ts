import { expect, it } from "vitest";
import { memberFirstName, memberHues } from "./memberPresentation";

it("abbreviates display without breaking a joined Persian first name", () => {
  expect(memberFirstName("  محمد‌رضا احمدی ")).toBe("محمد‌رضا");
  expect(memberFirstName("Mina Omidvar")).toBe("Mina");
});
it("keeps member colours distinct and independent of row/order/name", () => {
  const ids = Array.from({ length: 100 }, (_, i) => `member-${i}`);
  expect(new Set(memberHues(ids).values()).size).toBe(ids.length);
  expect(memberHues(ids)).toEqual(memberHues(ids.reverse()));
});
it("separates close member colours for wallet badges without changing the default palette", () => {
  const ids = ["member-1", "member-2", "member-3", "member-4", "member-5"];
  const palette = memberHues(ids, 30);
  expect(palette).toEqual(memberHues([...ids].reverse(), 30));
  const values = [...palette.values()];
  for (let a = 0; a < values.length; a++) for (let b = a + 1; b < values.length; b++) {
    const distance = Math.abs(values[a] - values[b]);
    expect(Math.min(distance, 360 - distance)).toBeGreaterThanOrEqual(30);
  }
  expect(memberHues(ids)).toEqual(memberHues(ids, 0));
});
