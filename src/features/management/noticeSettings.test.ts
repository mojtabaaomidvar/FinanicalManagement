import { expect, it } from "vitest";
import { changedSettings, localTime, utcTime } from "./noticeSettings";

it("sends state and previous schedule together without other settings", () => {
  const pair = { feature_bills: "premium", notice_bills: JSON.stringify({ ends_at: "2027-04-17T00:00Z", show_in_menu: false }) };
  for (const key of Object.keys(pair)) expect(changedSettings({ ...pair, maintenance: false }, new Set([key]), true)).toEqual(pair);
});
it("uses only legacy fields when unsupported", () => {
  expect(changedSettings({ feature_tasks: "disabled" }, new Set(["feature_tasks"]))).toEqual({feature_tasks:"disabled"});
});
it("blocks invalid notice and reversed intervals", () => {
  for (const draft of [{message:"<"}, { starts_at: "2027-01-01T00:00Z", ends_at: "2026-01-01T00:00Z" }]) {
    expect(changedSettings({ notice_bills: JSON.stringify(draft) }, new Set(["notice_bills"]), true)).toBeNull();
  }
});
it("round trips a device wall clock through UTC and clears optional limits", () => {
  expect(localTime(utcTime("2027-01-09T10:13"))).toBe("2027-01-09T10:13:00");
  expect(utcTime("")).toBeUndefined();
});
