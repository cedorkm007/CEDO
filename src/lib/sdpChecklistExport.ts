// ─────────────────────────────────────────────────────────────
// src/lib/sdpChecklistExport.ts
// SDP Checklist downloads (spreadsheet, Word, PDF): one table of text, built the same way for all three. Plain helpers (no React / Supabase) so tests can run them alone.
// ─────────────────────────────────────────────────────────────
import { columnLetters, type XlsxSheet } from "./xlsxLite";
import { RECONSIDERED_NOTE, SDP_BASE_REQUIRED, type ChecklistNoteRow, type OwedMap } from "./sdpChecklistNote";

export interface ChecklistExportRow extends ChecklistNoteRow { name: string; yearLevel: string }

/** Which contact details the person downloading asked to have in the file. */
export type ChecklistContacts = "none" | "numbers" | "emails" | "both";
export const wantsNumbers = (c: ChecklistContacts): boolean => c === "numbers" || c === "both";
export const wantsEmails = (c: ChecklistContacts): boolean => c === "emails" || c === "both";
export interface ScholarContact { contactNo: string; contactEmail: string }

export interface ChecklistExportContext {
  /** Contact details to add after the name (left out = no contact columns). */
  contacts?: { include: ChecklistContacts; byId: ReadonlyMap<string, ScholarContact> };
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

export interface ChecklistColumn {
  label: string;
  /** Relative width for Word and PDF. */
  weight: number;
  /** Width in characters in the spreadsheet. */
  width: number;
  /** Never cut this value short in the PDF (the print gets smaller instead). */
  whole?: boolean;
}

/** The columns of the file: the list's own, plus the chosen contact details right after the name. */
export function checklistColumns(include: ChecklistContacts = "none"): ChecklistColumn[] {
  const base: ChecklistColumn[] = CHECKLIST_EXPORT_COLUMNS.map((label, i) => ({ label, weight: CHECKLIST_EXPORT_WEIGHTS[i], width: XLSX_WIDTHS[i] }));
  const added: ChecklistColumn[] = [
    ...(wantsNumbers(include) ? [{ label: "Contact number", weight: 1.3, width: 18, whole: true }] : []),
    ...(wantsEmails(include) ? [{ label: "Email address", weight: 3, width: 36, whole: true }] : []),
  ];
  if (added.length) base[2] = { ...base[2], whole: true };   // the narrower name column must not cut names either
  base.splice(3, 0, ...added);
  return base;
}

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
    const include = ctx.contacts?.include ?? "none";
    const c = ctx.contacts?.byId.get(s.scholarIdNumber);
    return [
      String(i + 1), s.scholarIdNumber, s.name,
      ...(wantsNumbers(include) ? [c?.contactNo ?? ""] : []),
      ...(wantsEmails(include) ? [c?.contactEmail ?? ""] : []),
      s.yearLevel,
      `${s.communityService}/${SDP_BASE_REQUIRED + (o?.communityService ?? 0)}`,
      `${s.communityVolunteerism}/${SDP_BASE_REQUIRED + (o?.communityVolunteerism ?? 0)}`,
      `${s.formationProgram}/${SDP_BASE_REQUIRED + (o?.formationProgram ?? 0)}`,
      checklistResultText(s, ctx.hasResult !== false), remarks,
    ];
  });
}

export const CHECKLIST_FILTER_NAMES: Record<string, string> = { all: "All", complied: "Complied", not_complied: "Not complied", reconsidered: "Reconsideration approved", not_complied_no_recon: "Not complied, without SDP-reconsidered scholars" };

const CONTACTS_SUMMARY: Record<ChecklistContacts, string> = { none: "", numbers: "Includes contact numbers", emails: "Includes email addresses", both: "Includes contact numbers and email addresses" };

/** The line under the title that says what the file contains. */
export function checklistFilterSummary(f: { semester: string; filter: string; yearLevel: string; search: string; contacts?: ChecklistContacts }): string {
  const contacts = CONTACTS_SUMMARY[f.contacts ?? "none"];
  return [`Semester: ${f.semester}`, `SDP result: ${CHECKLIST_FILTER_NAMES[f.filter] ?? f.filter}`, `Year level: ${f.yearLevel || "All"}`, ...(f.search.trim() ? [`Search: "${f.search.trim()}"`] : []), ...(contacts ? [contacts] : [])].join(" | ");
}

/** The spreadsheet: a title, what it contains, then the table. */
export function checklistSheet(rows: string[][], summary: string, generatedAt: string, include: ChecklistContacts = "none"): XlsxSheet {
  const columns = checklistColumns(include);
  const last = columnLetters(columns.length - 1);
  return {
    name: "SDP Checklist",
    widths: columns.map(c => c.width),
    merges: [1, 2, 3].map(n => `A${n}:${last}${n}`),
    rows: [
      [{ value: "SDP Checklist", style: "title" }],
      [summary],
      [`Generated ${generatedAt} | ${rows.length} scholar${rows.length === 1 ? "" : "s"} | Credits are shown as earned/needed`],
      [],
      columns.map(c => ({ value: c.label, style: "header" as const })),
      ...rows.map(r => r.map(v => ({ value: v, style: "box" as const }))),
    ],
  };
}

export const checklistFilePrefix = (schoolYear: string, term: string, filter: string): string =>
  ["SDP_Checklist", schoolYear, term, filter === "all" ? "" : CHECKLIST_FILTER_NAMES[filter] ?? filter].filter(Boolean).join("_").replace(/[^A-Za-z0-9_-]+/g, "_");
