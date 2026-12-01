/* Card — کارت پایه محتوای اپ */

import type { ReactNode } from "react";
import { SectionHeader, Surface, type SurfaceVariant } from "./Surface";

export function Card(props: {
  title?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  variant?: SurfaceVariant;
  className?: string;
}) {
  return (
    <Surface variant={props.variant} className={`card ${props.className ?? ""}`}>
      {props.title || props.action ? (
        <SectionHeader title={props.title} action={props.action} />
      ) : null}
      {props.children}
    </Surface>
  );
}
