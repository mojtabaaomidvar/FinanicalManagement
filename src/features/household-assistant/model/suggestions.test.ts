import { describe, expect, it } from "vitest";
import { validSuggestionFeed } from "./suggestions";

const starter = {
  catalog_revision: "revision", generated_at: "2026-12-06T12:00:00Z", inferences: 0,
  mode: "starter", knowledge: "empty", incomplete: false,
  topics: [{ id: "registered_future_reader", label: "قابلیت تازه" }], preferences: { hidden_topics: [] },
  suggestions: [{ id: "example", kind: "starter", topic: "registered_future_reader", label: "نمونه", prompt: "بررسی کن" }],
};
describe("server suggestion boundary", () => {
  it("accepts labelled examples and newly registered topics without a UI registry edit", () => {
    expect(validSuggestionFeed(starter)).toBe(true);
  });
  it("requires evidence and a scoped expiring token for household claims", () => {
    const suggestion = { ...starter.suggestions[0], kind: "grounded" };
    const feed = { ...starter, mode: "grounded", knowledge: "recorded", suggestions: [suggestion] };
    expect(validSuggestionFeed(feed)).toBe(false);
    expect(validSuggestionFeed({ ...feed, suggestions: [{ ...suggestion, evidence: "شاهد ثبت‌شده",
      reference_date: "2026-12-06", expires_in: 900, suggestion_token: "signed" }] })).toBe(true);
  });
  it.each([
    null, { ...starter, inferences: 1 }, { ...starter, mode: "personalized" },
    { ...starter, suggestions: [...starter.suggestions, ...starter.suggestions] },
    { ...starter, suggestions: [{ ...starter.suggestions[0], topic: "unregistered" }] },
    { ...starter, generated_at: "not a date" },
  ])("rejects invalid feed %#", value => expect(validSuggestionFeed(value)).toBe(false));
});
