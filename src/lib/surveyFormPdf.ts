// The PDF of a FormSheet: the same table on landscape A4. A survey has more columns than a page is wide, so the columns continue on following
// pages; every page repeats "No." and the Scholar ID and Name (otherwise the Email Address or Timestamp), so a row can be followed across pages.
import { jsPDF } from "jspdf";
import { cellText, type FormSheet } from "./surveyForm";

/** The PDF's built-in font has Western European letters only (ñ is fine): other punctuation is written plainly. */
export const pdfSafe = (s: string): string => s
  .replace(/[‘’‚′]/g, "'").replace(/[“”„″]/g, '"')
  .replace(/[–—−]/g, "-").replace(/…/g, "...").replace(/•/g, "*").replace(/[   ]/g, " ")
  .replace(/[^\n\r\t\x20-\x7E\xA1-\xFF]/g, "?");

const MARGIN = 8, FONT = 7, LINE = 3, PAD = 1.2, HEADER_LINES = 10, CELL_LINES = 8;

/** Column widths in mm: short scale columns narrow, long questions and written answers wider. */
export function pdfWidths(sheet: FormSheet): number[] {
  return sheet.headers.map((header, c) => {
    if (header === "Scholar ID") return 24;
    if (header === "Scholar Name") return 40;
    if (header === "Timestamp") return 26;
    if (header === "Email Address") return 42;
    const longest = sheet.rows.reduce((max, row) => Math.max(max, cellText(row[c]).length), 0);
    const numbers = sheet.rows.every(row => row[c] === null || typeof row[c] === "number");
    if (numbers) return header.length <= 8 ? 12 : header.length <= 40 ? 18 : 24;
    return longest > 60 ? 55 : longest > 20 || header.length > 40 ? 36 : 24;
  });
}

/** Which columns go on which page: the repeated column(s) plus as many others as fit, kept in the spreadsheet's order. */
export function pdfPages(widths: number[], repeated: number[], usable: number): number[][] {
  const fixed = repeated.reduce((s, c) => s + widths[c], 0);
  const groups: number[][] = [];
  let group: number[] = [], used = fixed;
  widths.forEach((w, c) => {
    if (repeated.includes(c)) return;
    if (group.length > 0 && used + w > usable) { groups.push([...repeated, ...group]); group = []; used = fixed; }
    group.push(c); used += w;
  });
  if (group.length > 0 || groups.length === 0) groups.push([...repeated, ...group]);
  return groups.map(g => [...g].sort((a, b) => a - b));
}

/** The columns printed again on every page. */
export function pdfRepeated(headers: string[]): number[] {
  const who = [headers.indexOf("Scholar ID"), headers.indexOf("Scholar Name")].filter(i => i >= 0);
  if (who.length) return who;
  const email = headers.indexOf("Email Address");
  return [email >= 0 ? email : 0];
}

export function buildFormPdf(sheet: FormSheet, exportedAt = new Date()): jsPDF {
  const pdf = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  const pageWidth = pdf.internal.pageSize.getWidth(), pageHeight = pdf.internal.pageSize.getHeight();
  const widths = pdfWidths(sheet);
  const NO = 9;
  const usable = pageWidth - MARGIN * 2 - NO;
  const groups = pdfPages(widths, pdfRepeated(sheet.headers), usable);
  const lines = (text: string, width: number, max: number): string[] => {
    const all = pdf.splitTextToSize(pdfSafe(text), width - PAD * 2) as string[];
    return all.length > max ? [...all.slice(0, max - 1), `${all[max - 1].slice(0, -3)}...`] : all;
  };

  let first = true;
  groups.forEach((group, g) => {
    const columns = group.map(c => ({ c, width: widths[c] }));
    const tableWidth = NO + columns.reduce((s, col) => s + col.width, 0);
    const startPage = () => {
      if (!first) pdf.addPage();
      first = false;
      pdf.setFont("helvetica", "bold").setFontSize(10).setTextColor(6, 36, 68);
      pdf.text(lines(sheet.title, pageWidth - MARGIN * 2, 1)[0] ?? "", MARGIN, MARGIN + 3);
      pdf.setFont("helvetica", "normal").setFontSize(7).setTextColor(100, 116, 139);
      pdf.text(`${sheet.rows.length} response${sheet.rows.length === 1 ? "" : "s"} · exported ${exportedAt.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}${groups.length > 1 ? ` · columns part ${g + 1} of ${groups.length}` : ""}`, MARGIN, MARGIN + 7);
      // header row
      pdf.setFont("helvetica", "bold").setFontSize(FONT);
      const heads = columns.map(col => lines(sheet.headers[col.c], col.width, HEADER_LINES));
      const height = Math.max(1, ...heads.map(h => h.length)) * LINE + PAD * 2;
      const top = MARGIN + 10;
      pdf.setFillColor(91, 63, 134).rect(MARGIN, top, tableWidth, height, "F");
      pdf.setTextColor(255, 255, 255);
      pdf.text("No.", MARGIN + PAD, top + PAD + 2.2);
      let x = MARGIN + NO;
      columns.forEach((col, i) => { pdf.text(heads[i], x + PAD, top + PAD + 2.2); x += col.width; });
      pdf.setFont("helvetica", "normal").setTextColor(20, 20, 20);
      return top + height;
    };

    let y = startPage();
    sheet.rows.forEach((row, r) => {
      pdf.setFont("helvetica", "normal").setFontSize(FONT);
      const cells = columns.map(col => lines(cellText(row[col.c]), col.width, CELL_LINES));
      const height = Math.max(1, ...cells.map(c => c.length)) * LINE + PAD * 2;
      if (y + height > pageHeight - MARGIN) { y = startPage(); pdf.setFontSize(FONT); }
      if (r % 2 === 1) pdf.setFillColor(248, 249, 250).rect(MARGIN, y, tableWidth, height, "F");
      pdf.text(String(r + 1), MARGIN + PAD, y + PAD + 2.2);
      let x = MARGIN + NO;
      columns.forEach((col, i) => { pdf.text(cells[i], x + PAD, y + PAD + 2.2); x += col.width; });
      pdf.setDrawColor(91, 63, 134).setLineWidth(0.1).line(MARGIN, y + height, MARGIN + tableWidth, y + height);
      y += height;
    });
  });

  const total = pdf.getNumberOfPages();
  for (let p = 1; p <= total; p++) {
    pdf.setPage(p);
    pdf.setFont("helvetica", "normal").setFontSize(7).setTextColor(148, 163, 184);
    pdf.text(`Page ${p} of ${total}`, pageWidth - MARGIN, pageHeight - 3, { align: "right" });
  }
  return pdf;
}
