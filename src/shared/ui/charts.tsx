/* نمودارهای Canvas — حلقه‌ای، ستونی، خطی (React، پشتیبانی Retina) */

import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { addMoney, compareMoney, legacyIntegerMoney, moneyRatio } from "@/shared/lib/money";
import { toFa } from "@/shared/lib/digits";
import "./charts.css";

// Numeric values are legacy integer chart contracts, not account/transaction amounts.
const exactValue = (value: string | number) => typeof value === "string" ? value : legacyIntegerMoney(value);
const maximum = (values: (string | number)[]) => values.reduce<string>((max, value) => compareMoney(exactValue(value), max) > 0 ? exactValue(value) : max, "1");

const PALETTE = [
  "--c1",
  "--c2",
  "--c3",
  "--c4",
  "--c5",
  "--c6",
  "--c7",
  "--c8",
];

function cssVar(name: string): string {
  return getComputedStyle(document.documentElement)
    .getPropertyValue(name)
    .trim();
}

export interface ThemeColors {
  text: string;
  text3: string;
  grid: string;
  income: string;
  expense: string;
  palette: string[];
}

export function themeColors(): ThemeColors {
  return {
    text: cssVar("--text-2"),
    text3: cssVar("--text-3"),
    grid: cssVar("--border"),
    income: cssVar("--income"),
    expense: cssVar("--expense"),
    palette: PALETTE.map(cssVar),
  };
}

const useBrowserLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

function setup(canvas: HTMLCanvasElement, w: number, h: number) {
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.max(1, Math.round(w * dpr));
  canvas.height = Math.max(1, Math.round(h * dpr));
  const ctx = canvas.getContext("2d");
  if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return ctx;
}

/* نمودارهای صفحهٔ نگه‌داشته‌شده نیز پس از تغییر تم دوباره رنگ می‌گیرند. */
export function useChartColors(): ThemeColors {
  const [, refresh] = useState(0);
  useEffect(() => {
    const observer = new MutationObserver(() => refresh(revision => revision + 1));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => observer.disconnect();
  }, []);
  return themeColors();
}

/* Only the drawing viewport changes; values and all exact-money ratios stay intact. */
function useChartWidth(ref: RefObject<HTMLCanvasElement>, requested: number) {
  const [width, setWidth] = useState(requested);
  useBrowserLayoutEffect(() => {
    const parent = ref.current?.parentElement;
    if (!parent) return;
    const update = () => {
      const available = parent.clientWidth;
      if (available > 0) setWidth(Math.max(1, Math.min(requested, available)));
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(parent);
    return () => observer.disconnect();
  }, [ref, requested]);
  return width;
}

const chartFont = () => `${cssVar("--chart-font-size") || "12px"} ${cssVar("--font-sans") || "Vazirmatn, sans-serif"}`;

/* معادل متنی از همان دادهٔ رسم‌شده، بدون گردکردن یا تبدیل دوبارهٔ مبلغ. */
type ChartAccessibility = { "aria-label": string; unitLabel: string };

function ChartDescription({ id, unitLabel, children }: { id: string; unitLabel: string; children: ReactNode }) {
  return <div id={id} className="chart-description">
    <p>{unitLabel}</p>
    {children}
  </div>;
}

export interface DonutSlice {
  label: string;
  value: string | number;
  color: string;
}

export function DonutChart({
  data,
  size = 260,
  "aria-label": ariaLabel,
  unitLabel,
}: {
  data: DonutSlice[];
  size?: number;
} & ChartAccessibility) {
  const ref = useRef<HTMLCanvasElement>(null);
  const descriptionId = useId();

  useBrowserLayoutEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = setup(canvas, size, size);
    if (!ctx) return;

    const cx = size / 2,
      cy = size / 2;
    const R = size * 0.385,
      r = size * 0.26;
    const total = addMoney(...data.map(d => exactValue(d.value)));

    ctx.clearRect(0, 0, size, size);

    if (compareMoney(total, "0") === 0) {
      ctx.beginPath();
      ctx.arc(cx, cy, (R + r) / 2, 0, Math.PI * 2);
      ctx.lineWidth = R - r;
      ctx.strokeStyle = cssVar("--card-2");
      ctx.stroke();
      return;
    }

    let angle = -Math.PI / 2;
    const gap = data.length > 1 ? 0.035 : 0;
    for (const d of data) {
      const slice = moneyRatio(exactValue(d.value), total) * Math.PI * 2;
      if (slice <= 0) continue;
      ctx.beginPath();
      ctx.arc(cx, cy, (R + r) / 2, angle + gap / 2, angle + slice - gap / 2);
      ctx.lineWidth = R - r;
      ctx.lineCap = "round";
      ctx.strokeStyle = d.color;
      ctx.stroke();
      angle += slice;
    }
  }, [data, size]);

  return <>
    <canvas ref={ref} role="img" aria-label={ariaLabel} aria-describedby={descriptionId}
      style={{ display: "block", width: `min(100%, ${size}px)`, maxWidth: "100%", height: "auto", aspectRatio: "1 / 1" }} />
    <ChartDescription id={descriptionId} unitLabel={unitLabel}>
      {data.length ? <ul>{data.map((slice, index) => <li key={index}>
        {slice.label}: {toFa(exactValue(slice.value))}
      </li>)}</ul> : <p>داده‌ای برای نمایش نیست</p>}
    </ChartDescription>
  </>;
}

