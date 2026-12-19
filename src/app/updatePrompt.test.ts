import { describe, expect, it } from "vitest";
import {
  initialUpdatePromptState,
  reduceUpdatePrompt,
  shouldShowUpdatePrompt,
  type UpdatePromptState,
} from "./updatePrompt";

describe("update available prompt", () => {
  it("shows whenever a new version is ready in a fresh session", () => {
    expect(shouldShowUpdatePrompt(true, initialUpdatePromptState)).toBe(true);
    expect(shouldShowUpdatePrompt(false, initialUpdatePromptState)).toBe(false);
  });

  it("stays hidden for the rest of the session after the user declines", () => {
    const dismissed = reduceUpdatePrompt(initialUpdatePromptState, { type: "dismiss" });
    expect(shouldShowUpdatePrompt(true, dismissed)).toBe(false);
    expect(reduceUpdatePrompt(dismissed, { type: "ready", ready: true })).toBe(dismissed);
  });

  it("resets the decline once the pending version is gone so a later update can ask again", () => {
    const dismissed = reduceUpdatePrompt(initialUpdatePromptState, { type: "dismiss" });
    const reset = reduceUpdatePrompt(dismissed, { type: "ready", ready: false });
    expect(reset).toEqual(initialUpdatePromptState);
    expect(shouldShowUpdatePrompt(true, reset)).toBe(true);
  });

  it("keeps state identity when nothing changes", () => {
    const state: UpdatePromptState = initialUpdatePromptState;
    expect(reduceUpdatePrompt(state, { type: "ready", ready: false })).toBe(state);
    const dismissed = reduceUpdatePrompt(state, { type: "dismiss" });
    expect(reduceUpdatePrompt(dismissed, { type: "dismiss" })).toBe(dismissed);
  });
});
