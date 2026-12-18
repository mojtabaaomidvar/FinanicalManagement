import { createContext, type CSSProperties, type HTMLAttributes } from "react";
import { sectionThemeVars, type SectionTheme } from "./sectionThemes";

export type ModuleTone = "emerald" | "indigo" | "amber" | "rose" | "violet" | "teal" | "sky" | "lime" | "copper";

// React context carries the page's visual identity through nested body portals.
export const ModuleToneContext = createContext<ModuleTone | undefined>(undefined);
export const SectionThemeContext = createContext<SectionTheme | null>(null);

export function ModuleTheme({ tone, sectionTheme, sectionId, style, children, ...props }: HTMLAttributes<HTMLDivElement> & {
  tone: ModuleTone;
  sectionTheme?: SectionTheme;
  sectionId?: string;
}) {
  const mergedStyle = sectionTheme ? { ...style, ...sectionThemeVars(sectionTheme) } as CSSProperties : style;
  return <SectionThemeContext.Provider value={sectionTheme ?? null}>
    <ModuleToneContext.Provider value={sectionTheme?.tone ?? tone}>
      <div {...props} style={mergedStyle} data-module-tone={sectionTheme?.tone ?? tone} data-section-theme={sectionId}>
        {children}
      </div>
    </ModuleToneContext.Provider>
  </SectionThemeContext.Provider>;
}
