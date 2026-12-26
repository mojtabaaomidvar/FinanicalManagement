import { describe, expect, it } from "vitest";
import { blocksEntry, featureIds, featureStates, validNotice, validSnapshot } from "./featurePolicy";
import { featureLabels } from "../../features/management/labels";

describe("feature access contract", () => {
  it("validates the complete catalog and retains read-only navigation", () => {
    expect(new Set(Object.keys(featureLabels))).toEqual(new Set(featureIds));
    expect(featureStates.map(blocksEntry)).toEqual([false, false, true, true, true]);
    const features = featureIds.map(feature => ({ feature, state: "enabled", notice: {} }));
    const snapshot = { version: 1, as_of: "2026-12-25T12:00:00+00:00", next_change: null, features };
    expect(validSnapshot(snapshot)).toBe(true);
    expect(validSnapshot({ ...snapshot, features: features.slice(1) })).toBe(false);
    expect(validSnapshot({ ...snapshot, features: [features[1], ...features.slice(1)] })).toBe(false);
    expect(validSnapshot({ ...snapshot, features: [{ ...features[0], state: "other" }, ...features.slice(1)] })).toBe(false);
  });
  it("accepts finite notice choices and ordered UTC windows", () => {
    expect(validNotice({ title: "محدودیت", message: "توضیح", show_in_menu: false, primary_enabled: true,
      destination: "settings", starts_at: "2026-01-01T00:00Z", ends_at: "2026-01-02T00:00:00.000Z" })).toBe(true);
  });
  for (const notice of [{ destination: "https://invalid.example" }, { tone: "test" }, { icon: "test" }, { primary_enabled: 1 },
    { message: "<test>" }, { title: "  " }, { title: "x".repeat(81) }, { starts_at: "2026-02-29T10:00Z" },
    { ends_at: "2026-01-01T00:00" }, { ends_at: "2026-01-01T00:00Z", starts_at: "2026-01-02T00:00Z" },
    { constructor: "invalid" }]) {
    it(`rejects malformed notice: ${JSON.stringify(notice)}`, () => expect(validNotice(notice)).toBe(false));
  }
});
