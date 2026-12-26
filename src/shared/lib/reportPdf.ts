import { jsPDF } from "jspdf";
import type { ExcelSheet } from "./xlsx";

// Use browser shaping for Persian and mixed RTL/LTR values. Keep just one raster page live.
export function wrapCell(text: string, width: number, measure: (line: string) => number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split(/\r\n?|\n/)) {
    let line = "";
    for (const word of paragraph.split(/(\s+)/)) {
      if (line && measure(line + word) > width) { lines.push(line); line = ""; }
      if (measure(word) <= width) { line += word; continue; }
      for (const ch of word) {
        if (line && measure(line + ch) > width) { lines.push(line); line = ""; }
        line += ch;
      }
    }
    lines.push(line);
  }
  return lines;
}

export async function reportPdf(sheets: ExcelSheet[], signal: AbortSignal): Promise<Blob> {
  await document.fonts.ready;
  const pdf = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
  const canvas = document.createElement("canvas");
  const width = canvas.width = 1684, height = canvas.height = 1190;
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) throw new Error("canvas");
  const ctx = context;
  const line = 29, pad = 40, bottom = height - 56;
  const measure = (s: string) => ctx.measureText(s).width;
  let page = 0;
  async function flush() {
    signal.throwIfAborted();
    if (page++) pdf.addPage("a4", "landscape");
    pdf.addImage(canvas.toDataURL("image/jpeg", 0.91), "JPEG", 0, 0, width / 2, height / 2);
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  ctx.direction = "rtl"; ctx.textAlign = "right"; ctx.textBaseline = "middle";
  for (const sheet of sheets) {
    const col = (width - 2 * pad) / sheet.columns.length;
    let y = 0;
    const cells = (values: unknown[]) => values.map(value => wrapCell(String(value ?? "—"), col - 20, measure));
    function draw(rows: string[][], offset: number, count: number, fill: string, color: string) {
      const h = count * line + 16;
      ctx.fillStyle = fill; ctx.fillRect(pad, y, width - 2 * pad, h);
      ctx.fillStyle = color;
      rows.forEach((lines, i) => lines.slice(offset, offset + count).forEach((s, j) => {
        ctx.fillText(s, width - pad - 10 - i * col, y + 8 + (j + 0.5) * line, col - 20);
      }));
      y += h;
    }
    function startPage() {
      ctx.fillStyle = "white"; ctx.fillRect(0, 0, width, height);
      ctx.fillStyle = "#153b3b"; ctx.font = "bold 31px Vazirmatn, sans-serif";
      ctx.fillText(sheet.name, width - pad, 51, width - 2 * pad);
      ctx.font = "20px Vazirmatn, sans-serif";
      ctx.fillText((page + 1).toLocaleString("fa-IR"), width - pad, height - 27);
      y = 90;
      const titles = cells(sheet.columns);
      draw(titles, 0, Math.max(...titles.map(c => c.length)), "#164e50", "white");
      if (bottom - y < line + 16) throw new Error("header");
    }
    startPage();
    const available = () => Math.floor((bottom - y - 16) / line);
    const capacity = available();
    for (const [i, values] of sheet.rows.entries()) {
      const rows = cells(values);
      const size = Math.max(1, ...rows.map(c => c.length));
      for (let offset = 0; offset < size;) {
        if (available() < Math.min(capacity, size - offset)) { await flush(); startPage(); }
        const take = Math.min(size - offset, available());
        draw(rows, offset, take, i % 2 ? "#eff5f5" : "#ffffff", "#102730");
        offset += take;
      }
    }
    await flush();
  }
  signal.throwIfAborted();
  return pdf.output("blob");
}
