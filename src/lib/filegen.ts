import ExcelJS from "exceljs";
import PptxGenJS from "pptxgenjs";

// ---- the real-file factories ----
// The brain writes structured SPECS (it cannot emit binary), the server builds
// the actual .xlsx / .pptx bytes deterministically. Works identically on the
// mirror (Node dev server) and on Vercel — both are pure JS.

export type XlsxSheet = { name?: string; headers?: string[]; rows?: unknown[][] };
export type PptxSlide = { title?: string; bullets?: string[]; notes?: string };
export type XlsxSpec = { sheets: XlsxSheet[] };
export type PptxSpec = { title?: string; subtitle?: string; accent?: string; slides: PptxSlide[] };

const ACCENT_DEFAULT = "2563EB";

// one spreadsheet cell: numbers stay numbers, "=SUM(...)" strings become live
// formulas, {formula:"SUM(...)"} objects too, everything else lands as text
function cellOf(v: unknown): ExcelJS.CellValue {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim().startsWith("=")) return { formula: v.trim().slice(1) };
  if (v && typeof v === "object") {
    const f = (v as { formula?: unknown }).formula;
    if (typeof f === "string" && f.trim()) return { formula: f.trim().replace(/^=/, "") };
    if (v instanceof Date) return v;
    return String((v as { text?: unknown }).text ?? "").slice(0, 500);
  }
  return String(v ?? "").slice(0, 500);
}

export async function buildXlsx(spec: XlsxSpec): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "XR-Code";
  wb.created = new Date();
  const sheets = (spec.sheets || []).slice(0, 8);
  if (!sheets.length) throw new Error("no sheets in spec");

  for (const [i, sh] of sheets.entries()) {
    const ws = wb.addWorksheet((sh.name || `Sheet${i + 1}`).replace(/[\\/*?:[\]]/g, "").slice(0, 31) || `Sheet${i + 1}`);
    const headers = (sh.headers || []).slice(0, 64);
    const rows = (sh.rows || []).slice(0, 4000);

    if (headers.length) {
      const hr = ws.addRow(headers);
      hr.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 11 };
      hr.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1F3B73" } };
      hr.alignment = { vertical: "middle" };
      hr.height = 20;
      ws.views = [{ state: "frozen", ySplit: 1 } as ExcelJS.WorksheetView];
      ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: headers.length } };
    }

    for (const r of rows) {
      const row = Array.isArray(r) ? r : [r];
      const added = ws.addRow(row.slice(0, 64).map(cellOf));
      // money-ish number formats: integers get thousands separators, floats get 2 decimals
      added.eachCell((cell, col) => {
        if (typeof cell.value === "number") cell.numFmt = Number.isInteger(cell.value) ? "#,##0" : "#,##0.00";
        if (cell.value && typeof cell.value === "object" && "formula" in (cell.value as object)) cell.numFmt = "#,##0.00";
        void col;
      });
    }

    // auto column widths from the longest visible value (clamped)
    for (let c = 1; c <= Math.max(headers.length, ...rows.map(r => (Array.isArray(r) ? r.length : 1)), 1); c++) {
      let w = headers[c - 1] ? headers[c - 1].length : 8;
      for (const r of rows.slice(0, 300)) {
        const v = Array.isArray(r) ? r[c - 1] : undefined;
        if (v != null) w = Math.max(w, String(typeof v === "object" ? "" : v).length);
      }
      ws.getColumn(c).width = Math.min(42, Math.max(9, w + 2));
    }
  }

  const ab = await wb.xlsx.writeBuffer();
  return Buffer.from(ab as ArrayBuffer);
}

export async function buildPptx(spec: PptxSpec): Promise<Buffer> {
  const p = new PptxGenJS();
  p.layout = "LAYOUT_16x9";
  p.author = "XR-Code";
  p.title = (spec.title || "Presentation").slice(0, 120);
  const accent = spec.accent && /^[0-9A-Fa-f]{6}$/.test(spec.accent) ? spec.accent.toUpperCase() : ACCENT_DEFAULT;
  const slides = (spec.slides || []).slice(0, 30);
  if (!slides.length) throw new Error("no slides in spec");

  // title slide — accent bar, big title, subtitle
  const t = p.addSlide();
  t.background = { color: "FFFFFF" };
  t.addShape(p.ShapeType.rect, { x: 0, y: 0, w: "100%", h: 0.14, fill: { color: accent } });
  t.addText(spec.title || "Presentation", {
    x: 0.7, y: 2.0, w: 8.6, h: 1.4, fontSize: 36, bold: true, color: "1A1A2E", fontFace: "Calibri",
  });
  if (spec.subtitle) {
    t.addText(spec.subtitle.slice(0, 160), {
      x: 0.7, y: 3.5, w: 8.6, h: 0.9, fontSize: 18, color: "666666", fontFace: "Calibri",
    });
  }
  t.addShape(p.ShapeType.rect, { x: 0.7, y: 3.35, w: 1.6, h: 0.06, fill: { color: accent } });

  for (const [i, s] of slides.entries()) {
    const sl = p.addSlide();
    sl.background = { color: "FFFFFF" };
    sl.addShape(p.ShapeType.rect, { x: 0, y: 0, w: "100%", h: 0.08, fill: { color: accent } });
    if (s.title) {
      sl.addText(s.title.slice(0, 120), {
        x: 0.6, y: 0.45, w: 8.8, h: 0.85, fontSize: 26, bold: true, color: "1A1A2E", fontFace: "Calibri",
      });
      sl.addShape(p.ShapeType.rect, { x: 0.62, y: 1.28, w: 1.1, h: 0.05, fill: { color: accent } });
    }
    const bullets = (s.bullets || []).slice(0, 8);
    if (bullets.length) {
      sl.addText(
        bullets.map((b) => ({ text: b.slice(0, 300), options: { bullet: true, breakLine: true, paraSpaceAfter: 8 } })),
        { x: 0.85, y: 1.55, w: 8.4, h: 4.2, fontSize: 17, color: "333333", fontFace: "Calibri", valign: "top" },
      );
    } else if (!s.title) {
      sl.addText(`Slide ${i + 1}`, { x: 0.6, y: 3.0, w: 8.8, h: 0.8, fontSize: 20, color: "999999" });
    }
    if (s.notes) sl.addNotes(s.notes.slice(0, 600));
    sl.slideNumber = { x: 9.4, y: 5.15, fontSize: 10, color: "999999" };
  }

  return (await p.write({ outputType: "nodebuffer" })) as Buffer;
}
