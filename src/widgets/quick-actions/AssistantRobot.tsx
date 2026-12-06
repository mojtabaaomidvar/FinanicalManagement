import { useId } from "react";

/** A small sculpted mascot; only its artwork moves, never the button. */
export function AssistantRobot() {
  const id = `robot${useId().replace(/:/g, "")}`;
  return <svg className="navigation-robot" viewBox="0 0 64 64" fill="none" aria-hidden="true" focusable="false">
    <defs>
      <radialGradient id={`${id}-pearl`} cx=".28" cy=".16" r=".92">
        <stop stopColor="var(--palette-amethyst-6)" />
        <stop offset=".48" stopColor="var(--palette-amethyst-5)" />
        <stop offset="1" stopColor="var(--palette-amethyst-3)" />
      </radialGradient>
      <linearGradient id={`${id}-shell`} x1="16" y1="32" x2="43" y2="56" gradientUnits="userSpaceOnUse">
        <stop stopColor="var(--palette-amethyst-5)" />
        <stop offset=".5" stopColor="var(--palette-amethyst-3)" />
        <stop offset="1" stopColor="var(--palette-amethyst-1)" />
      </linearGradient>
      <linearGradient id={`${id}-screen`} x1="22" y1="18" x2="43" y2="35" gradientUnits="userSpaceOnUse">
        <stop stopColor="var(--palette-amethyst-2)" />
        <stop offset="1" stopColor="var(--palette-amethyst-1)" />
      </linearGradient>
    </defs>
    <ellipse cx="32" cy="59" rx="18" ry="3" fill="var(--palette-amethyst-1)" opacity=".24" />
    <g className="navigation-robot-walk">
      <g className="navigation-robot-leg navigation-robot-leg-left">
        <rect x="22" y="49" width="7" height="9" rx="3.5" fill={`url(#${id}-shell)`} />
        <ellipse cx="24" cy="56.5" rx="6" ry="3" fill={`url(#${id}-pearl)`} />
      </g>
      <g className="navigation-robot-leg navigation-robot-leg-right">
        <rect x="35" y="49" width="7" height="9" rx="3.5" fill={`url(#${id}-shell)`} />
        <ellipse cx="40" cy="56.5" rx="6" ry="3" fill={`url(#${id}-pearl)`} />
      </g>
      <g className="navigation-robot-sculpture">
        <rect x="11" y="37" width="8" height="13" rx="4" transform="rotate(15 15 43)" fill={`url(#${id}-pearl)`} />
        <rect x="45" y="37" width="8" height="13" rx="4" transform="rotate(-15 49 43)" fill={`url(#${id}-pearl)`} />
        <rect x="20" y="35" width="24" height="18" rx="9" fill={`url(#${id}-shell)`} />
        <path d="M25 39c3-2 11-2 14 0" stroke="var(--palette-amethyst-6)" strokeWidth="2" strokeLinecap="round" opacity=".7" />
        <circle cx="32" cy="46" r="3" fill="var(--palette-amethyst-5)" />
        <path d="M31 10V6" stroke="var(--palette-amethyst-5)" strokeWidth="3" strokeLinecap="round" />
        <circle cx="31" cy="5" r="3" fill="var(--palette-teal-5)" />
        <rect x="8" y="21" width="7" height="11" rx="3.5" fill={`url(#${id}-shell)`} />
        <rect x="49" y="21" width="7" height="11" rx="3.5" fill={`url(#${id}-shell)`} />
        <rect x="12" y="10" width="40" height="29" rx="13" fill={`url(#${id}-pearl)`} />
        <path d="M19 17c4-4 13-5 19-3" stroke="var(--palette-amethyst-6)" strokeWidth="2.5" strokeLinecap="round" opacity=".9" />
        <rect x="17" y="18" width="30" height="16" rx="7" fill={`url(#${id}-screen)`} />
        <path d="M21 21h10" stroke="var(--palette-amethyst-5)" strokeWidth="1.5" strokeLinecap="round" opacity=".35" />
        <g className="navigation-robot-eyes" fill="var(--palette-teal-5)">
          <rect x="23" y="23" width="5" height="6" rx="2.5" />
          <rect x="36" y="23" width="5" height="6" rx="2.5" />
        </g>
        <path d="M30 30q2 2 4 0" stroke="var(--palette-amethyst-5)" strokeWidth="1.5" strokeLinecap="round" />
      </g>
    </g>
  </svg>;
}
