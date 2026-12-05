// The Scholar Helpdesk's team report: how many chats the FAQs answered by themselves, how many went to staff and why, how fast staff answered, and where things stand now.
// Per-person numbers appear only for the IT administrator account (the database refuses everyone else). See supabase_migration_chat_reports.sql.
import { useCallback, useEffect, useState } from "react";
import { Download } from "lucide-react";
import { buildXlsx } from "@/lib/xlsxLite";
import { Btn, ErrorLine, Hint, saveFile, XLSX_TYPE } from "@/faqmanager/components/faqUi";
import * as api from "../helpdeskApi";
import { BarList, DayBars, RangeBar, Section, Tile, useReportRange } from "./ReportBits";
import { HELPDESK_SHEET_WIDTHS, helpdeskSheetRows, hoursText, minutesText, pct, reasonLabel, type HdReport, type StaffReportRow } from "../reportsLogic";

export function ReportsPanel() {
  const range = useReportRange();
  const [rep, setRep] = useState<HdReport | null>(null);
  const [people, setPeople] = useState<StaffReportRow[] | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    if (range.problem) { setError(range.problem); setLoading(false); return; }
    setLoading(true);
    const r = await api.report(range.from, range.to);
    if (r.ok === false) { setError(r.error); setLoading(false); return; }
    setError(""); setRep(r.data);
    if (r.data.per_person_allowed) {
      const p = await api.reportStaff(range.from, range.to);
      setPeople(p.ok ? p.data.people : null);
    } else setPeople(null);
    setLoading(false);
  }, [range.from, range.to, range.problem]);
  useEffect(() => { void load(); }, [load]);

  async function download() {
    if (!rep) return;
    setSaving(true);
    const rows = helpdeskSheetRows(rep, people);
    const bytes = await buildXlsx({ name: "Helpdesk report", rows, widths: HELPDESK_SHEET_WIDTHS });
    saveFile(`scholar-helpdesk-report-${rep.from}-to-${rep.to}.xlsx`, bytes as BlobPart, XLSX_TYPE);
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
          <Section title="Where things stand right now" hint="Not affected by the dates above.">
            <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
              <Tile label="Waiting for a first answer" value={rep.now.waiting_staff} sub={rep.now.oldest_waiting_min !== null ? `Oldest: ${minutesText(rep.now.oldest_waiting_min)}` : undefined} tone={rep.now.waiting_staff > 0 ? "amber" : undefined} />
              <Tile label="With a staff member" value={rep.now.assigned} />
              <Tile label="Waiting for the scholar" value={rep.now.waiting_scholar} />
              <Tile label="Urgent chats still open" value={rep.now.urgent_open} tone={rep.now.urgent_open > 0 ? "red" : undefined} />
            </div>
          </Section>

          <Section title="Chats" hint={`Chats the scholars started from ${rep.from} to ${rep.to}.`}>
            <div className="mb-4 grid grid-cols-2 gap-2 md:grid-cols-4">
              <Tile label="Chats started" value={rep.started} />
              <Tile label="Answered by the FAQs alone" value={rep.answered_by_faq} sub={pct(rep.answered_by_faq, rep.started)} tone="green" />
              <Tile label="Sent to staff" value={rep.sent_to_staff} sub={pct(rep.sent_to_staff, rep.started)} />
              <Tile label="Left without an answer" value={rep.left_without_answer} sub={pct(rep.left_without_answer, rep.started)} />
            </div>
            <DayBars days={rep.per_day} />
            <Hint>A chat counts for the day it was started; a chat sent to staff counts for the day it was sent. “Left without an answer” means the scholar did not see a FAQ and did not ask for staff.</Hint>
          </Section>

          <div className="grid gap-5 lg:grid-cols-2">
            <Section title="Why chats were sent to staff" hint={`${rep.forwarded} chat${rep.forwarded === 1 ? "" : "s"} sent in this period.`}>
              <BarList rows={rep.reasons.map(r => ({ label: reasonLabel(r.reason), n: r.n }))} empty="No chat was sent to staff in this period." />
            </Section>
            <Section title="Categories" hint="What the scholars said their concern was.">
              <BarList rows={rep.categories.map(c => ({ label: c.category, n: c.n }))} empty="No chat was sent to staff in this period." />
            </Section>
          </div>

          <Section title="How fast staff answered" hint="From the moment the chat was sent to staff until the first answer. This is clock time, not office hours.">
            <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
              <Tile label="Chats answered" value={rep.reply.answered} sub={rep.reply.not_answered_yet > 0 ? `${rep.reply.not_answered_yet} not answered yet` : undefined} />
              <Tile label="Middle time to a first answer" value={minutesText(rep.reply.median_min)} sub="Half of the chats were answered faster" />
              <Tile label="Average time" value={minutesText(rep.reply.average_min)} />
              <Tile label="Slowest tenth took at least" value={minutesText(rep.reply.slowest_tenth_min)} />
              <Tile label="Answered within a day" value={rep.reply.within_a_day} sub={pct(rep.reply.within_a_day, rep.reply.answered)} />
              <Tile label="Urgent chats" value={rep.urgent.chats} sub={rep.urgent.chats ? `Middle time: ${minutesText(rep.urgent.median_min)}` : undefined} tone={rep.urgent.chats ? "red" : undefined} />
              <Tile label="Resolved chats" value={rep.resolved.chats} sub={rep.resolved.chats ? `Middle time: ${hoursText(rep.resolved.median_hours)}` : undefined} />
              <Tile label="Opened again by the scholar" value={rep.reopened} />
            </div>
          </Section>

          {rep.per_person_allowed && (
            <Section title="Per person (only you, the IT administrator, can see this)" hint="Counted from the messages and hand-overs in this period. These are not performance scores: chats differ a lot in how long they take.">
              {people && people.length > 0 ? (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[640px] text-left text-[13px]">
                    <thead><tr className="border-b border-border text-[12px] text-muted-foreground">
                      <th className="py-1.5 pr-3 font-semibold">Name</th><th className="px-2 font-semibold">Answers sent</th><th className="px-2 font-semibold">Chats answered</th>
                      <th className="px-2 font-semibold">First answers</th><th className="px-2 font-semibold">Middle time</th><th className="px-2 font-semibold">Resolved</th><th className="px-2 font-semibold">Handed over</th><th className="px-2 font-semibold">Received</th>
                    </tr></thead>
                    <tbody>
                      {people.map(p => (
                        <tr key={p.staff_id} className="border-b border-border/60">
                          <td className="py-1.5 pr-3 font-semibold">{p.name}</td><td className="px-2 tabular-nums">{p.replies}</td><td className="px-2 tabular-nums">{p.chats_answered}</td>
                          <td className="px-2 tabular-nums">{p.first_replies}</td><td className="px-2">{minutesText(p.median_first_reply_min)}</td><td className="px-2 tabular-nums">{p.resolved}</td>
                          <td className="px-2 tabular-nums">{p.handed_out}</td><td className="px-2 tabular-nums">{p.handed_in}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : <p className="text-[13px] text-muted-foreground">No staff activity in this period.</p>}
            </Section>
          )}
        </div>
      )}
    </div>
  );
}