export interface BarDatum {
  label: string;
  fullLabel?: string;
  value: string | number;
}

export function BarChart({
  data,
  width: requestedWidth = 340,
  height = 220,
  "aria-label": ariaLabel,
  unitLabel,
}: {
  data: BarDatum[];
  width?: number;
  height?: number;
} & ChartAccessibility) {
  const ref = useRef<HTMLCanvasElement>(null);
  const descriptionId = useId();
  const width = useChartWidth(ref, requestedWidth);
  const C = useChartColors();

  useBrowserLayoutEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = setup(canvas, width, height);
    if (!ctx) return;
    const padT = 16,
      padB = 26,
      padL = 8,
      padR = 8;
    const plotW = width - padL - padR;
    const plotH = height - padT - padB;

    ctx.clearRect(0, 0, width, height);

    const max = maximum(data.map(d => d.value));
    const n = data.length;
    const slot = plotW / Math.max(n, 1);
    const barW = Math.min(slot * 0.55, 26);

    ctx.strokeStyle = C.grid;
    ctx.lineWidth = 1;
    for (let i = 0; i <= 3; i++) {
      const y = padT + (plotH / 3) * i;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(width - padR, y);
      ctx.stroke();
    }

    data.forEach((d, i) => {
      const x = padL + slot * i + (slot - barW) / 2;
      const h = moneyRatio(exactValue(d.value), max) * plotH;
      const y = padT + plotH - h;

      const grad = ctx.createLinearGradient(0, y, 0, y + h);
      grad.addColorStop(0, C.income);
      grad.addColorStop(1, C.income + "55");

      ctx.beginPath();
      const rad = Math.min(barW / 2, 5);
      ctx.roundRect(x, y, barW, Math.max(h, 2), [rad, rad, 0, 0]);
      ctx.fillStyle = grad;
      ctx.fill();
    });

    ctx.fillStyle = C.text3;
    ctx.font = chartFont();
    ctx.textAlign = "center";
    const step = Math.ceil(n / 8);
    data.forEach((d, i) => {
      if (i % step === 0) {
        ctx.fillText(d.label, padL + slot * i + slot / 2, height - 8);
      }
    });
  }, [data, width, height, C.grid, C.income, C.text3]);

  return <>
    <canvas ref={ref} role="img" aria-label={ariaLabel} aria-describedby={descriptionId}
      style={{ display: "block", width: "100%", height }} />
    <ChartDescription id={descriptionId} unitLabel={unitLabel}>
      {data.length ? <ul>{data.map((item, index) => <li key={index}>
        {item.fullLabel ?? item.label}: {toFa(exactValue(item.value))}
      </li>)}</ul> : <p>داده‌ای برای نمایش نیست</p>}
    </ChartDescription>
  </>;
}

