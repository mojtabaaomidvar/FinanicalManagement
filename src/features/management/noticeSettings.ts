import { validNotice, type FeatureNotice } from "@/shared/lib/featurePolicy";

export function localTime(utc?: string) {
  if (!utc) return "";
  const date = new Date(utc);
  if (!Number.isFinite(date.valueOf())) return "";
  return new Date(date.valueOf() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 19);
}

export function utcTime(local: string) {
  if (!local) return undefined;
  const date = new Date(local);
  if (!Number.isFinite(date.valueOf()) || !localTime(date.toISOString()).startsWith(local.slice(0, 19))) return local;
  return date.toISOString();
}

export function noticeFrom(value: string | boolean | undefined): FeatureNotice {
  return JSON.parse(String(value || "{}"));
}

export function changedSettings(values: Record<string, string | boolean>, dirty: Set<string>, supported?: boolean) {
  const keys = new Set(dirty);
  if (supported) for (const key of dirty) {
    if (key.startsWith("feature_")) keys.add(key.replace(/^feature_/, "notice_"));
    if (key.startsWith("notice_")) keys.add(key.replace(/^notice_/, "feature_"));
  }
  for (const key of keys) if (key.startsWith("notice_") && (!supported || !validNotice(noticeFrom(values[key])))) return null;
  return Object.fromEntries([...keys].map(key => [key, values[key]]));
}
