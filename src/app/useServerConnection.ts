import { useLayoutEffect, useRef } from "react";
import { useApp } from "./providers/AppProvider";
import { useOnline } from "@/shared/lib/useOnline";

/** Only for actions that require a direct server response. */
export function useServerConnection() {
  const { offlineSession, shoppingSync } = useApp();
  const online = useOnline();
  const offline = !online || offlineSession || shoppingSync.offline;
  const interruptions = useRef(0);

  // A reconnect must not resume a payment that was still checking the balance.
  useLayoutEffect(() => {
    const interrupt = () => { interruptions.current += 1; };
    if (offline) interrupt();
    window.addEventListener("offline", interrupt);
    return () => window.removeEventListener("offline", interrupt);
  }, [offline]);

  function canSend() {
    return !offline && navigator.onLine !== false;
  }

  function startCheck() {
    const started = interruptions.current;
    return () => started === interruptions.current && canSend();
  }

  return { offline, canSend, startCheck };
}
