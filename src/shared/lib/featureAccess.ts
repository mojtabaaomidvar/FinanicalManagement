import { isAppError } from "./appError";

/** Only the server's explicit disabled response is an intentional omission.
 * Other 503s, permissions, read-only writes and network errors remain failures. */
export function isFeatureDisabled(error: unknown): boolean {
  return isAppError(error) && error.status === 503 && error.serverCode === "FEATURE_DISABLED";
}

export type ModuleRead<T> = { status: "ready"; value: T }
  | { status: "disabled" }
  | { status: "error"; error: unknown };

export async function readModule<T>(load: () => Promise<T>): Promise<ModuleRead<T>> {
  try { return { status: "ready", value: await load() }; }
  catch (error) { return isFeatureDisabled(error) ? { status: "disabled" } : { status: "error", error }; }
}
