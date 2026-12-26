/** Wire contract shared by management and the signed-in application. */
export const featureIds = ["transactions", "accounts", "budgets", "bills", "calendar", "shopping", "inventory",
  "tasks", "documents", "meals", "equipment", "vehicles", "goals", "activities", "children", "pets", "market", "assistant"] as const;
export type FeatureId = typeof featureIds[number];
export const featureStates = ["enabled", "read_only", "disabled", "restricted", "premium"] as const;
export type FeatureState = typeof featureStates[number];
export const noticeLimits = { title: 80, message: 400, primary: 48, secondary: 48 } as const;
export const noticeOptions = {
  tone: ["info", "warning", "maintenance", "premium"], icon: ["info", "lock", "clock", "star"],
  destination: ["close", "home", "settings"],
} as const;
export type FeatureNotice = Partial<Record<keyof typeof noticeLimits | "starts_at" | "ends_at", string>>
  & Partial<Record<"primary_enabled" | "show_in_menu", boolean>>
  & { [K in keyof typeof noticeOptions]?: typeof noticeOptions[K][number] };
export type FeatureAccess = { feature: FeatureId; state: FeatureState; notice: FeatureNotice };
export type FeatureSnapshot = { version: 1; as_of: string; next_change: string | null; features: FeatureAccess[] };

const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

function utc(value: unknown): value is string {
  if (typeof value !== "string" || !/^(?!0000)\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?Z$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 16) === value.slice(0, 16);
}

export function validNotice(input: unknown): input is FeatureNotice {
  if (!object(input)) return false;
  for (const [key, value] of Object.entries(input)) {
    if (key === "primary_enabled" || key === "show_in_menu") {
      if (typeof value !== "boolean") return false;
    } else if (key === "starts_at" || key === "ends_at") {
      if (!utc(value)) return false;
    } else if (Object.hasOwn(noticeLimits, key)) {
      if (typeof value !== "string" || !value.trim() || [...value].length > noticeLimits[key as keyof typeof noticeLimits]
        || /[<>\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069\ud800-\udfff]/u.test(value)) return false;
    } else if (Object.hasOwn(noticeOptions, key)) {
      if (!noticeOptions[key as keyof typeof noticeOptions].some(option => option === value)) return false;
    } else return false;
  }
  return !input.starts_at || !input.ends_at || Date.parse(String(input.starts_at)) < Date.parse(String(input.ends_at));
}

export function validAccess(value: unknown): value is FeatureAccess {
  return object(value) && featureIds.some(id => id === value.feature) && featureStates.some(state => state === value.state)
    && validNotice(value.notice);
}

/** A missing or malformed catalog must not turn a previously locked module on. */
export function validSnapshot(value: unknown): value is FeatureSnapshot {
  return object(value) && value.version === 1 && typeof value.as_of === "string" && Number.isFinite(Date.parse(value.as_of))
    && (value.next_change === null || (typeof value.next_change === "string" && Number.isFinite(Date.parse(value.next_change))))
    && Array.isArray(value.features) && value.features.length === featureIds.length && value.features.every(validAccess)
    && new Set(value.features.map(row => row.feature)).size === featureIds.length;
}

export const blocksEntry = (state: FeatureState) => state !== "enabled" && state !== "read_only";
