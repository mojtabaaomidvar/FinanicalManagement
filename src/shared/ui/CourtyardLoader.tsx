import { useEffect, useState } from "react";
import "./CourtyardLoader.css";

const colors = ["#006459", "#20a58b", "#07483f", "#078475"];

export function CourtyardMark() {
  return <svg className="courtyard-mark" data-motion="orbit" viewBox="0 0 100 100" aria-hidden="true" focusable="false">
    <g className="courtyard-frame">
      <path fill="#fffaf0" stroke="#fffaf0" strokeWidth="4" d="M9 38 38 9Q50 -3 62 9L91 38Q103 50 91 62L62 91Q50 103 38 91L9 62Q-3 50 9 38Z" />
      {colors.map((fill, index) => <g key={fill} transform={`rotate(${index * 90} 50 50)`}>
        <path className="courtyard-fold" fill={fill} stroke="#fffaf0" strokeWidth="1" d="M24 23L38 9Q50 -3 62 9L75 22L75 43L58 26Q55 23 49 23Z" />
      </g>)}
    </g>
    <g className="courtyard-face" fill="#075954">
      <circle cx="40" cy="46" r="4.5" />
      <circle className="courtyard-eye" cx="60" cy="46" r="4.5" fill="#f59c42" />
      <path d="M41 57Q50 65 59 57" stroke="#075954" strokeWidth="4.6" strokeLinecap="round" fill="none" />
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
