import { useEffect, useRef, useState } from "react";
import type { UseCases } from "@/application/useCases";
import type { AssistantSuggestion, SuggestionFeed } from "@/domain/assistant/contextual.types";
import { validSuggestionFeed } from "./suggestions";

export function useAssistantSuggestions(useCases: UseCases, identity: string, open: boolean, offline: boolean, enabled = true) {
  const [feed, setFeed] = useState<SuggestionFeed | null>(null);
  const [loading, setLoading] = useState(false), [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null), [expired, setExpired] = useState(false);
  const generation = useRef(0), mutation = useRef(false);
  const current = useRef({ identity, open, offline, useCases, enabled });
  if (current.current.identity !== identity || current.current.open !== open || current.current.offline !== offline
    || current.current.useCases !== useCases || current.current.enabled !== enabled) generation.current++;
  current.current = { identity, open, offline, useCases, enabled };
  const active = (request: number) => generation.current === request && current.current.enabled && current.current.open && !current.current.offline;

  async function refresh(keepFeed = false) {
    if (!current.current.enabled || !current.current.open || current.current.offline) return;
    const request = ++generation.current;
    setLoading(true); setError(null); if (!keepFeed) setFeed(null);
    try {
      const value = await useCases.contextualHousehold.suggestions();
      if (!active(request)) return;
      if (!validSuggestionFeed(value)) throw new Error("پیشنهادها قابل‌استفاده نبودن؛ دوباره بگیرشون.");
      setFeed(value); setExpired(Date.now() >= Date.parse(value.generated_at) + 900000);
    } catch (cause) {
      if (active(request)) setError(cause instanceof Error ? cause.message : "پیشنهادها دریافت نشدن.");
    } finally { if (active(request)) setLoading(false); }
  }
  useEffect(() => {
    setFeed(null); setError(null); setLoading(false); setSaving(false);
    if (enabled && open && !offline) void refresh();
    return () => { generation.current++; };
  }, [identity, open, offline, useCases, enabled]);
  useEffect(() => {
    if (!feed || !open) return;
    const timer = window.setTimeout(() => setExpired(true), Math.max(0, Date.parse(feed.generated_at) + 900000 - Date.now()));
    return () => clearTimeout(timer);
  }, [feed, open]);

  async function save(work: () => Promise<unknown>, after: () => void, failed?: () => void) {
    if (!current.current.enabled || mutation.current || !open || offline) return;
    mutation.current = true; setSaving(true); setError(null);
    const request = generation.current;
    try { await work(); if (active(request)) { setSaving(false); after(); } }
    catch (cause) { if (active(request)) { failed?.(); setError(cause instanceof Error ? cause.message : "بازخورد ذخیره نشد؛ دوباره امتحان کن."); } }
    finally { mutation.current = false; if (active(request)) setSaving(false); }
  }
  function feedback(item: AssistantSuggestion, outcome: "helpful" | "dismissed") {
    if (!item.suggestion_token || expired) return;
    return save(() => useCases.contextualHousehold.feedback(item.suggestion_token!, outcome), () => {
      setFeed(previous => previous ? { ...previous, suggestions: previous.suggestions.filter(row => row.id !== item.id) } : null);
    });
  }
  function hide(topic: string, hidden: boolean) {
    if (!current.current.enabled || !feed || mutation.current || offline || !open) return;
    const previous = feed;
    const next = hidden ? [...new Set([...feed.preferences.hidden_topics, topic])]
      : feed.preferences.hidden_topics.filter(key => key !== topic);
    setFeed({ ...feed, preferences: { hidden_topics: next },
      suggestions: hidden ? feed.suggestions.filter(item => item.topic !== topic) : feed.suggestions });
    return save(() => useCases.contextualHousehold.preferences(next), () => { void refresh(true); }, () => setFeed(previous));
  }
  function reset() {
    return save(() => useCases.contextualHousehold.preferences(null, true), () => { void refresh(true); });
  }
  return { feed, loading, saving, error, expired, refresh, feedback, hide, reset };
}
