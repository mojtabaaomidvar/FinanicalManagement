import type { HTMLAttributes, ReactNode } from "react";

export type SurfaceVariant = "base" | "soft" | "elevated" | "accent" | "floating" | "interactive" | "neutral";

/** Visual-only primitive: no state, data access or implicit interactions. */
export function Surface({ variant = "soft", className = "", ...props }: HTMLAttributes<HTMLDivElement> & { variant?: SurfaceVariant }) {
  return <div {...props} className={`ds-surface ds-surface--${variant} ${className}`} />;
}

export function SectionHeader({ title, action }: { title?: ReactNode; action?: ReactNode }) {
  return <div className="card-head ds-section-header">{title ? <h3>{title}</h3> : null}{action}</div>;
}

export function StatusBadge({ tone = "neutral", className = "", ...props }: HTMLAttributes<HTMLSpanElement> & {
  tone?: "neutral" | "success" | "info" | "warning" | "danger" | "module";
}) {
  return <span {...props} className={`ds-status ds-status--${tone} ${className}`} />;
}
