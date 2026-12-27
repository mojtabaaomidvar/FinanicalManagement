import { createContext, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { RestClient } from "@/infrastructure/api/restClient";
import { getContainer } from "@/infrastructure/repositories/container";
import { accessEvent, denial, featureFor, rememberAccess, rememberedAccess, type AccessMap } from "@/shared/lib/featureGate";
import { validAccess, validSnapshot, type FeatureAccess } from "@/shared/lib/featurePolicy";
import { Modal } from "@/shared/ui/Modal";
import { NoticeBody } from "@/shared/ui/FeatureNotice";
import type { Route } from "./router";

export const FeatureContext = createContext<AccessMap>({});

// MainShell is keyed by family/member. Never apply a late response from another visit.
export function useFeatureAccess(scope: string, route: Route, offline: boolean) {
  const [map, setMap] = useState(() => rememberedAccess(scope));
  const [checked, setChecked] = useState<Route>();
  const [error, setError] = useState(false);
  const [attempt, retry] = useState(0);
  const [popup, setPopup] = useState<FeatureAccess>();
  const latest = useRef(map);
  useLayoutEffect(() => {
    latest.current = map;
    return rememberAccess(scope, map);
  }, [scope, map]);
  useLayoutEffect(() => { setChecked(undefined); setError(false); }, [route, offline]);
  useEffect(() => {
    const refused = (event: Event) => {
      const row = (event as CustomEvent).detail;
      if (validAccess(row) && row.state !== "enabled") {
        setPopup(row);
        setMap(previous => ({ ...previous, [row.feature]: row }));
      }
    };
    window.addEventListener(accessEvent, refused);
    return () => window.removeEventListener(accessEvent, refused);
  }, []);
  useEffect(() => {
    if (offline) return;
    let disposed = false, pending = false, timer: number | undefined;
    async function refresh() {
      if (disposed || pending) return;
      pending = true;
      window.clearTimeout(timer);
      try {
        const container = await getContainer();
        if (disposed) return;
        const snapshot = await new RestClient(container.session).get<unknown>("/auth/feature-access", { cache: "no-store", timeoutMs: 8000 });
        if (disposed) return;
        if (!validSnapshot(snapshot)) throw new Error();
        const next = Object.fromEntries(snapshot.features.map(row => [row.feature, row]));
        setMap(next);
        setPopup(current => current && denial(next, current.feature, true));
        setChecked(route);
        setError(false);
        const delay = snapshot.next_change ? Date.parse(snapshot.next_change) - Date.parse(snapshot.as_of) : 60000;
        timer = window.setTimeout(refresh, Math.min(60000, Math.max(1000, delay + 100)));
      } catch {
        if (!disposed) {
          setError(true);
          timer = window.setTimeout(refresh, 15000);
        }
      } finally { pending = false; }
    }
    void refresh();
    window.addEventListener("focus", refresh);
    return () => { disposed = true; window.clearTimeout(timer); window.removeEventListener("focus", refresh); };
  }, [offline, route, scope, attempt]);
  const waiting = !offline && checked !== route && !!featureFor(route);
  const blocked = !waiting ? denial(map, route) : undefined;
  const guard = useCallback((destination: string, write = false) => {
    const row = denial(latest.current, destination, write);
    if (!row) return true;
    setPopup(row);
    if (!offline) retry(value => value + 1);
    return false;
  }, [offline]);
  return { map, waiting, blocked, guard, popup, error, verified: !offline && !error && checked === route, dismiss: () => setPopup(undefined),
    retry: () => { setError(false); retry(value => value + 1); } };
}

export function AccessFeedback({ access, navigate }: {
  access: ReturnType<typeof useFeatureAccess>; navigate: (route: Route) => void;
}) {
  const row = access.blocked ?? access.popup;
  const close = () => { access.dismiss(); if (access.blocked) navigate("hub"); };
  if (row) return <Modal open title="وضعیت دسترسی" onClose={close}>
    <NoticeBody state={row.state} notice={row.notice} act={destination => {
      if (destination === "close") return close();
      access.dismiss(); navigate(destination === "home" ? "hub" : "settings");
    }} />
  </Modal>;
  if (access.error) return <div className="feature-status" role="alert">
    وضعیت دسترسی به‌روز نشد. <button type="button" onClick={access.retry}>تلاش دوباره</button>
    {access.waiting && <button type="button" onClick={() => navigate("hub")}>بازگشت به خانه</button>}
  </div>;
  if (access.waiting) return <p className="feature-status" role="status">در حال بررسی دسترسی…</p>;
  return null;
}
