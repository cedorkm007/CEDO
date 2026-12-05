// The FAQ Manager's reports: what scholars typed that found no answer, the FAQs marked "No, this did not help", what is shown and opened most, which FAQs need a review,
// and the requests the Helpdesk sent ("Turn into FAQ"). Counts only: this screen never shows a conversation or a scholar. See supabase_migration_chat_reports.sql.
import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Download, Lightbulb } from "lucide-react";
import { buildXlsx } from "@/lib/xlsxLite";
import * as api from "../faqApi";
import { BarList, RangeBar, Section, Tile, useReportRange } from "@/helpdesk/components/ReportBits";
import { FAQ_SHEET_WIDTHS, faqSheetRows, type DraftRequest, type FaqReport } from "@/helpdesk/reportsLogic";
import { shortDate } from "../faqLogic";
import { Btn, ErrorLine, Hint, OkLine, Pill, saveFile, useLoad, XLSX_TYPE } from "./faqUi";

type DraftFilter = "new" | "used" | "dismissed" | "all";

function Requests({ onOpen, onChanged }: { onOpen: (id: string) => void; onChanged: () => void }) {
  const [filter, setFilter] = useState<DraftFilter>("new");
  const list = useLoad(() => api.drafts(filter), filter);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const rows: DraftRequest[] = list.data ?? [];

  async function make(r: DraftRequest) {
    setBusy(r.id); setError(""); setNotice("");
    const out = await api.draftUse(r.id);
    setBusy("");
    if (out.ok === false) { setError(out.error); return; }
    await list.reload(); onChanged();
    onOpen(out.data);
  }
  async function dismiss(r: DraftRequest) {
    setBusy(r.id); setError(""); setNotice("");
    const out = await api.draftDismiss(r.id);
    setBusy("");
    if (out.ok === false) { setError(out.error); return; }
    setNotice("The request was dismissed."); await list.reload(); onChanged();
  }
  return (
    <Section title="Requests from the Helpdesk" hint="Helpdesk staff send a question and answer here when a chat shows that a FAQ is missing. Making a draft FAQ never publishes it: you check it, add the topic and keywords, and publish it yourself.">
      <div className="mb-2 flex flex-wrap gap-1" role="group" aria-label="Requests">
        {([["new", "New"], ["used", "Made into a FAQ"], ["dismissed", "Dismissed"], ["all", "All"]] as [DraftFilter, string][]).map(([k, label]) => (
          <button key={k} type="button" aria-pressed={filter === k} onClick={() => setFilter(k)}
            className={`rounded-lg border px-3 py-1 text-[12.5px] font-semibold ${filter === k ? "border-primary bg-primary text-primary-foreground" : "border-border bg-white hover:bg-muted"}`}>{label}</button>
        ))}
      </div>
      <ErrorLine>{error || list.error}</ErrorLine>
      <OkLine>{notice}</OkLine>
      {list.loading && !list.data ? <p className="text-[13px] text-muted-foreground">Loading…</p> : rows.length === 0 ? <p className="text-[13px] text-muted-foreground">{filter === "new" ? "No new requests." : "Nothing here."}</p> : (
        <ul className="space-y-2">
          {rows.map(r => (
            <li key={r.id} className="rounded-lg border border-border p-3">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-[13.5px] font-bold">{r.question}</p>
                {r.status === "used" && <Pill tone="green">Made into a FAQ</Pill>}
                {r.status === "dismissed" && <Pill tone="grey">Dismissed</Pill>}
                {r.category && <Pill tone="blue">{r.category}</Pill>}
              </div>
              <p className="mt-1 whitespace-pre-wrap text-[13px] text-foreground">{r.answer}</p>
              <p className="mt-1 text-[11.5px] text-muted-foreground">Sent by {r.by} · {shortDate(r.created_at)}</p>
              {r.status === "new" && (
                <div className="mt-2 flex gap-2">
                  <Btn small disabled={busy === r.id} onClick={() => void make(r)}><Lightbulb size={13} /> Make a draft FAQ</Btn>
                  <Btn small kind="ghost" disabled={busy === r.id} onClick={() => void dismiss(r)}>Dismiss</Btn>
                </div>
              )}
              {r.status === "used" && r.faq_item_id && <div className="mt-2"><Btn small kind="ghost" onClick={() => onOpen(r.faq_item_id!)}>Open the FAQ</Btn></div>}
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

export function ReportsPanel({ onOpen, onShowOverdue, onChanged }: { onOpen: (id: string) => void; onShowOverdue: () => void; onChanged: () => void }) {
  const range = useReportRange();
  const [rep, setRep] = useState<FaqReport | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    if (range.problem) { setError(range.problem); setLoading(false); return; }
    setLoading(true);
    const r = await api.report(range.from, range.to);
    setLoading(false);
    if (r.ok === false) { setError(r.error); return; }
    setError(""); setRep(r.data);
  }, [range.from, range.to, range.problem]);
  useEffect(() => { void load(); }, [load]);

  async function download() {
    if (!rep) return;
    setSaving(true);
    const bytes = await buildXlsx({ name: "FAQ report", rows: faqSheetRows(rep), widths: FAQ_SHEET_WIDTHS });
    saveFile(`faq-report-${rep.from}-to-${rep.to}.xlsx`, bytes as BlobPart, XLSX_TYPE);
    setSaving(false);
  }

  return (
    <div>
      <RangeBar range={range}>
        <Btn kind="ghost" small disabled={!rep || saving || !!range.problem} onClick={() => void download()}><Download size={13} /> {saving ? "Please wait…" : "Download Excel"}</Btn>
      </RangeBar>
      <ErrorLine>{error}</ErrorLine>
      {loading && !rep && <p className="py-10 text-center text-[13px] text-muted-foreground">Loading the report…</p>}
      {rep && (
        <div className={loading ? "opacity-60" : ""}>
          <div className="mb-5 grid grid-cols-2 gap-2 md:grid-cols-4">
            <Tile label="Questions that found no answer" value={rep.unanswered.reduce((a, u) => a + u.times, 0)} sub={`${rep.unanswered.length} different`} />
            <Tile label="FAQs marked “did not help”" value={rep.not_helpful.length} tone={rep.not_helpful.length > 0 ? "amber" : undefined} />
            <Tile label={`Not reviewed for ${rep.review_months} months`} value={rep.overdue} tone={rep.overdue > 0 ? "amber" : undefined} />
            <Tile label="New requests from the Helpdesk" value={rep.drafts_new} tone={rep.drafts_new > 0 ? "amber" : undefined} />
          </div>

          {rep.overdue > 0 && (
            <p role="status" className="mb-5 flex flex-wrap items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[13px] font-semibold text-amber-900">
              <AlertTriangle size={15} /> {rep.overdue} FAQ{rep.overdue === 1 ? " has" : "s have"} not been reviewed for {rep.review_months} months. Old answers can mislead scholars.
              <button type="button" className="underline" onClick={onShowOverdue}>Show them</button>
            </p>
          )}

          <Requests onOpen={onOpen} onChanged={() => { void load(); onChanged(); }} />

          <Section title="Questions that found no answer" hint="What scholars typed when no FAQ matched (numbers and e-mail addresses removed). Add a FAQ, or add these words as keywords to a FAQ that should have matched.">
            {rep.unanswered.length === 0 ? <p className="text-[13px] text-muted-foreground">Every question found an answer in this period.</p> : (
              <BarList rows={rep.unanswered.map(u => ({ label: u.query, n: u.times }))} empty="" />
            )}
          </Section>

          <Section title="FAQs marked “No, this did not help”" hint="The answers to improve first. “Yes” counts are shown to compare.">
            {rep.not_helpful.length === 0 ? <p className="text-[13px] text-muted-foreground">No FAQ was marked “did not help” in this period.</p> : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[520px] text-left text-[13px]">
                  <thead><tr className="border-b border-border text-[12px] text-muted-foreground"><th className="py-1.5 pr-3 font-semibold">FAQ</th><th className="px-2 font-semibold">Topic</th><th className="px-2 font-semibold">No</th><th className="px-2 font-semibold">Yes</th><th /></tr></thead>
                  <tbody>
                    {rep.not_helpful.map(n => (
                      <tr key={n.id} className="border-b border-border/60">
                        <td className="py-1.5 pr-3">{n.question}{n.status !== "published" && <span className="ml-1 text-[11.5px] text-muted-foreground">({n.status})</span>}</td>
                        <td className="px-2 text-muted-foreground">{n.topic ?? "—"}</td>
                        <td className="px-2 font-bold tabular-nums text-red-700">{n.no}</td>
                        <td className="px-2 tabular-nums">{n.yes}</td>
                        <td className="px-2 text-right"><Btn small kind="ghost" onClick={() => onOpen(n.id)}>Open</Btn></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>

          <div className="grid gap-5 lg:grid-cols-2">
            <Section title="FAQs shown most" hint="How often scholars were shown each FAQ.">
              <BarList rows={rep.top_faqs.map(f => ({ label: f.question, n: f.shown }))} empty="No FAQ was shown in this period." />
            </Section>
            <Section title="Topics opened most" hint="How often scholars opened each main topic in the menu.">
              <BarList rows={rep.top_topics.map(t => ({ label: t.name, n: t.opened }))} empty="No topic was opened in this period." />
            </Section>
          </div>
          <Hint>These numbers come from the chats kept in the database (chats are erased after the number of months in Settings), so a very old period can look smaller than it was.</Hint>
        </div>
      )}
    </div>
  );
}
