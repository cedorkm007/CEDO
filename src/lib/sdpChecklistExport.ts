// ─────────────────────────────────────────────────────────────
// src/lib/sdpChecklistExport.ts
// SDP Checklist downloads (spreadsheet, Word, PDF): one table of text, built the same way for all three. Plain helpers (no React / Supabase) so tests can run them alone.
// ─────────────────────────────────────────────────────────────
import type { XlsxSheet } from "./xlsxLite";
import { RECONSIDERED_NOTE, SDP_BASE_REQUIRED, type ChecklistNoteRow, type OwedMap } from "./sdpChecklistNote";

export interface ChecklistExportRow extends ChecklistNoteRow { name: string; yearLevel: string }
export interface ChecklistExportContext {
  /** Scholars with an approved SDP reconsideration for the semester. */
  reconsidered: ReadonlySet<string>;
  /** Credits added to the requirement, for the scholars who owe any. */
  owed: OwedMap;
  /** Renewed scholars whose row shows the next semester: scholar ID -> that semester in words. */
  advanced?: ReadonlyMap<string, string>;
  /** false = the Complied / Not complied result is not available (database update missing). */
  hasResult?: boolean;
}

export const CHECKLIST_EXPORT_COLUMNS = ["No.", "Scholar ID", "Scholar name", "Year level", "Institutional", "Community", "Formation", "SDP result", "Remarks"] as const;
/** Relative column widths for Word and PDF, and the character widths of the spreadsheet. */
export const CHECKLIST_EXPORT_WEIGHTS = [0.5, 1.2, 2.6, 0.9, 1.1, 1.1, 1.1, 1.5, 2.2];
const XLSX_WIDTHS = [6, 14, 34, 11, 13, 13, 13, 22, 42];

export function checklistResultText(s: ChecklistNoteRow, hasResult = true): string {
  if (!hasResult) return "";
  if (!s.applicable) return "Not required (Summer)";
  return s.complied ? "Complied" : "Not complied";
}

/** One row of text per scholar, in the order given (the order on screen). Credits are written "earned/needed". */
export function checklistExportRows(rows: ChecklistExportRow[], ctx: ChecklistExportContext): string[][] {
  return rows.map((s, i) => {
    const o = ctx.owed.get(s.scholarIdNumber);
    const remarks = [
      ctx.reconsidered.has(s.scholarIdNumber) ? RECONSIDERED_NOTE : "",
      ctx.advanced?.has(s.scholarIdNumber) ? `Renewed, showing ${ctx.advanced.get(s.scholarIdNumber)}` : "",
    ].filter(Boolean).join("; ");
    return [
      String(i + 1), s.scholarIdNumber, s.name, s.yearLevel,
      `${s.communityService}/${SDP_BASE_REQUIRED + (o?.communityService ?? 0)}`,
      `${s.communityVolunteerism}/${SDP_BASE_REQUIRED + (o?.communityVolunteerism ?? 0)}`,
      `${s.formationProgram}/${SDP_BASE_REQUIRED + (o?.formationProgram ?? 0)}`,
      checklistResultText(s, ctx.hasResult !== false), remarks,
    ];
  });
}

export const CHECKLIST_FILTER_NAMES: Record<string, string> = { all: "All", complied: "Complied", not_complied: "Not complied", reconsidered: "Reconsideration approved", not_complied_renewed: "Not complied, renewed", not_complied_unrenewed: "Not complied, not renewed" };

/** The line under the title that says what the file contains. */
export function checklistFilterSummary(f: { semester: string; filter: string; yearLevel: string; search: string; renewalSemester?: string }): string {
  // "renewed" and "not renewed" mean nothing without saying for which semester
  const forRenewal = f.renewalSemester && f.filter.endsWith("renewed") ? ` for ${f.renewalSemester}` : "";
  return [`Semester: ${f.semester}`, `SDP result: ${CHECKLIST_FILTER_NAMES[f.filter] ?? f.filter}${forRenewal}`, `Year level: ${f.yearLevel || "All"}`, ...(f.search.trim() ? [`Search: "${f.search.trim()}"`] : [])].join(" | ");
}

/** The spreadsheet: a title, what it contains, then the table. */
export function checklistSheet(rows: string[][], summary: string, generatedAt: string): XlsxSheet {
  return {
    name: "SDP Checklist",
    widths: XLSX_WIDTHS,
    merges: ["A1:I1", "A2:I2", "A3:I3"],
    rows: [
      [{ value: "SDP Checklist", style: "title" }],
      [summary],
      [`Generated ${generatedAt} | ${rows.length} scholar${rows.length === 1 ? "" : "s"} | Credits are shown as earned/needed`],
      [],
      CHECKLIST_EXPORT_COLUMNS.map(c => ({ value: c, style: "header" as const })),
      ...rows.map(r => r.map(v => ({ value: v, style: "box" as const }))),
    ],
  };
}

export const checklistFilePrefix = (schoolYear: string, term: string, filter: string): string =>
  ["SDP_Checklist", schoolYear, term, filter === "all" ? "" : CHECKLIST_FILTER_NAMES[filter] ?? filter].filter(Boolean).join("_").replace(/[^A-Za-z0-9_-]+/g, "_");
