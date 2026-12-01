import { useState } from "react";
import { FileSpreadsheet, FileText, Loader2 } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { activityForm, mySurveyForm, type ActivityExport, type FormSheet } from "@/lib/surveyForm";
import { downloadBlob, fetchExportData } from "@/mysurveys/results/exportSurvey";
import { exportFileBase } from "@/mysurveys/results/exportTable";
import { XLSX_MIME } from "@/mysurveys/results/xlsxWriter";

type Loaded = { ok: true; sheet: FormSheet; warning?: string } | { ok: false; error: string };
type Progress = (done: number, total: number) => void;

/** A Survey Tools survey, a page at a time (supabase_migration_survey_export.sql). */
export const loadActivitySheet = (surveyId: string, activityId: string | null, trigger: string | null) => async (progress: Progress): Promise<Loaded> => {
  const all: ActivityExport = { survey: { title: "", requiresConsent: false, consentText: "" }, questions: [], responses: [] };
  for (let page = 0; page < 1000; page++) {
    const { data, error } = await supabase.rpc("research_survey_export", { p_survey_id: surveyId, p_activity_id: activityId, p_trigger: trigger, p_offset: all.responses.length, p_limit: 500 });
    if (error || !data) {
      const missing = error?.code === "PGRST202" || /could not find the function/i.test(error?.message ?? "");
      return { ok: false, error: missing ? "Exporting needs the database update supabase_migration_survey_export.sql. Ask the administrator to run it." : error?.message ?? "Couldn't read the responses." };
    }
    const d = data as ActivityExport & { total: number };
    if (page === 0) { all.survey = d.survey; all.questions = d.questions; }
    all.responses.push(...d.responses);
    progress(Math.min(all.responses.length, d.total), d.total);
    if (all.responses.length >= d.total || d.responses.length === 0) break;
  }
  const unnamed = all.responses.length > 0 && all.responses[0].scholarId === undefined;
  return { ok: true, sheet: activityForm(all), warning: unnamed ? "The Scholar ID and Scholar Name columns are missing: run the database update supabase_migration_survey_export_scholar.sql." : undefined };
};

/** A My Surveys survey (its own export data, plus the consent question's wording). */
export const loadMySurveySheet = (surveyId: string) => async (progress: Progress): Promise<Loaded> => {
  const r = await fetchExportData(surveyId, progress);
  if (r.ok === false) return r;
  const doc = r.data.consentEnabled ? await supabase.rpc("get_my_survey_doc", { p_survey_id: surveyId }) : null;
  return { ok: true, sheet: mySurveyForm(r.data, String((doc?.data as { consentText?: string } | null)?.consentText ?? "")) };
};

const BUTTON = "inline-flex items-center gap-1.5 rounded-lg border border-[#062444]/20 bg-white px-3 py-1.5 text-[12.5px] font-semibold text-[#062444] hover:bg-[#f7f9fc] disabled:opacity-60";

/** "Export responses": a spreadsheet or a PDF in the form-responses layout. */
export function ExportResponses({ load, note }: { load: (progress: Progress) => Promise<Loaded>; note: string }) {
  const [busy, setBusy] = useState<"xlsx" | "pdf" | null>(null);
  const [progress, setProgress] = useState("");
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  async function run(format: "xlsx" | "pdf") {
    setBusy(format); setMessage(null); setProgress("");
    try {
      const r = await load((done, total) => setProgress(`${done}/${total}`));
      if (r.ok === false) setMessage({ ok: false, text: r.error });
      else if (r.sheet.rows.length === 0) setMessage({ ok: false, text: "There are no finished responses to export for this choice." });
      else {
        const base = exportFileBase(r.sheet.title);
        // loaded only when someone exports, so they do not slow the page down
        if (format === "xlsx") {
          const { buildFormXlsx } = await import("@/lib/surveyFormXlsx");
          const bytes = await buildFormXlsx(r.sheet);
          downloadBlob(`${base}.xlsx`, new Blob([bytes.slice().buffer], { type: XLSX_MIME }));
        } else {
          const { buildFormPdf } = await import("@/lib/surveyFormPdf");
          buildFormPdf(r.sheet).save(`${base}.pdf`);
        }
        setMessage({ ok: !r.warning, text: `Exported ${r.sheet.rows.length} response${r.sheet.rows.length === 1 ? "" : "s"}.${r.warning ? ` ${r.warning}` : ""}` });
      }
    } catch {
      setMessage({ ok: false, text: "The export failed. Please try again." });
    }
    setBusy(null); setProgress("");
  }

  return (
    <div className="rounded-2xl border border-[#e6ecf5] bg-white p-4">
      <div className="flex flex-wrap items-center gap-2">
        <p className="mr-1 text-[12px] font-bold uppercase tracking-wide text-slate-500">Export responses</p>
        <button type="button" className={BUTTON} disabled={busy !== null} onClick={() => void run("xlsx")}>
          {busy === "xlsx" ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <FileSpreadsheet size={13} className="text-green-700" aria-hidden="true" />} Spreadsheet (.xlsx)
        </button>
        <button type="button" className={BUTTON} disabled={busy !== null} onClick={() => void run("pdf")}>
          {busy === "pdf" ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <FileText size={13} className="text-red-600" aria-hidden="true" />} PDF
        </button>
        {busy && progress && <span role="status" className="text-[12px] text-slate-500">Reading {progress}…</span>}
      </div>
      <p className="mt-1.5 text-[11.5px] text-slate-500">{note}</p>
      {message && <p role={message.ok ? "status" : "alert"} className={`mt-1.5 text-[12.5px] font-semibold ${message.ok ? "text-green-800" : "text-red-700"}`}>{message.text}</p>}
    </div>
  );
}
