import { useEffect, useState } from "react";
import "./CourtyardLoader.css";

const folds = ["top", "right", "bottom", "left"];

type MarkProps = { size?: number; x?: number; y?: number; "aria-label"?: string };

export function CourtyardMark({ size, x, y, "aria-label": label }: MarkProps = {}) {
  return <svg className="courtyard-mark" data-motion="orbit" viewBox="0 0 100 100"
    width={size} height={size} x={x} y={y} role={label ? "img" : undefined}
    aria-label={label} aria-hidden={label ? undefined : true} focusable="false">
    <g className="courtyard-frame">
      {folds.map((side, index) => <g key={side} transform={`rotate(${index * 90} 50 50)`}>
        <path className="courtyard-fold" fill={`var(--fold-${side})`} d="M24 23L38 9Q50 -3 62 9L75 22L75 43L58 26Q55 23 49 23Z" />
      </g>)}
    </g>
    <g className="courtyard-face" fill="currentColor">
      <circle cx="40" cy="46" r="4.5" />
      <circle className="courtyard-eye" cx="60" cy="46" r="4.5" fill="#f59c42" />
      <path d="M41 57Q50 65 59 57" stroke="currentColor" strokeWidth="4.6" strokeLinecap="round" fill="none" />
    </g>
  </svg>;
}

export function CourtyardLoader({ loading }: { loading: boolean }) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!loading && !visible) return;
    const timer = window.setTimeout(() => setVisible(loading), loading ? 300 : 120);
    return () => window.clearTimeout(timer);
  }, [loading, visible]);

  if (!visible) return null;
  return <span aria-hidden="true" className="courtyard-loader" data-state={loading ? "loading" : "done"}>
    <CourtyardMark />
  </span>;
}
