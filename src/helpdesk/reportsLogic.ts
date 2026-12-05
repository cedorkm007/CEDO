// Plain rules for the chat reports (the Scholar Helpdesk's and the FAQ Manager's): date ranges, how numbers and times are written, and the rows of the Excel file.
// No database and no screen here, so they can be tested alone. See supabase_migration_chat_reports.sql.
import type { XlsxCell } from "@/lib/xlsxLite";

export type Preset = "7" | "30" | "90" | "365" | "custom";
export const PRESETS: { key: Preset; label: string }[] = [
  { key: "7", label: "Last 7 days" }, { key: "30", label: "Last 30 days" }, { key: "90", label: "Last 90 days" }, { key: "365", label: "Last year" }, { key: "custom", label: "Pick dates" },
];

/** Today's date in the Philippines (UTC+8, no summer time), as YYYY-MM-DD. */
export function manilaToday(now: Date = new Date()): string {
  return new Date(now.getTime() + 8 * 3600e3).toISOString().slice(0, 10);
}
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
/** The last N days up to and including today. */
export function presetRange(p: Exclude<Preset, "custom">, today: string = manilaToday()): { from: string; to: string } {
  return { from: addDays(today, -(Number(p) - 1)), to: today };
}
/** "" when the two dates make a good range, otherwise what is wrong, in words. */
export function rangeProblem(from: string, to: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return "Choose both dates.";
  if (from > to) return "The first date is after the last date.";
  if ((Date.parse(to) - Date.parse(from)) / 86400e3 > 365) return "Choose one year at most.";
  return "";
}

/** "42%" for part of a whole; "–" when there is no whole. */
export function pct(part: number, whole: number): string {
  return whole > 0 ? `${Math.round((part * 100) / whole)}%` : "–";
}
/** A length of time in minutes, in words: "12 min", "2 h 5 min", "1 d 3 h". */
export function minutesText(m: number | string | null | undefined): string {
  if (m === null || m === undefined || m === "") return "–";
  const n = Math.round(Number(m));
  if (!Number.isFinite(n) || n < 0) return "–";
  if (n < 1) return "under a minute";
  if (n < 60) return `${n} min`;
  if (n < 1440) { const h = Math.floor(n / 60), r = n % 60; return r ? `${h} h ${r} min` : `${h} h`; }
  const d = Math.floor(n / 1440), h = Math.floor((n % 1440) / 60);
  return h ? `${d} d ${h} h` : `${d} d`;
}
export function hoursText(h: number | string | null | undefined): string {
  if (h === null || h === undefined || h === "") return "–";
  return minutesText(Number(h) * 60);
}
/** The width (in percent) of a bar: the biggest value is full width, a small value still shows a sliver. */
export function barWidth(n: number, max: number): number {
  if (!(n > 0) || !(max > 0)) return 0;
  return Math.max(3, Math.round((n * 100) / max));
}
/** "5 Dec" for 2026-12-05 */
export function dayLabel(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? day : `${d.getUTCDate()} ${d.toLocaleString("en-US", { month: "short", timeZone: "UTC" })}`;
}

/** Why a chat was sent to staff, in words (the database stores a short code). */
export const REASON_LABEL: Record<string, string> = {
  no_match: "No FAQ matched the question",
  asked: "The scholar asked for a staff member",
  button: "The scholar pressed “Talk to a staff member”",
  not_helpful: "The FAQs shown did not help",
  no_other: "There was no other FAQ to show",
  topic: "A topic that always goes to staff",
  urgent: "Urgent words were found",
  unknown: "Not known (an older chat)",
};
export const reasonLabel = (code: string): string => REASON_LABEL[code] ?? code;

// ── What the database sends ──
export interface HdReport {
  from: string; to: string;
  started: number; answered_by_faq: number; sent_to_staff: number; left_without_answer: number;
  per_day: { day: string; started: number; forwarded: number }[];
  forwarded: number;
  reasons: { reason: string; n: number }[];
  categories: { category: string; n: number }[];
  reply: { answered: number; not_answered_yet: number; average_min: number | null; median_min: number | null; slowest_tenth_min: number | null; within_a_day: number };
  urgent: { chats: number; median_min: number | null };
  resolved: { chats: number; median_hours: number | null };
  reopened: number;
  now: { waiting_staff: number; assigned: number; waiting_scholar: number; urgent_open: number; oldest_waiting_min: number | null };
  per_person_allowed: boolean;
}
export interface StaffReportRow { staff_id: string; name: string; replies: number; chats_answered: number; first_replies: number; median_first_reply_min: number | null; resolved: number; handed_out: number; handed_in: number }
export interface FaqReport {
  from: string; to: string;
  unanswered: { query: string; times: number; last_day: string }[];
  not_helpful: { id: string; question: string; status: string; topic: string | null; no: number; yes: number }[];
  top_faqs: { id: string; question: string; status: string; shown: number }[];
  top_topics: { name: string; opened: number }[];
  overdue: number; review_months: number; drafts_new: number;
}
export interface DraftRequest { id: string; created_at: string; by: string; question: string; answer: string; category: string; status: "new" | "used" | "dismissed"; faq_item_id: string | null; handled_at: string | null }

