import { AppError } from "./appError";
import { blocksEntry, featureIds, validAccess, type FeatureAccess, type FeatureId } from "./featurePolicy";

export type AccessMap = Partial<Record<FeatureId, FeatureAccess>>;
export const featureFor = (route: string): FeatureId | undefined => {
  if (route === "reports" || route === "dashboard") return "transactions";
  return featureIds.find(id => id === route);
};
export function denial(map: AccessMap, route: string, write = false) {
  const feature = featureFor(route);
  const row = feature && map[feature];
  return row && (blocksEntry(row.state) || (write && row.state === "read_only")) ? row : undefined;
}
export function visibleInMenu(map: AccessMap, route: string, write = false) {
  return denial(map, route, write)?.notice.show_in_menu !== false;
}

// Offline hints are scoped to this tab and actor. Only restrictions survive a reload;
// no message text, transaction data or permission grants are persisted.
let active: { scope: string; map: AccessMap } | undefined;
const cacheKey = (scope: string) => `ky:feature-restrictions:${scope}`;
export function rememberAccess(scope: string, map: AccessMap) {
  const entry = { scope, map };
  active = entry;
  try {
    const restrictions = Object.values(map).filter(row => row.state !== "enabled").map(({feature,state,notice}) =>
      ({ feature, state, notice: { show_in_menu: notice.show_in_menu } }));
    sessionStorage.setItem(cacheKey(scope), JSON.stringify(restrictions));
  } catch { /* Offline storage can be unavailable. */ }
  return () => { if (active === entry) active = undefined; };
}
export function rememberedAccess(scope: string): AccessMap {
  if (active?.scope === scope) return active.map;
  try {
    const rows: unknown = JSON.parse(sessionStorage.getItem(cacheKey(scope)) ?? "[]");
    if (Array.isArray(rows) && rows.every(validAccess)) return Object.fromEntries(rows.map(row => [row.feature, row]));
  } catch { /* Existing local session and replay protections still apply. */ }
  return {};
}
export const accessEvent = "khaneyar:feature-denied";
export function announceDenial(row: FeatureAccess) {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(accessEvent, { detail: row }));
}
export function checkQueuedWrite(scope: { familyId: string; memberId: string }, resource: string) {
  const row = denial(rememberedAccess(`${scope.familyId}:${scope.memberId}`), resource === "events" ? "calendar" : resource, true);
  if (!row) return;
  announceDenial(row);
  const code = row.state === "read_only" ? "FEATURE_READ_ONLY" : "FEATURE_DISABLED";
  const error = new AppError(code, row.notice.message ?? /* @copy-text access-queue-refused */ "تغییر در این بخش فعلاً مجاز نیست. تغییر شما در صف قرار نگرفت.");
  error.status = 503;
  error.serverCode = code;
  throw error;
}
