import { createContext, type HTMLAttributes } from "react";

export type ModuleTone = "emerald" | "indigo" | "amber" | "rose" | "violet" | "teal" | "sky" | "lime" | "copper";

// React context carries the page's visual identity through nested body portals.
export const ModuleToneContext = createContext<ModuleTone | undefined>(undefined);

export function ModuleTheme({ tone, children, ...props }: HTMLAttributes<HTMLDivElement> & { tone: ModuleTone }) {
  return <ModuleToneContext.Provider value={tone}>
    <div {...props} data-module-tone={tone}>{children}</div>
  </ModuleToneContext.Provider>;
}