// ── The Excel files ──
type Row = (XlsxCell | string | number | null)[];
const h = (...v: string[]): Row => v.map(value => ({ value, style: "header" as const }));
const b = (value: string): XlsxCell => ({ value, style: "bold" });

/** One sheet: the Helpdesk's team report (and, for the IT administrator, the per-person table). */
export function helpdeskSheetRows(rep: HdReport, people: StaffReportRow[] | null): Row[] {
  const rows: Row[] = [
    [{ value: "Scholar Helpdesk report", style: "title" }],
    [`From ${rep.from} to ${rep.to} (Philippine dates). Times are clock time, not office hours.`],
    [],
    [b("Chats")], h("What", "Chats", "Share of chats started"),
    ["Chats started", rep.started, ""],
    ["Answered by the FAQs alone", rep.answered_by_faq, pct(rep.answered_by_faq, rep.started)],
    ["Sent to staff", rep.sent_to_staff, pct(rep.sent_to_staff, rep.started)],
    ["Left without an answer", rep.left_without_answer, pct(rep.left_without_answer, rep.started)],
    [],
    [b("Per day")], h("Day", "Started", "Sent to staff"),
    ...rep.per_day.map(d => [d.day, d.started, d.forwarded] as Row),
    [],
    [b("Why chats were sent to staff")], h("Reason", "Chats"),
    ...rep.reasons.map(r => [reasonLabel(r.reason), r.n] as Row),
    [],
    [b("Categories of chats sent to staff")], h("Category", "Chats"),
    ...rep.categories.map(c => [c.category, c.n] as Row),
    [],
    [b("How fast staff answered")], h("What", "Value"),
    ["Chats answered", rep.reply.answered],
    ["Not answered yet", rep.reply.not_answered_yet],
    ["Middle time to the first answer", minutesText(rep.reply.median_min)],
    ["Average time to the first answer", minutesText(rep.reply.average_min)],
    ["Slowest tenth took at least", minutesText(rep.reply.slowest_tenth_min)],
    ["Answered within a day", `${rep.reply.within_a_day} (${pct(rep.reply.within_a_day, rep.reply.answered)})`],
    ["Urgent chats", rep.urgent.chats],
    ["Middle time to the first answer, urgent chats", minutesText(rep.urgent.median_min)],
    ["Resolved chats", rep.resolved.chats],
    ["Middle time to resolve", hoursText(rep.resolved.median_hours)],
    ["Times a resolved chat was opened again", rep.reopened],
  ];
  if (people) {
    rows.push([], [b("Per person (IT administrator only)")], h("Name", "Answers sent", "Chats answered", "First answers", "Middle time to a first answer", "Resolved", "Handed to others", "Received from others"));
    for (const p of people) rows.push([p.name, p.replies, p.chats_answered, p.first_replies, minutesText(p.median_first_reply_min), p.resolved, p.handed_out, p.handed_in]);
  }
  return rows;
}
export const HELPDESK_SHEET_WIDTHS = [46, 14, 20, 16, 26, 12, 18, 20];

/** One sheet: the FAQ Manager's report. */
export function faqSheetRows(rep: FaqReport): Row[] {
  return [
    [{ value: "FAQ report", style: "title" }],
    [`From ${rep.from} to ${rep.to} (Philippine dates). Counts only: no conversation and no scholar is shown.`],
    [`FAQs not reviewed for ${rep.review_months} months: ${rep.overdue}. New requests from the Helpdesk: ${rep.drafts_new}.`],
    [],
    [b("Questions that found no answer")], h("What scholars typed", "Times", "Last day"),
    ...rep.unanswered.map(u => [u.query, u.times, u.last_day] as Row),
    [],
    [b("FAQs marked “No, this did not help”")], h("FAQ", "Topic", "Status", "No", "Yes"),
    ...rep.not_helpful.map(n => [n.question, n.topic ?? "", n.status, n.no, n.yes] as Row),
    [],
    [b("FAQs shown most")], h("FAQ", "Status", "Times shown"),
    ...rep.top_faqs.map(f => [f.question, f.status, f.shown] as Row),
    [],
    [b("Topics opened most")], h("Topic", "Times opened"),
    ...rep.top_topics.map(t => [t.name, t.opened] as Row),
  ];
}
export const FAQ_SHEET_WIDTHS = [60, 22, 14, 10, 10];

// ── "Turn into FAQ" ──
/** "" when the request can be sent, otherwise what to fix (the database checks the same limits). */
export function draftProblem(question: string, answer: string): string {
  if (!question.trim()) return "Write the question that scholars ask.";
  if (question.trim().length > 300) return "The question is too long (300 letters at most).";
  if (!answer.trim()) return "Write the answer.";
  if (answer.trim().length > 4000) return "The answer is too long (4000 letters at most).";
  return "";
}
