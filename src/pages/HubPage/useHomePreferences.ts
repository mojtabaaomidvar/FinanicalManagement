import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { UseCases } from "@/application/useCases";
import { HomePreferenceSession, homePreferenceCacheKey } from "./homePreferenceSession";
import { usePageActivity } from "@/shared/lib/pageActivity";

export function useHomePreferences({ memberId, familyId, useCases, restricted }: {
  memberId?: string;
  familyId?: string;
  useCases: UseCases | null;
  restricted: boolean;
}) {
  const active = usePageActivity();
  // Retained Home/Sections pages read the newest shared cache on return,
  // including offline pins and receipts from a save whose response arrived late.
  const session = useMemo(() => {
    let storage: Storage | undefined;
    try { storage = window.localStorage; } catch { /* The account API remains usable. */ }
    return new HomePreferenceSession({
      get: () => useCases!.getHomePreferences.execute(),
      set: (revision, preferences) => useCases!.setHomePreferences.execute(revision, preferences),
    }, homePreferenceCacheKey(familyId ?? "", memberId ?? ""), storage);
  }, [memberId, familyId, useCases, active]);
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot);
  useEffect(() => {
    if (!active || !memberId || !familyId || !useCases) return;
    session.activate(restricted);
    return () => { session.dispose(); };
  }, [session, active, memberId, familyId, useCases, restricted]);
  return { ...state, changePreferences: session.change, resetPreferences: session.reset, retry: session.retry };
}
