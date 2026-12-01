// Survey Results export "in the form-responses layout": one row per response; for an activity survey the Scholar ID and Scholar Name first, then
// Timestamp, Email Address (when there is one), the consent question, then one column per question, headed by the question itself. Scale and rating answers stay numbers. Pure functions (no browser, no database).
import type { ExportData } from "@/mysurveys/results/exportTable";

export type FormCell = { date: string } | number | string | null;
export interface FormSheet { title: string; headers: string[]; rows: FormCell[][] }

/** What research_survey_export returns (all pages put together). */
export interface ActivityExport {
  survey: { title: string; requiresConsent: boolean; consentText: string };
  questions: { id: string; text: string; type: string; version: number; removed: boolean }[];
  /** scholarId and scholarName come with supabase_migration_survey_export_scholar.sql. */
  responses: { submittedAt: string; scholarId?: string; scholarName?: string; email: string; answers: Record<string, string | number> }[];
}

export const CONSENT_ANSWER = "Yes, I agree";

/** Two columns must not look the same: earlier versions and removed questions are marked. */
function questionHeaders(questions: { text: string; version: number; removed: boolean }[]): string[] {
  const seen = new Map<string, number>();
  return questions.map(q => {
    let header = q.text.trim() || "Untitled question";
    if (q.removed) header += " [removed]";
    const times = (seen.get(header) ?? 0) + 1;
    seen.set(header, times);
    return times > 1 ? `${header} (${q.version > 1 ? `version ${q.version}` : times})` : header;
  });
}

export function activityForm(data: ActivityExport): FormSheet {
  const consent = data.survey.requiresConsent;
  // left out (rather than empty) when the database does not send them yet
  const who = data.responses.some(r => r.scholarId !== undefined);
  return {
    title: data.survey.title,
    headers: [...(who ? ["Scholar ID", "Scholar Name"] : []), "Timestamp", "Email Address", ...(consent ? [data.survey.consentText.trim() || "Consent"] : []), ...questionHeaders(data.questions)],
    rows: data.responses.map(r => [
      ...(who ? [r.scholarId || null, r.scholarName || null] : []),
      { date: r.submittedAt },
      r.email || null,
      ...(consent ? [CONSENT_ANSWER] : []),
      ...data.questions.map(q => r.answers[q.id] ?? null),
    ]),
  };
}

const NUMBER_TYPES = new Set(["linear_scale", "rating"]);

/** A My Surveys survey: answered without signing in, so there is no Email Address column. */
export function mySurveyForm(data: ExportData, consentText: string): FormSheet {
  const ordered = [...data.questions].sort((a, b) => a.orderIndex - b.orderIndex || a.version - b.version);
  const headers = questionHeaders(ordered.map(q => ({ text: q.text, version: q.version, removed: q.archived })));
  return {
    title: data.title,
    headers: ["Timestamp", ...(data.consentEnabled ? [consentText.trim() || "Consent"] : []), ...headers],
    rows: data.responses.map(r => [
      { date: r.submittedAt },
      ...(data.consentEnabled ? [r.consentGiven ? CONSENT_ANSWER : "No"] : []),
      ...ordered.map((q): FormCell => {
        const raw = r.answers[q.questionId];
        if (raw === undefined || raw === null || raw === "") return null;
        return NUMBER_TYPES.has(q.type) && Number.isFinite(Number(raw)) ? Number(raw) : raw;
      }),
    ]),
  };
}

/** Philippine time, written like the form's own timestamps: 9/15/2026 14:05:09 */
export function manilaStamp(iso: string): string {
  const d = new Date(Date.parse(iso) + 8 * 3600_000);
  if (Number.isNaN(d.getTime())) return iso;
  const two = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}/${d.getUTCFullYear()} ${d.getUTCHours()}:${two(d.getUTCMinutes())}:${two(d.getUTCSeconds())}`;
}
/** The same moment as an Excel date number (Philippine time). */
export const excelSerial = (iso: string): number => (Date.parse(iso) + 8 * 3600_000) / 86_400_000 + 25569;

export const cellText = (cell: FormCell): string => (cell === null ? "" : typeof cell === "object" ? manilaStamp(cell.date) : String(cell));