export interface LineSeries {
  values: (string | number)[];
  color: string;
  kind: "income" | "expense";
}

export function LineChart({
  labels,
  series,
  width: requestedWidth = 340,
  height = 220,
  "aria-label": ariaLabel,
  unitLabel,
}: {
  labels: string[];
  series: LineSeries[];
  width?: number;
  height?: number;
} & ChartAccessibility) {
  const ref = useRef<HTMLCanvasElement>(null);
  const descriptionId = useId();
  const width = useChartWidth(ref, requestedWidth);
  const C = useChartColors();

  useBrowserLayoutEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = setup(canvas, width, height);
    if (!ctx) return;
    const padT = 16,
      padB = 26,
      padL = 10,
      padR = 10;
    const plotW = width - padL - padR;
    const plotH = height - padT - padB;

    ctx.clearRect(0, 0, width, height);

    const all = series.flatMap((s) => s.values);
    const max = maximum(all);

    ctx.strokeStyle = C.grid;
    ctx.lineWidth = 1;
    for (let i = 0; i <= 3; i++) {
      const y = padT + (plotH / 3) * i;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(width - padR, y);
      ctx.stroke();
    }

    const n = labels.length;
    const xAt = (i: number) => padL + (plotW / Math.max(n - 1, 1)) * i;
    const yAt = (v: string | number) => padT + plotH - moneyRatio(exactValue(v), max) * plotH;

    const exp = series.find((s) => s.kind === "expense");
    if (exp && exp.values.some((v) => compareMoney(exactValue(v), "0") > 0)) {
      ctx.beginPath();
      exp.values.forEach((v, i) => {
        const x = xAt(i),
          y = yAt(v);
        i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
      });
      ctx.lineTo(xAt(n - 1), padT + plotH);
      ctx.lineTo(xAt(0), padT + plotH);
      ctx.closePath();
      const grad = ctx.createLinearGradient(0, padT, 0, padT + plotH);
      grad.addColorStop(0, C.expense + "30");
      grad.addColorStop(1, C.expense + "00");
      ctx.fillStyle = grad;
      ctx.fill();
    }

    for (const s of series) {
      ctx.beginPath();
      s.values.forEach((v, i) => {
        const x = xAt(i),
          y = yAt(v);
        i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
      });
      ctx.strokeStyle = s.color;
      ctx.lineWidth = 2.5;
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      ctx.stroke();

      s.values.forEach((v, i) => {
        if (compareMoney(exactValue(v), "0") <= 0) return;
        ctx.beginPath();
        ctx.arc(xAt(i), yAt(v), 3.5, 0, Math.PI * 2);
        ctx.fillStyle = cssVar("--card");
        ctx.fill();
        ctx.strokeStyle = s.color;
        ctx.lineWidth = 2;
        ctx.stroke();
      });
    }

    ctx.fillStyle = C.text3;
    ctx.font = chartFont();
    ctx.textAlign = "center";
    labels.forEach((lb, i) => ctx.fillText(lb, xAt(i), height - 8));
  }, [labels, series, width, height, C.grid, C.expense, C.text3]);

  return <>
    <canvas ref={ref} role="img" aria-label={ariaLabel} aria-describedby={descriptionId}
      style={{ display: "block", width: "100%", height }} />
    <ChartDescription id={descriptionId} unitLabel={unitLabel}>
      {labels.length && series.length ? <ul>{labels.map((label, index) => <li key={index}>
        {label}
        <ul>{series.map((item, seriesIndex) => <li key={seriesIndex}>
          <span>{item.kind === "income" ? "درآمد" : "هزینه"}</span>: {item.values[index] === undefined ? "—" : toFa(exactValue(item.values[index]))}
        </li>)}</ul>
      </li>)}</ul> : <p>داده‌ای برای نمایش نیست</p>}
    </ChartDescription>
  </>;
}
