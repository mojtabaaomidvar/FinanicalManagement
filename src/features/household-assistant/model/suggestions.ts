import type { SuggestionFeed } from "@/domain/assistant/contextual.types";

export type { AssistantSuggestion } from "@/domain/assistant/contextual.types";
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown, max: number): value is string => typeof value === "string" && value.length <= max;
const topic = (value: unknown): value is string => text(value, 64) && /^[a-z][a-z0-9_]*$/.test(value);

export function validSuggestionFeed(value: unknown): value is SuggestionFeed {
  if (!record(value) || value.inferences !== 0 || !text(value.catalog_revision, 64)
    || !text(value.generated_at, 64) || !Number.isFinite(Date.parse(value.generated_at))
    || !["starter", "grounded"].includes(String(value.mode))
    || !["empty", "recorded", "unknown"].includes(String(value.knowledge)) || typeof value.incomplete !== "boolean"
    || !Array.isArray(value.topics) || value.topics.length > 32
    || !value.topics.every(item => record(item) && topic(item.id) && text(item.label, 200))
    || !record(value.preferences) || !Array.isArray(value.preferences.hidden_topics)
    || value.preferences.hidden_topics.length > 32 || !value.preferences.hidden_topics.every(topic)
    || !Array.isArray(value.suggestions) || value.suggestions.length > 3) return false;
  const known = new Set(value.topics.map(item => item.id)), ids = new Set<string>();
  return value.suggestions.every(item => {
    if (!record(item) || !text(item.id, 80) || !item.id || ids.has(item.id)
      || !text(item.label, 2000) || !text(item.prompt, 8000) || !topic(item.topic) || !known.has(item.topic)
      || item.kind !== value.mode) return false;
    ids.add(item.id);
    return item.kind === "starter" || text(item.evidence, 2000) && text(item.suggestion_token, 4000)
      && !!item.suggestion_token && text(item.reference_date, 10) && /^\d{4}-\d{2}-\d{2}$/.test(item.reference_date)
      && item.expires_in === 900;
  });
}
