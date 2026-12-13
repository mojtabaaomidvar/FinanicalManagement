export type CompanionEvent =
  | { type: "assistant.opened" | "assistant.closed" | "assistant.thinking" | "assistant.responding" | "assistant.suggestion_available" | "assistant.error" | "application.background" | "application.foreground" }
  | { type: "user.interaction"; critical: boolean; keyboardOpen: boolean; editing: boolean }
  | { type: "module.changed"; module: string };

/** Visual state only. No conversation text, records, notifications or financial data. */
export function createCompanionEvents() {
  const listeners = new Set<(event: CompanionEvent) => void>();
  const latest = new Map<string, CompanionEvent>();
  return {
    emit(event: CompanionEvent) {
      const key = event.type.startsWith("assistant.") ? "assistant" : event.type.startsWith("application.") ? "application" : event.type;
      latest.set(key, event);
      listeners.forEach(listener => listener(event));
    },
    subscribe(listener: (event: CompanionEvent) => void) {
      latest.forEach(event => listener(event));
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}
export type CompanionEvents = ReturnType<typeof createCompanionEvents>;

export function companionModule(route: string): string {
  if (["transactions", "accounts", "budgets", "bills", "reports", "market", "goals"].includes(route)) return "finance";
  if (["meals"].includes(route)) return "cooking";
  if (route === "equipment") return "repairs";
  if (route === "tasks") return "cleaning";
  if (["calendar", "activities", "children", "pets"].includes(route)) return "family";
  if (["shopping", "inventory"].includes(route)) return "inventory";
  return route === "vehicles" ? "vehicles" : "home";
}

/** Host-only appearance policy; authored activity outfit bindings remain untouched. */
export function outfitForHostModule(module: string): string {
  return ({
    home: "plain", family: "plain", finance: "studying", cooking: "cooking",
    cleaning: "cleaning", inventory: "shopping", vehicles: "repairs", repairs: "repairs",
  } as Record<string, string>)[module] ?? "plain";
}
